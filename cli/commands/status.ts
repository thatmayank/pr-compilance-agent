import { callAPI, getRemoteInfo } from "../bin/pr-agent.js";

interface StatusResult {
  repo_slug: string;
  pr_id: number;
  compliance_status: "pass" | "fail" | "warning";
  compliance_details: unknown;
  author: string;
  title: string;
  jira_ticket_key: string | null;
  lines_added: number;
  lines_removed: number;
  was_emergency_merge: boolean;
  created_at: string;
  merged_at: string | null;
  error?: string;
}

export async function runStatus(): Promise<void> {
  const prIdArg = process.argv[3];

  if (!prIdArg) {
    console.error(
      "Usage: pr-agent status <pr-id>\n\nExample: pr-agent status 42",
    );
    process.exit(1);
  }

  const prId = parseInt(prIdArg, 10);
  if (isNaN(prId)) {
    console.error(`Invalid PR ID: "${prIdArg}". Must be a number.`);
    process.exit(1);
  }

  // Detect workspace and repo from git remote
  const remote = getRemoteInfo();
  if (!remote) {
    console.error(
      "Could not detect Bitbucket workspace/repo from git remote.\n" +
        "Make sure you're in a git repo with a Bitbucket origin.",
    );
    process.exit(1);
  }

  console.log(
    `Checking compliance status for PR #${prId} in ${remote.workspace}/${remote.repo}...\n`,
  );

  const result = (await callAPI(
    `/api/pr/${encodeURIComponent(remote.workspace)}/${encodeURIComponent(remote.repo)}/${prId}/status`,
  )) as StatusResult;

  if (result.error) {
    console.error(`Error: ${result.error}`);
    process.exit(1);
  }

  // Status with color
  const statusIcon =
    result.compliance_status === "pass"
      ? "\x1b[32m\u2705 PASS\x1b[0m"
      : result.compliance_status === "fail"
        ? "\x1b[31m\u274C FAIL\x1b[0m"
        : "\x1b[33m\u26A0\uFE0F  WARNING\x1b[0m";

  console.log(`PR #${result.pr_id}: ${result.title ?? "Untitled"}`);
  console.log(`Status:  ${statusIcon}`);
  console.log(`Author:  ${result.author ?? "Unknown"}`);

  if (result.jira_ticket_key) {
    console.log(`Ticket:  ${result.jira_ticket_key}`);
  }

  console.log(
    `Size:    +${result.lines_added}/-${result.lines_removed} lines`,
  );

  if (result.was_emergency_merge) {
    console.log(
      `\x1b[33m\u26A0\uFE0F  Emergency merge\x1b[0m`,
    );
  }

  console.log(`Created: ${result.created_at}`);
  if (result.merged_at) {
    console.log(`Merged:  ${result.merged_at}`);
  }

  // Print compliance details if available
  if (
    result.compliance_details &&
    typeof result.compliance_details === "object"
  ) {
    const details = result.compliance_details as Record<string, unknown>;

    if (Array.isArray(details.blockers) && details.blockers.length > 0) {
      console.log("\nBlockers:");
      for (const b of details.blockers) {
        console.log(`  \x1b[31m\u274C ${b}\x1b[0m`);
      }
    }

    if (Array.isArray(details.warnings) && details.warnings.length > 0) {
      console.log("\nWarnings:");
      for (const w of details.warnings) {
        console.log(`  \x1b[33m\u26A0\uFE0F  ${w}\x1b[0m`);
      }
    }
  }
}
