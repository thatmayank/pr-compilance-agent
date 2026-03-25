import {
  callAPI,
  getCurrentBranch,
  getDefaultBranch,
  getCommits,
  getDiffStats,
} from "../bin/pr-agent.js";

interface ValidateResult {
  valid: boolean;
  errors: string[];
  warnings?: string[];
}

export async function runValidate(): Promise<void> {
  console.log("Validating...\n");

  const branch = getCurrentBranch();
  const baseBranch = getDefaultBranch();
  const commits = getCommits(baseBranch);
  const diffStats = getDiffStats(baseBranch);

  const result = (await callAPI("/api/validate", {
    branch,
    commits,
    diff_stats: diffStats,
  })) as ValidateResult;

  if (result.valid) {
    console.log("\x1b[32m\u2705 All checks passed!\x1b[0m\n");
  } else {
    console.log("\x1b[31m\u274C Validation failed:\x1b[0m\n");
    for (const err of result.errors) {
      console.log(`  \x1b[31m\u274C ${err}\x1b[0m`);
    }
    console.log();
  }

  if (result.warnings && result.warnings.length > 0) {
    for (const warn of result.warnings) {
      console.log(`  \x1b[33m\u26A0\uFE0F  ${warn}\x1b[0m`);
    }
    console.log();
  }

  // Print summary
  console.log(`Branch:  ${branch}`);
  console.log(`Commits: ${commits.length}`);
  console.log(
    `Diff:    +${diffStats.lines_added}/-${diffStats.lines_removed} lines`,
  );

  if (!result.valid) {
    process.exit(1);
  }
}
