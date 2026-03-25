import { execSync } from "child_process";
import {
  callAPI,
  getCurrentBranch,
  getDefaultBranch,
  getDiff,
  extractTicketKey,
} from "../bin/pr-agent.js";

interface PrepareResult {
  title?: string;
  description?: string;
  commit_message?: string;
  branch_valid?: boolean;
  branch_suggestion?: string;
  size_warning?: string;
  error?: string;
  raw?: string;
}

export async function runPrepare(): Promise<void> {
  console.log("Generating PR artifacts...\n");

  const branch = getCurrentBranch();
  const baseBranch = getDefaultBranch();
  const diff = getDiff(baseBranch);
  const ticketKey = extractTicketKey(branch);

  if (!diff) {
    console.log("No diff found against", baseBranch);
    return;
  }

  const result = (await callAPI("/api/prepare", {
    branch,
    diff,
    ticket_key: ticketKey,
  })) as PrepareResult;

  if (result.error) {
    console.error("Error:", result.error);
    if (result.raw) {
      console.log("\nRaw response:", result.raw);
    }
    return;
  }

  // Title
  if (result.title) {
    console.log(`PR Title:\n  ${result.title}\n`);
  }

  // Branch validation
  if (result.branch_valid === false && result.branch_suggestion) {
    console.log(
      `Branch: current name doesn't follow convention.`,
    );
    console.log(`  Suggested: ${result.branch_suggestion}\n`);
  }

  // Size warning
  if (result.size_warning) {
    console.log(`Size Warning: ${result.size_warning}\n`);
  }

  // Commit message
  if (result.commit_message) {
    console.log("Squash-merge commit message:");
    console.log("---");
    console.log(result.commit_message);
    console.log("---\n");

    // Try to copy to clipboard
    if (tryClipboard(result.commit_message)) {
      console.log("(Commit message copied to clipboard)\n");
    }
  }

  // Description
  if (result.description) {
    console.log("PR Description:");
    console.log("===");
    console.log(result.description);
    console.log("===");
  }
}

function tryClipboard(text: string): boolean {
  const commands = ["pbcopy", "xclip -selection clipboard", "xsel --clipboard"];

  for (const cmd of commands) {
    try {
      execSync(cmd, {
        input: text,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });
      return true;
    } catch {
      continue;
    }
  }
  return false;
}
