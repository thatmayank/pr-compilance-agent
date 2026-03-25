import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type Anthropic from "@anthropic-ai/sdk";
import type { SharedContext } from "../types.js";
import { PR_AUTHOR_SYSTEM_PROMPT } from "../integrations/claude/prompts/pr-author.js";
import { PRRecordsRepo } from "../database/repositories/pr-records.repo.js";
import { ReviewPatternsRepo } from "../database/repositories/review-patterns.repo.js";
import { ViolationsRepo } from "../database/repositories/violations.repo.js";

export async function apiRoutes(app: FastifyInstance): Promise<void> {
  const ctx = (app as unknown as { ctx: SharedContext }).ctx;

  // ===========================================================================
  // CLI: pr-agent plan — Suggest how to split a large PR
  // ===========================================================================

  app.post("/api/plan", async (req: FastifyRequest, reply: FastifyReply) => {
    const { branch, diff, ticket_key } = req.body as {
      branch?: string;
      diff?: string;
      ticket_key?: string;
    };

    const maxLines = ctx.config.policy.pr_size.max_lines;

    let claudeResponse: Anthropic.Message;
    try {
      claudeResponse = await ctx.claude.messages.create({
        model: ctx.config.integrations.claude.default_model,
        max_tokens: 3000,
        system:
          `You are a PR planning assistant. Given a diff that exceeds ${maxLines} lines, ` +
          `suggest how to split it into smaller stacked PRs. Output JSON (no markdown fences): ` +
          `{"recommended_split": [{"branch": "...", "description": "...", "files": [...], ` +
          `"estimated_lines": N, "depends_on": "branch name or null"}], "total_prs": N}`,
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              branch,
              diff: diff?.slice(0, 10_000),
              ticket_key,
            }),
          },
        ],
      });
    } catch (err) {
      return reply.code(500).send({
        error: "Claude API call failed",
        details: err instanceof Error ? err.message : String(err),
      });
    }

    const text = extractText(claudeResponse);
    return parseOrRaw(text);
  });

  // ===========================================================================
  // CLI: pr-agent prepare — Generate PR title + description + commit message
  // ===========================================================================

  app.post("/api/prepare", async (req: FastifyRequest, reply: FastifyReply) => {
    const { branch, diff, ticket_key } = req.body as {
      branch?: string;
      diff?: string;
      ticket_key?: string;
    };

    const resolvedKey =
      ticket_key ?? branch?.match(/([A-Z]+-\d+)/)?.[1] ?? null;

    let ticket = null;
    if (resolvedKey) {
      try {
        ticket = await ctx.jira.getTicket(resolvedKey);
      } catch {
        // Jira unavailable — proceed without ticket
      }
    }

    let claudeResponse: Anthropic.Message;
    try {
      claudeResponse = await ctx.claude.messages.create({
        model: ctx.config.integrations.claude.default_model,
        max_tokens: 4096,
        system: PR_AUTHOR_SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              branch,
              ticket: ticket ?? {
                key: resolvedKey,
                summary: "Unknown",
                description: "",
              },
              diff: {
                raw_truncated: diff?.slice(0, 12_000),
                total_lines:
                  (diff?.match(/\n\+/g) ?? []).length,
              },
              jira_base_url: ctx.config.integrations.jira.base_url,
            }),
          },
        ],
      });
    } catch (err) {
      return reply.code(500).send({
        error: "Claude API call failed",
        details: err instanceof Error ? err.message : String(err),
      });
    }

    const text = extractText(claudeResponse);
    return parseOrRaw(text);
  });

  // ===========================================================================
  // CLI: pr-agent validate — Check branch, commits, diff size
  // ===========================================================================

  app.post("/api/validate", async (req: FastifyRequest) => {
    const { branch, commits, diff_stats } = req.body as {
      branch?: string;
      commits?: Array<{ hash?: string; message: string }>;
      diff_stats?: { lines_added: number; lines_removed: number };
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    // Validate branch name
    if (branch) {
      const branchRegex = new RegExp(ctx.config.policy.naming.branch_pattern);
      if (!branchRegex.test(branch)) {
        errors.push(
          `Branch "${branch}" doesn't match pattern: ${ctx.config.policy.naming.branch_pattern}`,
        );
      }
    }

    // Validate commits have ticket keys
    if (ctx.config.policy.naming.commit_require_ticket && commits) {
      for (const commit of commits) {
        if (!/[A-Z]+-\d+/.test(commit.message)) {
          const short = commit.hash?.slice(0, 7) ?? "?";
          errors.push(
            `Commit ${short} missing Jira ticket key: "${commit.message}"`,
          );
        }
      }
    }

    // Check diff size
    if (diff_stats) {
      const totalLines = diff_stats.lines_added + diff_stats.lines_removed;
      const maxLines = ctx.config.policy.pr_size.max_lines;
      if (totalLines > maxLines) {
        warnings.push(
          `Diff is ${totalLines} lines (limit: ${maxLines}). Consider splitting.`,
        );
      }
    }

    return { valid: errors.length === 0, errors, warnings };
  });

  // ===========================================================================
  // Dashboard: PR compliance status
  // ===========================================================================

  app.get(
    "/api/pr/:workspace/:repo/:prId/status",
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { repo, prId } = req.params as {
        workspace: string;
        repo: string;
        prId: string;
      };

      const prRecords = new PRRecordsRepo(ctx.db);

      try {
        const record = await prRecords.getPR(repo, parseInt(prId, 10));
        if (!record) {
          return reply.code(404).send({ error: "PR not found" });
        }
        return {
          repo_slug: record.repo_slug,
          pr_id: record.pr_id,
          compliance_status: record.compliance_status,
          compliance_details: record.compliance_details,
          author: record.author,
          title: record.final_title ?? record.auto_title,
          jira_ticket_key: record.jira_ticket_key,
          lines_added: record.lines_added,
          lines_removed: record.lines_removed,
          was_emergency_merge: record.was_emergency_merge,
          created_at: record.created_at,
          merged_at: record.merged_at,
        };
      } catch (err) {
        return reply.code(500).send({
          error: "Database query failed",
          details: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // ===========================================================================
  // Dashboard: Aggregated compliance summary
  // ===========================================================================

  app.get(
    "/api/compliance/summary",
    async (req: FastifyRequest) => {
      const { from, to, repo_slug } = req.query as {
        from?: string;
        to?: string;
        repo_slug?: string;
      };

      const dateFrom = from ? new Date(from) : new Date(Date.now() - 30 * 24 * 3600_000);
      const dateTo = to ? new Date(to) : new Date();

      const prRecords = new PRRecordsRepo(ctx.db);
      const violationsRepo = new ViolationsRepo(ctx.db);

      const [prs, violations] = await Promise.allSettled([
        prRecords.getRecentPRs({
          repo_slug,
          since: dateFrom,
          limit: 1000,
        }),
        violationsRepo.getViolationSummary({ from: dateFrom, to: dateTo }),
      ]);

      const prList = prs.status === "fulfilled" ? prs.value : [];
      const violationList =
        violations.status === "fulfilled" ? violations.value : [];

      const total = prList.length;
      const passed = prList.filter((p) => p.compliance_status === "pass").length;
      const failed = prList.filter((p) => p.compliance_status === "fail").length;
      const warned = prList.filter((p) => p.compliance_status === "warning").length;

      return {
        period: { from: dateFrom.toISOString(), to: dateTo.toISOString() },
        total_prs: total,
        compliance_rate: total > 0 ? Math.round((passed / total) * 100) : 0,
        by_status: { pass: passed, fail: failed, warning: warned },
        violations: violationList,
      };
    },
  );

  // ===========================================================================
  // Dashboard: Learned review patterns
  // ===========================================================================

  app.get(
    "/api/learning/patterns",
    async (req: FastifyRequest) => {
      const { language, min_frequency } = req.query as {
        language?: string;
        min_frequency?: string;
      };

      const patternsRepo = new ReviewPatternsRepo(ctx.db);
      const minFreq = parseInt(min_frequency ?? "1", 10);

      try {
        const patterns = await patternsRepo.getActivePatterns(
          language ?? "typescript",
          minFreq,
        );
        return { patterns, count: patterns.length };
      } catch (err) {
        return {
          error: "Failed to fetch patterns",
          details: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );
}

// =============================================================================
// Helpers
// =============================================================================

function extractText(response: Anthropic.Message): string {
  return response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
}

function parseOrRaw(text: string): unknown {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    const nl = cleaned.indexOf("\n");
    if (nl !== -1) cleaned = cleaned.slice(nl + 1);
  }
  if (cleaned.endsWith("```")) {
    cleaned = cleaned.slice(0, -3).trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return { error: "Could not parse response", raw: text };
  }
}
