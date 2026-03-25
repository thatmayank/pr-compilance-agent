import type { Job } from "bullmq";
import type Anthropic from "@anthropic-ai/sdk";
import type { SharedContext, DiffResult, LearningContext, LanguagePlugin } from "../../types.js";
import type { PRAuthorJobData } from "../jobs.js";
import { PR_AUTHOR_SYSTEM_PROMPT } from "../../integrations/claude/prompts/pr-author.js";
import { getRequiredReviewers } from "../../integrations/bitbucket/codeowners.js";
import { detectLanguages } from "../../handlers/shared/language-detector.js";
import { loadLanguagePlugins } from "../../config/index.js";
import { PRRecordsRepo } from "../../database/repositories/pr-records.repo.js";

// =============================================================================
// Constants
// =============================================================================

/** Max characters of raw diff to include in the Claude prompt. */
const MAX_DIFF_CHARS = 12_000;

/** Branch naming: strict convention match. */
const STRICT_BRANCH_RE = /^(?:feat|fix|refactor|chore|docs|test|perf)\/([A-Z]+-\d+)/;

/** Branch naming: loose fallback — ticket key anywhere in the string. */
const LOOSE_TICKET_RE = /([A-Z]+-\d+)/;

// =============================================================================
// Claude response shape
// =============================================================================

interface PRAuthorResult {
  title: string;
  description: string;
  commit_message: string | null;
  branch_valid: boolean;
  branch_suggestion: string | null;
  size_warning: string | null;
  required_reviewers: string[];
  risk_notes: string | null;
}

// =============================================================================
// Main handler
// =============================================================================

export async function handlePRAuthorJob(
  job: Job<PRAuthorJobData>,
  ctx: SharedContext,
): Promise<void> {
  const { action, pr, repo } = job.data;
  const repoFullName = repo.full_name;

  if (action === "auto_populate") {
    await handleAutoPopulate(job, ctx, pr, repo, repoFullName);
  } else if (action === "revalidate") {
    await handleRevalidate(job, ctx, pr, repo, repoFullName);
  } else {
    await job.log(`Unknown action: ${action}`);
  }
}

// =============================================================================
// auto_populate — Full PR generation on creation
// =============================================================================

async function handleAutoPopulate(
  job: Job<PRAuthorJobData>,
  ctx: SharedContext,
  pr: PRAuthorJobData["pr"],
  repo: PRAuthorJobData["repo"],
  repoFullName: string,
): Promise<void> {
  await job.log(`Processing PR #${pr.id} in ${repoFullName}`);

  // -------------------------------------------------------------------------
  // 1. Extract Jira ticket key from branch name
  // -------------------------------------------------------------------------

  const branch = pr.source.branch.name;
  const resolvedTicketKey = await extractTicketKey(
    branch,
    repoFullName,
    pr.id,
    ctx,
    job,
  );

  if (!resolvedTicketKey) {
    // extractTicketKey already posted an error comment
    return;
  }

  await job.log(`Ticket key: ${resolvedTicketKey}`);

  // -------------------------------------------------------------------------
  // 2. Fetch all context in parallel (one failure shouldn't block others)
  // -------------------------------------------------------------------------

  await job.log("Fetching Jira ticket, diff, and CODEOWNERS in parallel");

  const [ticketResult, diffResult, codeownersResult] = await Promise.allSettled([
    ctx.jira.getTicket(resolvedTicketKey),
    ctx.bitbucket.getDiff(repoFullName, pr.id),
    ctx.bitbucket.getFileContent(
      repoFullName,
      pr.destination.branch.name,
      "CODEOWNERS",
    ),
  ]);

  const jiraTicket =
    ticketResult.status === "fulfilled" ? ticketResult.value : null;
  const prDiff =
    diffResult.status === "fulfilled" ? diffResult.value : null;
  const codeownersContent =
    codeownersResult.status === "fulfilled" ? codeownersResult.value : "";

  if (ticketResult.status === "rejected") {
    await job.log(
      `Jira fetch failed (non-fatal): ${ticketResult.reason}`,
    );
  }

  if (!prDiff) {
    await job.log("Could not fetch diff — skipping PR generation");
    return;
  }

  await job.log(
    `Diff: ${prDiff.files.length} files, +${prDiff.linesAdded}/-${prDiff.linesRemoved}`,
  );

  // -------------------------------------------------------------------------
  // 3. Detect languages and load matching plugin rules
  // -------------------------------------------------------------------------

  const languages = detectLanguages(prDiff.files);
  const allPlugins = loadLanguagePlugins("./config");
  const relevantPlugins: Record<string, LanguagePlugin> = {};
  for (const lang of languages) {
    if (allPlugins[lang]) relevantPlugins[lang] = allPlugins[lang];
  }

  await job.log(`Languages: ${languages.join(", ") || "none detected"}`);

  // -------------------------------------------------------------------------
  // 4. Determine required reviewers from CODEOWNERS
  // -------------------------------------------------------------------------

  const changedPaths = prDiff.files.map((f) => f.path);
  const requiredReviewers = codeownersContent
    ? getRequiredReviewers(codeownersContent, changedPaths)
    : [];

  if (requiredReviewers.length > 0) {
    await job.log(`CODEOWNERS reviewers: ${requiredReviewers.join(", ")}`);
  }

  // -------------------------------------------------------------------------
  // 5. Fetch learning context (if enabled — never fails the job)
  // -------------------------------------------------------------------------

  let learningCtx: LearningContext | null = null;
  if (ctx.config.learning.enabled) {
    try {
      // Dynamic import so the module is only loaded when learning is on
      const { getRelevantContext } = await import("../../learning/retrieval.js");
      learningCtx = await getRelevantContext(ctx, {
        files: changedPaths,
        author: pr.author.display_name,
        languages,
        repo: repo.slug,
      });
      await job.log("Learning context retrieved");
    } catch (err) {
      await job.log(
        `Learning context retrieval failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 6. Choose Claude model based on complexity
  // -------------------------------------------------------------------------

  const threshold = ctx.config.integrations.claude.deep_analysis_threshold;
  const useDeepModel = prDiff.totalLines > threshold.lines;
  const model = useDeepModel
    ? ctx.config.integrations.claude.deep_analysis_model
    : ctx.config.integrations.claude.default_model;

  await job.log(
    `Using model: ${model}${useDeepModel ? " (deep analysis — diff exceeds threshold)" : ""}`,
  );

  // -------------------------------------------------------------------------
  // 7. Truncate raw diff for the prompt context window
  // -------------------------------------------------------------------------

  const truncatedDiff = truncateDiffForPrompt(prDiff, MAX_DIFF_CHARS);

  // -------------------------------------------------------------------------
  // 8. Build the user message and call Claude
  // -------------------------------------------------------------------------

  const userMessage = JSON.stringify({
    branch,
    ticket: jiraTicket ?? {
      key: resolvedTicketKey,
      summary: "Ticket not found — generate description from diff",
      description: "",
    },
    diff: {
      files: prDiff.files.map((f) => ({
        path: f.path,
        status: f.status,
        linesAdded: f.linesAdded,
        linesRemoved: f.linesRemoved,
        language: f.language,
        isGenerated: f.isGenerated,
      })),
      total_lines: prDiff.totalLines,
      summary: prDiff.fileSummary,
      raw_truncated: truncatedDiff,
    },
    codeowners_reviewers: requiredReviewers,
    language_rules: relevantPlugins,
    learning: learningCtx,
    jira_base_url: ctx.config.integrations.jira.base_url,
    current_title: pr.title,
    current_description: pr.description,
  });

  await job.log(`Calling Claude (${model})`);

  let claudeResponse: Anthropic.Message;
  try {
    claudeResponse = await ctx.claude.messages.create({
      model,
      max_tokens: 4096,
      system: PR_AUTHOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });
  } catch (err) {
    await job.log(
      `Claude API call failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    await postFallbackComment(ctx, repoFullName, pr.id);
    return;
  }

  await job.log(
    `Claude response: ${claudeResponse.usage.input_tokens} in / ${claudeResponse.usage.output_tokens} out`,
  );

  // -------------------------------------------------------------------------
  // 9. Parse the JSON response
  // -------------------------------------------------------------------------

  const responseText = claudeResponse.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  const result = parseClaudeJSON<PRAuthorResult>(responseText);
  if (!result) {
    await job.log(
      `Failed to parse Claude response: ${responseText.slice(0, 500)}`,
    );
    await postFallbackComment(ctx, repoFullName, pr.id);
    return;
  }

  // -------------------------------------------------------------------------
  // 10. Update PR title and description
  // -------------------------------------------------------------------------

  try {
    await ctx.bitbucket.updatePR(repoFullName, pr.id, {
      title: result.title,
      description: result.description,
    });
    await job.log(`Updated PR title: ${result.title}`);
  } catch (err) {
    await job.log(
      `Failed to update PR: ${err instanceof Error ? err.message : String(err)}`,
    );
    // Don't return — still try to post comments and store in DB
  }

  // -------------------------------------------------------------------------
  // 11. Add required reviewers (each independently — one failure shouldn't
  //     prevent others from being added)
  // -------------------------------------------------------------------------

  const reviewersToAdd =
    result.required_reviewers.length > 0
      ? result.required_reviewers
      : requiredReviewers;

  for (const reviewer of reviewersToAdd) {
    try {
      await ctx.bitbucket.addReviewer(repoFullName, pr.id, reviewer);
    } catch (err) {
      await job.log(
        `Could not add reviewer ${reviewer}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 12. Post warnings as a single consolidated comment
  // -------------------------------------------------------------------------

  const warnings: string[] = [];

  if (result.size_warning) {
    warnings.push(result.size_warning);
  }
  if (result.risk_notes) {
    warnings.push(result.risk_notes);
  }
  if (!result.branch_valid && result.branch_suggestion) {
    warnings.push(
      `Branch name doesn't match convention. Suggested: \`${result.branch_suggestion}\``,
    );
  }

  if (warnings.length > 0) {
    try {
      await ctx.bitbucket.addComment(
        repoFullName,
        pr.id,
        `**PR Compliance Agent — Warnings:**\n\n${warnings.join("\n\n")}`,
      );
    } catch (err) {
      await job.log(
        `Failed to post warnings: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 13. Post suggested squash commit message
  // -------------------------------------------------------------------------

  if (result.commit_message) {
    try {
      await ctx.bitbucket.addComment(
        repoFullName,
        pr.id,
        `**Suggested squash-merge commit message:**\n` +
          `\`\`\`\n${result.commit_message}\n\`\`\`\n` +
          `_Copy this when squash-merging. It includes Jira Smart Commit commands._`,
      );
    } catch (err) {
      await job.log(
        `Failed to post commit message: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 14. Store in MySQL for audit trail and learning
  // -------------------------------------------------------------------------

  try {
    const prRecords = new PRRecordsRepo(ctx.db);
    await prRecords.upsertPR({
      repo_slug: repo.slug,
      workspace: repo.workspace?.slug ?? "",
      pr_id: pr.id,
      branch_name: branch,
      jira_ticket_key: resolvedTicketKey,
      author: pr.author.display_name,
      languages,
      files_changed: changedPaths,
      lines_added: prDiff.linesAdded,
      lines_removed: prDiff.linesRemoved,
      auto_title: result.title,
      auto_description: result.description,
    });
    await job.log("Stored PR record in database");
  } catch (err) {
    await job.log(
      `Failed to store PR record (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await job.log(`PR #${pr.id} auto-populated successfully`);
}

// =============================================================================
// revalidate — Re-check on PR update (new commits pushed)
// =============================================================================

async function handleRevalidate(
  job: Job<PRAuthorJobData>,
  ctx: SharedContext,
  pr: PRAuthorJobData["pr"],
  repo: PRAuthorJobData["repo"],
  repoFullName: string,
): Promise<void> {
  await job.log(`Revalidating PR #${pr.id} in ${repoFullName}`);

  // Fetch the updated diff
  let prDiff: DiffResult;
  try {
    prDiff = await ctx.bitbucket.getDiff(repoFullName, pr.id);
  } catch (err) {
    await job.log(
      `Could not fetch diff for revalidation: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  const maxLines = ctx.config.policy.pr_size.max_lines;

  // Post a warning if the PR has grown past the size limit
  if (prDiff.totalLines > maxLines) {
    try {
      await ctx.bitbucket.addComment(
        repoFullName,
        pr.id,
        `**PR Compliance Agent**: PR size is now **${prDiff.totalLines} lines** ` +
          `(limit: ${maxLines}). Please consider splitting into smaller PRs.\n\n` +
          `Use \`pr-agent plan\` to get a suggested split strategy.`,
      );
    } catch (err) {
      await job.log(
        `Failed to post size warning: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Update line counts in the DB record (don't touch title/description —
  // the human may have edited them)
  try {
    const prRecords = new PRRecordsRepo(ctx.db);
    await prRecords.upsertPR({
      repo_slug: repo.slug,
      workspace: repo.workspace?.slug ?? "",
      pr_id: pr.id,
      lines_added: prDiff.linesAdded,
      lines_removed: prDiff.linesRemoved,
      files_changed: prDiff.files.map((f) => f.path),
      languages: detectLanguages(prDiff.files),
    });
  } catch (err) {
    await job.log(
      `Failed to update PR record (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await job.log(
    `Revalidated PR #${pr.id}: ${prDiff.totalLines} lines (limit: ${maxLines})`,
  );
}

// =============================================================================
// Helpers
// =============================================================================

/**
 * Extract Jira ticket key from the branch name.
 *
 * Tries strict convention first (feat/PROJ-123-description), then falls
 * back to a loose match (any PROJ-123 pattern anywhere in the name).
 *
 * If neither matches, posts an error comment on the PR and returns null.
 * If only the loose match works, posts a warning comment but continues.
 */
async function extractTicketKey(
  branch: string,
  repoFullName: string,
  prId: number,
  ctx: SharedContext,
  job: Job,
): Promise<string | null> {
  const strictMatch = branch.match(STRICT_BRANCH_RE);
  if (strictMatch) {
    return strictMatch[1];
  }

  const looseMatch = branch.match(LOOSE_TICKET_RE);
  if (!looseMatch) {
    try {
      await ctx.bitbucket.addComment(
        repoFullName,
        prId,
        `**PR Compliance Agent**: Could not extract Jira ticket key from branch name.\n\n` +
          `Expected format: \`<type>/<TICKET-KEY>-<description>\`\n` +
          `Example: \`feat/PAY-892-webhook-retry-logic\`\n` +
          `Got: \`${branch}\`\n\n` +
          `Please rename your branch and update this PR.`,
      );
    } catch (err) {
      await job.log(
        `Failed to post branch error comment: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return null;
  }

  // Loose match found — warn but proceed
  try {
    await ctx.bitbucket.addComment(
      repoFullName,
      prId,
      `**PR Compliance Agent**: Branch name \`${branch}\` doesn't follow the naming convention.\n` +
        `Expected: \`<type>/<TICKET-KEY>-<description>\`\n` +
        `Found ticket key \`${looseMatch[1]}\` — proceeding with that.`,
    );
  } catch (err) {
    await job.log(
      `Failed to post branch warning comment: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return looseMatch[1];
}

/**
 * Truncate the raw diff to fit in the Claude prompt context window.
 * Prioritizes non-generated files — strips generated file blocks first.
 */
function truncateDiffForPrompt(
  diff: DiffResult,
  maxChars: number,
): string {
  const generatedPaths = new Set(
    diff.files.filter((f) => f.isGenerated).map((f) => f.path),
  );

  // Rebuild the diff from only non-generated file blocks
  const blocks = diff.raw.split(/^diff --git /m).filter(Boolean);
  const meaningfulBlocks: string[] = [];

  for (const block of blocks) {
    const pathMatch = block.match(/b\/(.+?)[\s\n]/);
    if (pathMatch && generatedPaths.has(pathMatch[1])) continue;
    meaningfulBlocks.push(block);
  }

  const meaningful =
    meaningfulBlocks.length > 0
      ? "diff --git " + meaningfulBlocks.join("diff --git ")
      : diff.raw;

  if (meaningful.length <= maxChars) return meaningful;

  return meaningful.slice(0, maxChars) + "\n... (truncated)";
}

/**
 * Strip markdown code fences and parse JSON from Claude's response.
 * Returns null if parsing fails.
 */
function parseClaudeJSON<T>(text: string): T | null {
  let cleaned = text.trim();

  // Remove opening fence: ```json or ```
  if (cleaned.startsWith("```")) {
    const firstNewline = cleaned.indexOf("\n");
    if (firstNewline !== -1) {
      cleaned = cleaned.slice(firstNewline + 1);
    }
  }

  // Remove closing fence
  if (cleaned.endsWith("```")) {
    cleaned = cleaned.slice(0, -3);
  }

  cleaned = cleaned.trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

/**
 * Post a fallback comment when Claude fails or returns unparseable output.
 * The developer can still write the description manually.
 */
async function postFallbackComment(
  ctx: SharedContext,
  repoFullName: string,
  prId: number,
): Promise<void> {
  try {
    await ctx.bitbucket.addComment(
      repoFullName,
      prId,
      `**PR Compliance Agent**: Auto-generation encountered an error. ` +
        `Please write the PR description manually following the team's guidelines.\n\n` +
        `Required sections: Summary, Jira Ticket, Changes, Testing Plan, Rollback Plan.`,
    );
  } catch {
    // If even the fallback comment fails, there's nothing more we can do.
    // The job will be logged as failed by BullMQ and retried.
  }
}
