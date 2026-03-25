import {
  callAPI,
  getCurrentBranch,
  getDefaultBranch,
  getDiff,
  extractTicketKey,
} from "../bin/pr-agent.js";

interface SplitItem {
  branch: string;
  description: string;
  files: string[];
  estimated_lines: number;
  depends_on: string | null;
}

interface PlanResult {
  recommended_split?: SplitItem[];
  total_prs?: number;
  error?: string;
  raw?: string;
}

export async function runPlan(): Promise<void> {
  console.log("Analyzing diff against base branch...\n");

  const branch = getCurrentBranch();
  const baseBranch = getDefaultBranch();
  const diff = getDiff(baseBranch);
  const ticketKey = extractTicketKey(branch);

  if (!diff) {
    console.log("No diff found against", baseBranch);
    return;
  }

  const result = (await callAPI("/api/plan", {
    branch,
    diff,
    ticket_key: ticketKey,
  })) as PlanResult;

  if (result.error) {
    console.error("Error:", result.error);
    if (result.raw) {
      console.log("\nRaw response:", result.raw);
    }
    return;
  }

  if (!result.recommended_split || result.recommended_split.length === 0) {
    console.log("No split recommended — your PR looks good as-is.");
    return;
  }

  console.log(
    `Recommended: split into ${result.total_prs ?? result.recommended_split.length} PR(s)\n`,
  );

  for (let i = 0; i < result.recommended_split.length; i++) {
    const pr = result.recommended_split[i];
    console.log(`PR ${i + 1}: ${pr.branch}`);
    console.log(`  ${pr.description}`);
    console.log(`  ~${pr.estimated_lines} lines, ${pr.files.length} file(s)`);
    if (pr.depends_on) {
      console.log(`  Depends on: ${pr.depends_on}`);
    }
    console.log();
  }
}
