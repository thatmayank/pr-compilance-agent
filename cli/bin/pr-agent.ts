#!/usr/bin/env node

import fs from "fs";
import path from "path";
import yaml from "js-yaml";

// =============================================================================
// Resolve server URL
// =============================================================================

function readConfigFile(): Record<string, unknown> | null {
  const configPath = path.join(process.env.HOME ?? "~", ".pr-agent.yml");
  if (!fs.existsSync(configPath)) return null;
  try {
    return yaml.load(fs.readFileSync(configPath, "utf-8")) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

const userConfig = readConfigFile();
const SERVER_URL =
  process.env.PR_AGENT_SERVER ??
  (userConfig?.server as string | undefined) ??
  "http://localhost:3000";

// =============================================================================
// API helper
// =============================================================================

export async function callAPI(
  endpoint: string,
  body?: unknown,
): Promise<unknown> {
  const url = `${SERVER_URL}${endpoint}`;
  const method = body !== undefined ? "POST" : "GET";

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : String(err);
    console.error(
      `\nCannot connect to PR Compliance Agent at ${SERVER_URL}. Is it running?\n\nError: ${msg}\n`,
    );
    process.exit(1);
  }

  if (!res.ok) {
    const text = await res.text();
    console.error(`\nAPI error (${res.status}): ${text}\n`);
    process.exit(1);
  }

  return res.json();
}

export { SERVER_URL };

// =============================================================================
// Git helpers
// =============================================================================

import { execSync } from "child_process";

export function getCurrentBranch(): string {
  return execSync("git rev-parse --abbrev-ref HEAD", {
    encoding: "utf-8",
  }).trim();
}

export function getDefaultBranch(): string {
  try {
    const output = execSync(
      "git remote show origin 2>/dev/null | grep 'HEAD branch' | awk '{print $NF}'",
      { encoding: "utf-8" },
    ).trim();
    return output || "main";
  } catch {
    return "main";
  }
}

export function getDiff(baseBranch: string): string {
  try {
    return execSync(`git diff ${baseBranch}...HEAD`, {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch {
    return "";
  }
}

export function getDiffStats(
  baseBranch: string,
): { lines_added: number; lines_removed: number } {
  try {
    const stat = execSync(`git diff ${baseBranch}...HEAD --stat`, {
      encoding: "utf-8",
    });
    const match = stat.match(
      /(\d+) insertions?\(\+\).*?(\d+) deletions?\(-\)/,
    );
    return {
      lines_added: parseInt(match?.[1] ?? "0", 10),
      lines_removed: parseInt(match?.[2] ?? "0", 10),
    };
  } catch {
    return { lines_added: 0, lines_removed: 0 };
  }
}

export function getCommits(
  baseBranch: string,
): Array<{ hash: string; message: string }> {
  try {
    const log = execSync(
      `git log ${baseBranch}...HEAD --format='%h|||%s'`,
      { encoding: "utf-8" },
    );
    return log
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const sep = line.indexOf("|||");
        return {
          hash: line.slice(0, sep),
          message: line.slice(sep + 3),
        };
      });
  } catch {
    return [];
  }
}

export function getRemoteInfo(): {
  workspace: string;
  repo: string;
} | null {
  try {
    const url = execSync("git remote get-url origin", {
      encoding: "utf-8",
    }).trim();
    // SSH: git@bitbucket.org:workspace/repo.git
    const sshMatch = url.match(
      /bitbucket\.org[:/]([^/]+)\/([^/.]+)/,
    );
    if (sshMatch) {
      return { workspace: sshMatch[1], repo: sshMatch[2] };
    }
    // HTTPS: https://bitbucket.org/workspace/repo.git
    const httpsMatch = url.match(
      /bitbucket\.org\/([^/]+)\/([^/.]+)/,
    );
    if (httpsMatch) {
      return { workspace: httpsMatch[1], repo: httpsMatch[2] };
    }
    return null;
  } catch {
    return null;
  }
}

export function extractTicketKey(branch: string): string | null {
  const match = branch.match(/([A-Z]+-\d+)/);
  return match ? match[1] : null;
}

// =============================================================================
// Command dispatch
// =============================================================================

async function main(): Promise<void> {
  const command = process.argv[2];

  switch (command) {
    case "plan": {
      const { runPlan } = await import("../commands/plan.js");
      await runPlan();
      break;
    }
    case "prepare": {
      const { runPrepare } = await import("../commands/prepare.js");
      await runPrepare();
      break;
    }
    case "validate": {
      const { runValidate } = await import("../commands/validate.js");
      await runValidate();
      break;
    }
    case "status": {
      const { runStatus } = await import("../commands/status.js");
      await runStatus();
      break;
    }
    case "help":
    case "--help":
    case "-h":
    case undefined:
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      printHelp();
      process.exit(1);
  }
}

function printHelp(): void {
  console.log(`
pr-agent — CLI for PR Compliance Agent

Usage: pr-agent <command> [options]

Commands:
  plan       Analyze your diff and suggest how to split a large PR
  prepare    Generate PR title, description, and commit message
  validate   Check branch name, commits, and diff size against policy
  status     Query the compliance status of a PR
  help       Show this help message

Configuration:
  Server URL is read from (in order):
    1. PR_AGENT_SERVER environment variable
    2. ~/.pr-agent.yml (server: "http://...")
    3. Default: http://localhost:3000

Examples:
  pr-agent plan                  # Suggest PR split strategy
  pr-agent prepare               # Generate PR artifacts
  pr-agent validate              # Check branch + commits
  pr-agent status 42             # Check compliance for PR #42
`);
}

main().catch((err) => {
  console.error("Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
