import type { Job } from "bullmq";
import type Anthropic from "@anthropic-ai/sdk";
import type {
  SharedContext,
  BitbucketPR,
  CommitStatus,
  CodeInsightReport,
  MonitorStatus,
  LintSuppression,
  PRComment,
} from "../../types.js";
import type { CIGateJobData } from "../jobs.js";
import { CI_ORCHESTRATOR_SYSTEM_PROMPT } from "../../integrations/claude/prompts/ci-orchestrator.js";
import { findLintSuppressions } from "../../handlers/shared/diff-analyzer.js";
import { mapFilesToServices } from "../../handlers/shared/service-mapper.js";
import { loadServiceMap } from "../../config/index.js";
import { PRRecordsRepo } from "../../database/repositories/pr-records.repo.js";

// =============================================================================
// Claude response shape
// =============================================================================

interface ComplianceReportResult {
  checks: Array<{
    name: string;
    status: "pass" | "fail" | "warning";
    details: string;
  }>;
  ai_review_summary: {
    critical: Array<{ file: string; line: number; finding: string }>;
    warning: Array<{
      file: string;
      line: number;
      finding: string;
      justified: boolean;
    }>;
    suggestion: Array<{ file: string; line: number; finding: string }>;
  };
  lint_suppressions: Array<{
    file: string;
    line: number;
    rule: string;
    has_justification: boolean;
    is_security_rule: boolean;
  }>;
  service_health: Array<{
    service: string;
    status: string;
    details: string;
  }>;
  merge_eligible: boolean;
  blockers: string[];
  warnings: string[];
  markdown: string;
}

// =============================================================================
// Main handler
// =============================================================================

export async function handleCIGateJob(
  job: Job<CIGateJobData>,
  ctx: SharedContext,
): Promise<void> {
  const { action, repo } = job.data;
  const repoFullName = repo.full_name;

  if (
    action === "check_status_created" ||
    action === "check_status_updated"
  ) {
    await handleCheckStatus(job, ctx, repoFullName);
  } else if (action === "track_ai_comment") {
    await handleTrackAIComment(job, ctx);
  } else {
    await job.log(`Unknown CI Gate action: ${action}`);
  }
}

// =============================================================================
// check_status_created / check_status_updated
// =============================================================================

async function handleCheckStatus(
  job: Job<CIGateJobData>,
  ctx: SharedContext,
  repoFullName: string,
): Promise<void> {
  // The job data for status actions always has a `status` field
  const { status, repo } = job.data as Extract<
    CIGateJobData,
    { action: "check_status_created" | "check_status_updated" }
  >;

  // -------------------------------------------------------------------------
  // 1. Get the commit hash from the status event
  // -------------------------------------------------------------------------

  const commitHash = status.commit?.hash;
  if (!commitHash) {
    await job.log("No commit hash in status event — skipping");
    return;
  }

  await job.log(
    `Status event: ${status.name} → ${status.state} for commit ${commitHash.slice(0, 12)}`,
  );

  // -------------------------------------------------------------------------
  // 2. Fetch all commit statuses for this commit
  // -------------------------------------------------------------------------

  let allStatuses: CommitStatus[];
  try {
    allStatuses = await ctx.bitbucket.getCommitStatuses(
      repoFullName,
      commitHash,
    );
  } catch (err) {
    await job.log(
      `Failed to fetch commit statuses: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  // -------------------------------------------------------------------------
  // 3. If any checks still in progress, wait (BullMQ will retry on next event)
  // -------------------------------------------------------------------------

  const pending = allStatuses.filter((s) => s.state === "INPROGRESS");
  if (pending.length > 0) {
    await job.log(
      `${pending.length} check(s) still in progress: ${pending.map((s) => s.name).join(", ")} — waiting`,
    );
    return;
  }

  await job.log(
    `All ${allStatuses.length} checks complete for commit ${commitHash.slice(0, 12)}. Generating compliance report.`,
  );

  // -------------------------------------------------------------------------
  // 4. Find the PR for this commit
  // -------------------------------------------------------------------------

  const prData = await findPRForCommit(ctx, repoFullName, commitHash);
  if (!prData) {
    await job.log(
      "Could not find an open PR for this commit — skipping compliance report",
    );
    return;
  }

  await job.log(`Found PR #${prData.id}: ${prData.title}`);

  // -------------------------------------------------------------------------
  // 5. Fetch all context in parallel
  // -------------------------------------------------------------------------

  const [reportsResult, commentsResult, diffResult] =
    await Promise.allSettled([
      ctx.bitbucket.getCodeInsightReports(repoFullName, commitHash),
      ctx.bitbucket.getPRComments(repoFullName, prData.id),
      ctx.bitbucket.getDiff(repoFullName, prData.id),
    ]);

  const reports: CodeInsightReport[] =
    reportsResult.status === "fulfilled" ? reportsResult.value : [];
  const comments: PRComment[] =
    commentsResult.status === "fulfilled" ? commentsResult.value : [];
  const diff =
    diffResult.status === "fulfilled" ? diffResult.value : null;

  if (reportsResult.status === "rejected") {
    await job.log(
      `Code insight reports fetch failed (non-fatal): ${reportsResult.reason}`,
    );
  }

  // -------------------------------------------------------------------------
  // 6. Scan for lint suppressions in the diff
  // -------------------------------------------------------------------------

  let suppressions: LintSuppression[] = [];
  if (diff) {
    suppressions = findLintSuppressions(diff.raw);
    if (suppressions.length > 0) {
      await job.log(
        `Found ${suppressions.length} lint suppression(s) in new code`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 7. Find AI review bot comments
  // -------------------------------------------------------------------------

  const aiComments = comments.filter(
    (c) =>
      c.user.display_name.toLowerCase().includes("bot") ||
      c.user.display_name.toLowerCase().includes("ai-review") ||
      c.user.display_name.toLowerCase().includes("compliance"),
  );

  // -------------------------------------------------------------------------
  // 8. Check Datadog for affected services
  // -------------------------------------------------------------------------

  let serviceHealth: MonitorStatus[] = [];
  if (diff) {
    const serviceMappings = loadServiceMap("./config");
    const changedPaths = diff.files.map((f) => f.path);
    const affectedServices = mapFilesToServices(
      changedPaths,
      serviceMappings,
    );

    if (affectedServices.length > 0) {
      const tags = affectedServices
        .filter((s) => s.datadog_tag)
        .map((s) => s.datadog_tag!);

      if (tags.length > 0) {
        await job.log(
          `Checking Datadog monitors for: ${tags.join(", ")}`,
        );
        serviceHealth = await ctx.datadog.getMonitorStatus(tags);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 9. Call Claude with CI Orchestrator prompt
  // -------------------------------------------------------------------------

  const userMessage = JSON.stringify({
    build_statuses: allStatuses,
    code_insight_reports: reports,
    ai_review_comments: aiComments.map((c) => ({
      user: c.user.display_name,
      body: c.content.raw,
      resolved: c.resolved ?? false,
    })),
    lint_suppressions: suppressions,
    pr_description: prData.description,
    service_health: serviceHealth,
    lint_suppression_policy: ctx.config.lint_suppression,
  });

  await job.log("Calling Claude for compliance report");

  let claudeResponse: Anthropic.Message;
  try {
    claudeResponse = await ctx.claude.messages.create({
      model: ctx.config.integrations.claude.default_model,
      max_tokens: 3000,
      system: CI_ORCHESTRATOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });
  } catch (err) {
    await job.log(
      `Claude API call failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    await postFallbackReport(ctx, repoFullName, prData.id, allStatuses);
    return;
  }

  await job.log(
    `Claude response: ${claudeResponse.usage.input_tokens} in / ${claudeResponse.usage.output_tokens} out`,
  );

  // -------------------------------------------------------------------------
  // 10. Parse the JSON response
  // -------------------------------------------------------------------------

  const responseText = claudeResponse.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  const report = parseClaudeJSON<ComplianceReportResult>(responseText);
  if (!report) {
    await job.log(
      `Failed to parse compliance report: ${responseText.slice(0, 500)}`,
    );
    await postFallbackReport(ctx, repoFullName, prData.id, allStatuses);
    return;
  }

  // -------------------------------------------------------------------------
  // 11. Post the compliance report as a PR comment
  // -------------------------------------------------------------------------

  const reportComment =
    report.markdown || buildFallbackMarkdown(report);

  try {
    await ctx.bitbucket.addComment(repoFullName, prData.id, reportComment);
    await job.log("Compliance report posted to PR");
  } catch (err) {
    await job.log(
      `Failed to post compliance report: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // -------------------------------------------------------------------------
  // 12. Update pr_records with compliance status
  // -------------------------------------------------------------------------

  try {
    const prRecords = new PRRecordsRepo(ctx.db);
    await prRecords.updateComplianceStatus(
      repo.slug,
      prData.id,
      report.merge_eligible ? "pass" : "fail",
      {
        checks: report.checks,
        blockers: report.blockers,
        warnings: report.warnings,
        ai_review_summary: report.ai_review_summary,
        lint_suppressions: report.lint_suppressions,
        service_health: report.service_health,
      },
    );
    await job.log("Compliance status stored in database");
  } catch (err) {
    await job.log(
      `Failed to update compliance status (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await job.log(
    `Compliance report for PR #${prData.id}: ${report.merge_eligible ? "MERGE ELIGIBLE" : "BLOCKED"} ` +
      `(${report.blockers.length} blocker(s), ${report.warnings.length} warning(s))`,
  );
}

// =============================================================================
// track_ai_comment — Track AI review comments for learning
// =============================================================================

async function handleTrackAIComment(
  job: Job<CIGateJobData>,
  ctx: SharedContext,
): Promise<void> {
  const data = job.data as Extract<
    CIGateJobData,
    { action: "track_ai_comment" }
  >;

  if (!ctx.config.learning.track_dismissal_rates) {
    await job.log("Dismissal rate tracking disabled — skipping");
    return;
  }

  // TODO: Phase 4 — Store the AI comment details for dismissal rate analysis.
  // When a reviewer resolves/dismisses an AI comment, compare against this
  // record to compute dismissal rates per finding type.
  await job.log(
    `Tracked AI review comment on PR #${data.pr.id} by ${data.comment.user.display_name}`,
  );
}

// =============================================================================
// Helpers
// =============================================================================

/**
 * Find an open PR whose head commit matches the given hash.
 * Compares the first 12 characters to handle short/full hash mismatches.
 */
async function findPRForCommit(
  ctx: SharedContext,
  repoFullName: string,
  commitHash: string,
): Promise<BitbucketPR | null> {
  const [workspace, repoSlug] = repoFullName.split("/");
  if (!workspace || !repoSlug) return null;

  try {
    const prs = await ctx.bitbucket.listOpenPRs(workspace, repoSlug);
    const hashPrefix = commitHash.slice(0, 12);

    return (
      prs.find((pr) =>
        pr.source.commit.hash.startsWith(hashPrefix),
      ) ?? null
    );
  } catch (err) {
    ctx.logger.warn(
      { err, repoFullName, commitHash },
      "Failed to search open PRs for commit",
    );
    return null;
  }
}

/**
 * Strip markdown code fences and parse JSON from Claude's response.
 */
function parseClaudeJSON<T>(text: string): T | null {
  let cleaned = text.trim();

  if (cleaned.startsWith("```")) {
    const firstNewline = cleaned.indexOf("\n");
    if (firstNewline !== -1) {
      cleaned = cleaned.slice(firstNewline + 1);
    }
  }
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
 * Build a basic markdown report from the structured data when Claude's
 * markdown field is missing or the whole call fails.
 */
function buildFallbackMarkdown(
  report: ComplianceReportResult,
): string {
  const lines: string[] = [];
  lines.push("## PR Compliance Report\n");

  // Checks table
  lines.push("| Check | Status | Details |");
  lines.push("|-------|--------|---------|");
  for (const check of report.checks) {
    const icon =
      check.status === "pass"
        ? "\u2705"
        : check.status === "fail"
          ? "\u274C"
          : "\u26A0\uFE0F";
    lines.push(`| ${check.name} | ${icon} | ${check.details} |`);
  }
  lines.push("");

  // AI review findings
  const { critical, warning } = report.ai_review_summary;
  if (critical.length > 0 || warning.length > 0) {
    lines.push("### AI Review Findings\n");
    for (const f of critical) {
      lines.push(
        `- \u274C **CRITICAL** \`${f.file}:${f.line}\`: ${f.finding}`,
      );
    }
    for (const f of warning) {
      const justified = f.justified ? " (justified)" : "";
      lines.push(
        `- \u26A0\uFE0F **WARNING** \`${f.file}:${f.line}\`: ${f.finding}${justified}`,
      );
    }
    lines.push("");
  }

  // Lint suppressions
  if (report.lint_suppressions.length > 0) {
    lines.push("### Lint Suppressions in New Code\n");
    for (const s of report.lint_suppressions) {
      const secTag = s.is_security_rule
        ? " \u{1F6A8} **Security rule — requires Security team sign-off**"
        : "";
      const justTag = s.has_justification ? "" : " (no justification)";
      lines.push(
        `- \`${s.file}:${s.line}\` — \`${s.rule}\`${justTag}${secTag}`,
      );
    }
    lines.push("");
  }

  // Service health
  if (report.service_health.length > 0) {
    lines.push("### Service Health\n");
    for (const s of report.service_health) {
      const icon =
        s.status === "OK"
          ? "\u2705"
          : s.status === "Alert"
            ? "\u274C"
            : "\u26A0\uFE0F";
      lines.push(`- ${icon} **${s.service}**: ${s.details}`);
    }
    lines.push("");
  }

  // Final verdict
  if (report.merge_eligible) {
    lines.push("### Merge Eligibility: \u2705 Ready\n");
    if (report.warnings.length > 0) {
      lines.push("**Warnings:**");
      for (const w of report.warnings) {
        lines.push(`- \u26A0\uFE0F ${w}`);
      }
    }
  } else {
    lines.push("### Merge Eligibility: \u274C BLOCKED\n");
    lines.push("**Blockers:**");
    for (const b of report.blockers) {
      lines.push(`- \u274C ${b}`);
    }
  }

  return lines.join("\n");
}

/**
 * Post a minimal compliance report when Claude fails or returns bad JSON.
 * Shows the raw check statuses so the developer still gets useful feedback.
 */
async function postFallbackReport(
  ctx: SharedContext,
  repoFullName: string,
  prId: number,
  statuses: CommitStatus[],
): Promise<void> {
  const lines: string[] = [];
  lines.push("## PR Compliance Report\n");
  lines.push(
    "*Note: AI analysis unavailable — showing raw check statuses only.*\n",
  );

  lines.push("| Check | Status |");
  lines.push("|-------|--------|");
  for (const s of statuses) {
    const icon =
      s.state === "SUCCESSFUL"
        ? "\u2705"
        : s.state === "FAILED"
          ? "\u274C"
          : "\u26A0\uFE0F";
    lines.push(`| ${s.name} | ${icon} ${s.state} |`);
  }

  const allPassed = statuses.every((s) => s.state === "SUCCESSFUL");
  lines.push("");
  lines.push(
    allPassed
      ? "### CI Status: \u2705 All checks passed"
      : "### CI Status: \u274C Some checks failed",
  );

  try {
    await ctx.bitbucket.addComment(repoFullName, prId, lines.join("\n"));
  } catch {
    // Last resort — nothing more we can do
  }
}
