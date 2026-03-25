import cron from "node-cron";
import type { SharedContext } from "../types.js";

/**
 * Setup all scheduled jobs using node-cron.
 * Each job is wrapped in try/catch so one failure doesn't affect others.
 */
export function setupScheduler(ctx: SharedContext): void {
  const { config, logger } = ctx;
  const schedConfig = config.scheduler;

  // ===========================================================================
  // Staleness check — find and warn/auto-close inactive PRs
  // ===========================================================================

  cron.schedule(schedConfig.staleness_check.cron, async () => {
    logger.info("Scheduler: running staleness check");
    try {
      await runStalenessCheck(ctx);
      logger.info("Scheduler: staleness check complete");
    } catch (err) {
      logger.error({ err }, "Scheduler: staleness check failed");
    }
  });

  // ===========================================================================
  // Daily SLA report — review response time metrics
  // ===========================================================================

  cron.schedule(schedConfig.daily_sla_report.cron, async () => {
    logger.info("Scheduler: running daily SLA report");
    try {
      await runDailySLAReport(ctx);
      logger.info("Scheduler: daily SLA report complete");
    } catch (err) {
      logger.error({ err }, "Scheduler: daily SLA report failed");
    }
  });

  // ===========================================================================
  // Weekly compliance report — aggregated stats
  // ===========================================================================

  cron.schedule(schedConfig.weekly_compliance_report.cron, async () => {
    logger.info("Scheduler: running weekly compliance report");
    try {
      await runWeeklyComplianceReport(ctx);
      logger.info("Scheduler: weekly compliance report complete");
    } catch (err) {
      logger.error({ err }, "Scheduler: weekly compliance report failed");
    }
  });

  logger.info(
    {
      staleness: schedConfig.staleness_check.cron,
      daily_sla: schedConfig.daily_sla_report.cron,
      weekly: schedConfig.weekly_compliance_report.cron,
    },
    "Scheduler initialized with cron expressions",
  );
}

// =============================================================================
// Staleness check
// =============================================================================

async function runStalenessCheck(ctx: SharedContext): Promise<void> {
  const { config, bitbucket, slack, logger } = ctx;
  const workspace = config.integrations.bitbucket.workspace;
  const inactiveDays = config.policy.staleness.inactive_close_days;
  const warningHours = config.policy.staleness.warning_before_close_hours;

  let prs;
  try {
    prs = await bitbucket.listOpenPRs(workspace);
  } catch (err) {
    logger.warn({ err }, "Could not list open PRs for staleness check");
    return;
  }

  const now = Date.now();
  const inactiveThresholdMs = inactiveDays * 24 * 3600_000;
  const warningThresholdMs = inactiveThresholdMs - warningHours * 3600_000;

  const stale: Array<{ pr: typeof prs[number]; daysInactive: number }> = [];

  for (const pr of prs) {
    const lastUpdate = new Date(pr.updated_on).getTime();
    const elapsed = now - lastUpdate;

    if (elapsed > inactiveThresholdMs) {
      const daysInactive = Math.round(elapsed / (24 * 3600_000));
      stale.push({ pr, daysInactive });

      // Post warning comment before closing
      try {
        await bitbucket.addComment(
          `${workspace}/${pr.source.branch.name.split("/")[0]}`,
          pr.id,
          `**PR Compliance Agent**: This PR has been inactive for ${daysInactive} day(s) ` +
            `and will be auto-closed per team policy. Push a commit or comment to keep it open.`,
        );
      } catch {
        // best effort
      }
    } else if (elapsed > warningThresholdMs) {
      const hoursLeft = Math.round(
        (inactiveThresholdMs - elapsed) / 3600_000,
      );
      try {
        await bitbucket.addComment(
          `${workspace}/${pr.source.branch.name.split("/")[0]}`,
          pr.id,
          `**PR Compliance Agent**: This PR will be auto-closed in ~${hoursLeft} hour(s) ` +
            `due to inactivity. Push a commit or comment to keep it open.`,
        );
      } catch {
        // best effort
      }
    }
  }

  if (stale.length > 0) {
    const summary = stale
      .map((s) => `- #${s.pr.id} ${s.pr.title} (${s.daysInactive}d inactive)`)
      .join("\n");

    try {
      await slack.post(
        config.integrations.slack.channels.compliance_reports,
        `*Stale PR Report*\n\n${stale.length} stale PR(s) detected:\n${summary}`,
      );
    } catch {
      // best effort
    }
  }
}

// =============================================================================
// Daily SLA report
// =============================================================================

async function runDailySLAReport(ctx: SharedContext): Promise<void> {
  const { db, slack, config, logger } = ctx;

  const yesterday = new Date(Date.now() - 24 * 3600_000);

  try {
    const [rows] = await db.query(
      `SELECT
         COUNT(*) AS total,
         AVG(time_to_first_review) AS avg_first_review_min,
         AVG(time_to_merge) AS avg_merge_min,
         SUM(CASE WHEN time_to_first_review > ? THEN 1 ELSE 0 END) AS sla_breaches
       FROM pr_records
       WHERE created_at >= ?`,
      [config.policy.review_sla.first_response_minutes, yesterday],
    );

    const stats = (rows as Array<Record<string, unknown>>)[0];
    if (!stats || Number(stats.total) === 0) {
      logger.debug("No PRs in last 24h — skipping SLA report");
      return;
    }

    const message =
      `*Daily Review SLA Report*\n\n` +
      `PRs reviewed: ${stats.total}\n` +
      `Avg time to first review: ${Math.round(Number(stats.avg_first_review_min ?? 0))} min\n` +
      `Avg time to merge: ${Math.round(Number(stats.avg_merge_min ?? 0))} min\n` +
      `SLA breaches (>${config.policy.review_sla.first_response_minutes}min): ${stats.sla_breaches ?? 0}`;

    await slack.post(
      config.integrations.slack.channels.compliance_reports,
      message,
    );
  } catch (err) {
    logger.warn({ err }, "Daily SLA report query failed");
  }
}

// =============================================================================
// Weekly compliance report
// =============================================================================

async function runWeeklyComplianceReport(ctx: SharedContext): Promise<void> {
  const { db, slack, config, logger } = ctx;

  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);

  try {
    const [prRows] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN merged_at IS NOT NULL THEN 1 ELSE 0 END) AS merged,
         SUM(CASE WHEN closed_at IS NOT NULL AND merged_at IS NULL THEN 1 ELSE 0 END) AS closed,
         SUM(CASE WHEN compliance_status = 'pass' THEN 1 ELSE 0 END) AS compliant,
         SUM(CASE WHEN was_emergency_merge = TRUE THEN 1 ELSE 0 END) AS emergency,
         AVG(lines_added + lines_removed) AS avg_size,
         SUM(CASE WHEN (lines_added + lines_removed) > ? THEN 1 ELSE 0 END) AS over_limit
       FROM pr_records
       WHERE created_at >= ?`,
      [config.policy.pr_size.max_lines, weekAgo],
    );

    const [violationRows] = await db.query(
      `SELECT violation_type, COUNT(*) AS count
       FROM compliance_violations
       WHERE created_at >= ?
       GROUP BY violation_type
       ORDER BY count DESC`,
      [weekAgo],
    );

    const stats = (prRows as Array<Record<string, unknown>>)[0];
    if (!stats || Number(stats.total) === 0) {
      logger.debug("No PRs this week — skipping weekly report");
      return;
    }

    const total = Number(stats.total);
    const compliant = Number(stats.compliant ?? 0);
    const complianceRate = total > 0 ? Math.round((compliant / total) * 100) : 0;

    const violationLines = (violationRows as Array<{ violation_type: string; count: number }>)
      .map((v) => `- ${v.violation_type}: ${v.count}`)
      .join("\n");

    const message =
      `*Weekly Compliance Report*\n\n` +
      `*Summary:*\n` +
      `- Total PRs: ${total}\n` +
      `- Merged: ${stats.merged ?? 0}\n` +
      `- Closed without merge: ${stats.closed ?? 0}\n` +
      `- Compliance rate: ${complianceRate}%\n` +
      `- Emergency merges: ${stats.emergency ?? 0}\n` +
      `- Avg PR size: ${Math.round(Number(stats.avg_size ?? 0))} lines\n` +
      `- PRs over ${config.policy.pr_size.max_lines} lines: ${stats.over_limit ?? 0}\n` +
      (violationLines
        ? `\n*Violations:*\n${violationLines}`
        : "\n*No violations this week*");

    await slack.post(
      config.integrations.slack.channels.compliance_reports,
      message,
    );
  } catch (err) {
    logger.warn({ err }, "Weekly compliance report failed");
  }
}
