import type { Job } from "bullmq";
import type {
  SharedContext,
  BitbucketPR,
  Deployment,
  MonitorStatus,
} from "../../types.js";
import type { AuditJobData } from "../jobs.js";
import { mapFilesToServices } from "../../handlers/shared/service-mapper.js";
import { loadServiceMap } from "../../config/index.js";
import { PRRecordsRepo } from "../../database/repositories/pr-records.repo.js";
import { ViolationsRepo } from "../../database/repositories/violations.repo.js";

// =============================================================================
// Constants
// =============================================================================

/** How long to poll Devtron for a deploy (ms). */
const DEPLOY_POLL_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

/** Interval between Devtron deploy polls (ms). */
const DEPLOY_POLL_INTERVAL_MS = 30 * 1000; // 30 seconds

/** Jira ticket key in branch name. */
const TICKET_RE = /([A-Z]+-\d+)/;

// =============================================================================
// Main handler
// =============================================================================

export async function handleAuditJob(
  job: Job<AuditJobData>,
  ctx: SharedContext,
): Promise<void> {
  const data = job.data;
  const { action, pr, repo } = data;
  const repoFullName = repo.full_name;

  switch (action) {
    case "verify_merge":
      await handleVerifyMerge(job, ctx, pr, repo, repoFullName);
      break;

    case "start_deploy_watch":
      await handleDeployWatch(job, ctx, pr, repo, repoFullName);
      break;

    case "check_stale_approvals":
      await handleCheckStaleApprovals(job, pr);
      break;

    case "track_approval":
      await handleTrackApproval(job, data);
      break;

    case "track_unapproval":
      await job.log(
        `Unapproval tracked for PR #${pr.id} in ${repoFullName}`,
      );
      break;

    default:
      await job.log(`Unknown audit action: ${action}`);
  }
}

// =============================================================================
// verify_merge — Audit a merged PR for compliance violations
// =============================================================================

async function handleVerifyMerge(
  job: Job<AuditJobData>,
  ctx: SharedContext,
  pr: AuditJobData["pr"],
  repo: AuditJobData["repo"],
  repoFullName: string,
): Promise<void> {
  await job.log(`Auditing merge of PR #${pr.id} in ${repoFullName}`);

  // -------------------------------------------------------------------------
  // 1. Fetch PR with full participant/approval data
  // -------------------------------------------------------------------------

  let prData: BitbucketPR;
  try {
    prData = await ctx.bitbucket.getPR(repoFullName, pr.id);
  } catch (err) {
    await job.log(
      `Failed to fetch PR: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  // -------------------------------------------------------------------------
  // 2. Count approvals
  // -------------------------------------------------------------------------

  const approvals = prData.participants.filter(
    (p) => p.approved && p.role === "REVIEWER",
  );
  const approverNames = approvals.map((a) => a.user.display_name);
  const requiredCount = ctx.config.policy.approvals.required_count;

  await job.log(
    `Approvals: ${approvals.length}/${requiredCount} — ${approverNames.join(", ") || "none"}`,
  );

  // -------------------------------------------------------------------------
  // 3. Check for violations
  // -------------------------------------------------------------------------

  interface Violation {
    type: string;
    description: string;
    severity: "info" | "warning" | "error" | "critical";
  }

  const violations: Violation[] = [];

  // Insufficient approvals
  if (approvals.length < requiredCount) {
    violations.push({
      type: "insufficient_approvals",
      description:
        `PR merged with ${approvals.length} approval(s), ` +
        `but ${requiredCount} required.`,
      severity: "error",
    });
  }

  // Self-approval: author appears in the approvers list
  const authorName = prData.author.display_name;
  const authorUuid = prData.author.uuid;
  const selfApproved = prData.participants.some(
    (p) =>
      p.approved &&
      (p.user.display_name === authorName),
  );
  if (selfApproved) {
    violations.push({
      type: "self_approval",
      description: `PR author "${authorName}" approved their own PR.`,
      severity: "critical",
    });
  }

  // Missing Jira ticket key in branch name
  const branch = prData.source.branch.name;
  if (!TICKET_RE.test(branch)) {
    violations.push({
      type: "missing_ticket_key",
      description:
        `Branch "${branch}" does not contain a Jira ticket key.`,
      severity: "warning",
    });
  }

  if (violations.length > 0) {
    await job.log(
      `Found ${violations.length} violation(s): ${violations.map((v) => v.type).join(", ")}`,
    );
  } else {
    await job.log("No violations found — merge is compliant");
  }

  // -------------------------------------------------------------------------
  // 4. Get the pr_records row ID for FK linkage
  // -------------------------------------------------------------------------

  const prRecords = new PRRecordsRepo(ctx.db);
  const violationsRepo = new ViolationsRepo(ctx.db);
  let prRecordId: number | null = null;

  try {
    const record = await prRecords.getPR(repo.slug, pr.id);
    prRecordId = record?.id ?? null;
  } catch (err) {
    await job.log(
      `Could not look up pr_record (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // -------------------------------------------------------------------------
  // 5. Store each violation in compliance_violations table
  // -------------------------------------------------------------------------

  for (const v of violations) {
    try {
      await violationsRepo.createViolation(
        prRecordId,
        v.type,
        v.description,
        v.severity,
      );
    } catch (err) {
      await job.log(
        `Failed to store violation "${v.type}" (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 6. Update pr_records with merge audit data
  // -------------------------------------------------------------------------

  // Detect emergency merge: merged with fewer approvals than required
  const wasEmergencyMerge = approvals.length < requiredCount;

  // Calculate time to merge (minutes from creation to now)
  const createdAt = new Date(prData.created_on).getTime();
  const mergedAt = Date.now();
  const timeToMerge = Math.round((mergedAt - createdAt) / 60_000);

  try {
    await prRecords.updateMergeData(repo.slug, pr.id, {
      final_title: prData.title,
      final_description: prData.description,
      approvers: approverNames,
      was_emergency_merge: wasEmergencyMerge,
      time_to_merge: timeToMerge,
    });
    await job.log("PR merge data stored in database");
  } catch (err) {
    await job.log(
      `Failed to update merge data (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // -------------------------------------------------------------------------
  // 7. Post Slack alert if violations found
  // -------------------------------------------------------------------------

  if (violations.length > 0) {
    const prLink = prData.links.html.href;
    const violationList = violations
      .map((v) => `- *${v.type}* (${v.severity}): ${v.description}`)
      .join("\n");

    const message =
      `*Compliance Violation Alert*\n\n` +
      `PR: <${prLink}|#${pr.id} ${prData.title}>\n` +
      `Repo: ${repoFullName}\n` +
      `Author: ${authorName}\n` +
      `Approvers: ${approverNames.join(", ") || "none"}\n\n` +
      `*Violations:*\n${violationList}`;

    try {
      await ctx.slack.post(
        ctx.config.integrations.slack.channels.compliance_reports,
        message,
      );
      await job.log("Slack violation alert sent");
    } catch (err) {
      await job.log(
        `Failed to send Slack alert (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  await job.log(
    `Merge audit complete for PR #${pr.id}: ${violations.length === 0 ? "COMPLIANT" : `${violations.length} VIOLATION(S)`}`,
  );
}

// =============================================================================
// start_deploy_watch — Monitor post-deploy health
// =============================================================================

async function handleDeployWatch(
  job: Job<AuditJobData>,
  ctx: SharedContext,
  pr: AuditJobData["pr"],
  repo: AuditJobData["repo"],
  repoFullName: string,
): Promise<void> {
  await job.log(`Starting deploy watch for PR #${pr.id}`);

  // -------------------------------------------------------------------------
  // 1. Map changed files to Devtron apps
  // -------------------------------------------------------------------------

  let changedFiles: string[];
  try {
    const diff = await ctx.bitbucket.getDiff(repoFullName, pr.id);
    changedFiles = diff.files.map((f) => f.path);
  } catch (err) {
    await job.log(
      `Failed to fetch diff for deploy watch: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  const serviceMappings = loadServiceMap("./config");
  const affectedServices = mapFilesToServices(changedFiles, serviceMappings);
  const devtronApps = affectedServices
    .filter((s) => s.devtron_app)
    .map((s) => s.devtron_app!);

  if (devtronApps.length === 0) {
    await job.log(
      "No Devtron apps mapped to changed files — skipping deploy watch",
    );
    return;
  }

  await job.log(
    `Watching Devtron apps: ${devtronApps.join(", ")}`,
  );

  // -------------------------------------------------------------------------
  // 2. Poll Devtron for deployments
  // -------------------------------------------------------------------------

  const watchStart = Date.now();
  const pollSince = new Date(watchStart - 5 * 60 * 1000); // look back 5 min
  let detectedDeploy: Deployment | null = null;
  let deployApp: string | null = null;

  while (Date.now() - watchStart < DEPLOY_POLL_TIMEOUT_MS) {
    for (const appName of devtronApps) {
      try {
        const deployments = await ctx.devtron.getDeployments(
          appName,
          pollSince,
        );
        const succeeded = deployments.find(
          (d) => d.status === "Succeeded",
        );
        if (succeeded) {
          detectedDeploy = succeeded;
          deployApp = appName;
          break;
        }
      } catch (err) {
        await job.log(
          `Devtron poll error for ${appName} (will retry): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (detectedDeploy) break;

    // Wait before next poll
    await sleep(DEPLOY_POLL_INTERVAL_MS);
  }

  if (!detectedDeploy || !deployApp) {
    await job.log(
      `No deploy detected within ${DEPLOY_POLL_TIMEOUT_MS / 60_000} minutes — ending watch`,
    );
    return;
  }

  await job.log(
    `Deploy detected: ${deployApp} (ID: ${detectedDeploy.id}, env: ${detectedDeploy.environment})`,
  );

  // -------------------------------------------------------------------------
  // 3. Wait the configured monitoring window
  // -------------------------------------------------------------------------

  const monitorWindowMs =
    ctx.config.integrations.datadog.monitor_window_minutes * 60 * 1000;

  await job.log(
    `Waiting ${ctx.config.integrations.datadog.monitor_window_minutes} minutes for monitoring window`,
  );
  await sleep(monitorWindowMs);

  // -------------------------------------------------------------------------
  // 4. Check Datadog monitors for affected services
  // -------------------------------------------------------------------------

  const datadogTags = affectedServices
    .filter((s) => s.datadog_tag)
    .map((s) => s.datadog_tag!);

  if (datadogTags.length === 0) {
    await job.log("No Datadog tags for affected services — done");
    return;
  }

  let monitors: MonitorStatus[];
  try {
    monitors = await ctx.datadog.getMonitorStatus(datadogTags);
  } catch (err) {
    await job.log(
      `Datadog check failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  const alerting = monitors.filter(
    (m) => m.overall_state === "Alert" || m.overall_state === "Warn",
  );

  if (alerting.length === 0) {
    await job.log(
      `All ${monitors.length} monitor(s) healthy after deploy — no issues`,
    );
    return;
  }

  // -------------------------------------------------------------------------
  // 5. Post Slack alert suggesting rollback
  // -------------------------------------------------------------------------

  const prLink = pr.links.html.href;
  const monitorList = alerting
    .map(
      (m) =>
        `- *${m.name}* — ${m.overall_state}`,
    )
    .join("\n");

  const alertMessage =
    `*Post-Deploy Anomaly Detected*\n\n` +
    `PR: <${prLink}|#${pr.id} ${pr.title}>\n` +
    `Repo: ${repoFullName}\n` +
    `Deployed app: ${deployApp}\n` +
    `Environment: ${detectedDeploy.environment}\n\n` +
    `*Alerting monitors:*\n${monitorList}\n\n` +
    `Consider rolling back the deployment.`;

  try {
    await ctx.slack.post(
      ctx.config.integrations.slack.channels.alerts,
      alertMessage,
    );
    await job.log("Post-deploy anomaly alert sent to Slack");
  } catch (err) {
    await job.log(
      `Failed to send Slack alert (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await job.log(
    `Deploy watch complete: ${alerting.length} alerting monitor(s) found`,
  );
}

// =============================================================================
// check_stale_approvals
// =============================================================================

async function handleCheckStaleApprovals(
  job: Job<AuditJobData>,
  pr: AuditJobData["pr"],
): Promise<void> {
  // Bitbucket's branch protection handles approval dismissal on push.
  // We log the event for SLA tracking. In Phase 3, the scheduler will
  // handle broader staleness detection across all open PRs.
  await job.log(
    `Stale approval check noted for PR #${pr.id} after push update. ` +
      `Bitbucket branch protection handles dismissal if stale_on_push is configured.`,
  );
}

// =============================================================================
// track_approval
// =============================================================================

async function handleTrackApproval(
  job: Job<AuditJobData>,
  data: AuditJobData,
): Promise<void> {
  // Narrow the union to the track_approval variant
  if (data.action !== "track_approval") return;
  const { approval, pr, repo } = data;

  await job.log(
    `Approval tracked: ${approval.user.display_name} approved PR #${pr.id} ` +
      `in ${repo.full_name} at ${approval.date}`,
  );

  // Track time-to-first-review for SLA calculation.
  // If this is the first review action, record the elapsed time.
  // In Phase 3, this will be expanded to update pr_records.time_to_first_review.
}

// =============================================================================
// Helpers
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
