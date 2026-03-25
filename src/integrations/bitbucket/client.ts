import type { Logger } from "pino";
import type {
  AppConfig,
  BitbucketClient,
  BitbucketPR,
  CodeInsightReport,
  CommitStatus,
  DiffFile,
  DiffResult,
  PRActivity,
  PRComment,
} from "../../types.js";

// Patterns that identify auto-generated or dependency-managed files.
// These are excluded from meaningful line counts.
const GENERATED_FILE_PATTERNS = [
  /\.lock$/,
  /\.snap$/,
  /\/generated\//,
  /package-lock\.json$/,
  /yarn\.lock$/,
  /pnpm-lock\.yaml$/,
  /\.min\.(js|css)$/,
  /\.map$/,
];

/**
 * Determine file status from the diff block header lines.
 * Looks for new file mode, deleted file mode, rename from/to markers.
 */
function detectFileStatus(block: string): DiffFile["status"] {
  if (/^new file mode/m.test(block)) return "added";
  if (/^deleted file mode/m.test(block)) return "deleted";
  if (/^rename from /m.test(block)) return "renamed";
  return "modified";
}

/**
 * Extract file extension as a lowercase string (e.g. ".ts", ".java").
 * Returns empty string for extensionless files.
 */
function extractExtension(filePath: string): string {
  const lastDot = filePath.lastIndexOf(".");
  if (lastDot === -1 || lastDot === filePath.length - 1) return "";
  return filePath.slice(lastDot).toLowerCase();
}

/**
 * Parse a unified diff string into structured DiffResult.
 *
 * - Splits on "diff --git" boundaries
 * - Extracts file path from the "b/..." segment
 * - Counts +/- lines (skipping +++ and --- header lines)
 * - Detects binary files and generated/lock files
 * - Only counts meaningful (non-generated, non-binary) lines in totals
 */
export function parseDiff(raw: string): DiffResult {
  const files: DiffFile[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  // Split into per-file blocks. The first element before any "diff --git"
  // is empty or preamble, so filter it out.
  const fileBlocks = raw.split(/^diff --git /m).filter(Boolean);

  for (const block of fileBlocks) {
    // Extract the "b/" path — the destination file.
    // Handles paths with spaces by matching up to newline.
    const pathMatch = block.match(/b\/(.+?)(?:\s|\n)/);
    if (!pathMatch) continue;

    const filePath = pathMatch[1];
    const isBinary = /Binary files/.test(block);
    const isGenerated = GENERATED_FILE_PATTERNS.some((p) => p.test(filePath));
    const status = detectFileStatus(block);
    const ext = extractExtension(filePath);

    let added = 0;
    let removed = 0;

    if (!isBinary) {
      const lines = block.split("\n");
      for (const line of lines) {
        // Count added lines (starting with +) but skip the +++ header
        if (line.startsWith("+") && !line.startsWith("+++")) added++;
        // Count removed lines (starting with -) but skip the --- header
        if (line.startsWith("-") && !line.startsWith("---")) removed++;
      }
    }

    files.push({
      path: filePath,
      status,
      linesAdded: added,
      linesRemoved: removed,
      language: ext || undefined,
      isBinary,
      isGenerated,
    });

    // Only accumulate meaningful changes in the totals
    if (!isGenerated && !isBinary) {
      totalAdded += added;
      totalRemoved += removed;
    }
  }

  const fileSummary = files
    .filter((f) => !f.isGenerated && !f.isBinary)
    .map((f) => `${f.path} (+${f.linesAdded}/-${f.linesRemoved})`)
    .join("\n");

  return {
    files,
    totalLines: totalAdded + totalRemoved,
    linesAdded: totalAdded,
    linesRemoved: totalRemoved,
    fileSummary,
    raw,
  };
}

export class BitbucketClientImpl implements BitbucketClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly logger: Logger;

  constructor(
    config: AppConfig["integrations"]["bitbucket"],
    logger: Logger,
  ) {
    this.baseUrl = config.base_url.replace(/\/+$/, "");
    this.authHeader =
      "Basic " +
      Buffer.from(`${config.auth.username}:${config.auth.password}`).toString(
        "base64",
      );
    this.logger = logger.child({ integration: "bitbucket" });
  }

  // ---------------------------------------------------------------------------
  // Generic request helper
  // ---------------------------------------------------------------------------

  async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const url = path.startsWith("http") ? path : `${this.baseUrl}${path}`;
    this.logger.debug({ method, url }, "Bitbucket API request");

    try {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Bitbucket API ${method} ${path} failed (${res.status}): ${text}`,
        );
      }

      if (res.status === 204) return null;
      return await res.json();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Bitbucket API")) {
        throw err;
      }
      throw new Error(
        `Bitbucket API ${method} ${path} network error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Fetch raw diff text. Uses a separate fetch (not request()) because
   * the diff endpoint returns plain text, not JSON.
   */
  private async fetchRawDiff(
    repoFullName: string,
    prId: number,
  ): Promise<string> {
    const url = `${this.baseUrl}/repositories/${repoFullName}/pullrequests/${prId}/diff`;
    this.logger.debug({ url }, "Fetching PR diff");

    try {
      const res = await fetch(url, {
        headers: { Authorization: this.authHeader },
      });
      if (!res.ok) {
        throw new Error(
          `Bitbucket diff fetch failed (${res.status}): ${await res.text()}`,
        );
      }
      return await res.text();
    } catch (err) {
      throw new Error(
        `Failed to fetch diff for ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // PR operations
  // ---------------------------------------------------------------------------

  async getDiff(repoFullName: string, prId: number): Promise<DiffResult> {
    const raw = await this.fetchRawDiff(repoFullName, prId);
    return parseDiff(raw);
  }

  async getPR(repoFullName: string, prId: number): Promise<BitbucketPR> {
    this.logger.debug({ repoFullName, prId }, "Getting PR");
    try {
      return (await this.request(
        "GET",
        `/repositories/${repoFullName}/pullrequests/${prId}`,
      )) as BitbucketPR;
    } catch (err) {
      throw new Error(
        `Failed to get PR ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async updatePR(
    repoFullName: string,
    prId: number,
    data: { title?: string; description?: string },
  ): Promise<void> {
    this.logger.debug({ repoFullName, prId, fields: Object.keys(data) }, "Updating PR");
    try {
      await this.request(
        "PUT",
        `/repositories/${repoFullName}/pullrequests/${prId}`,
        data,
      );
    } catch (err) {
      throw new Error(
        `Failed to update PR ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async addComment(
    repoFullName: string,
    prId: number,
    body: string,
  ): Promise<void> {
    this.logger.debug({ repoFullName, prId }, "Adding comment to PR");
    try {
      await this.request(
        "POST",
        `/repositories/${repoFullName}/pullrequests/${prId}/comments`,
        { content: { raw: body } },
      );
    } catch (err) {
      throw new Error(
        `Failed to add comment to ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async addReviewer(
    repoFullName: string,
    prId: number,
    uuid: string,
  ): Promise<void> {
    this.logger.debug({ repoFullName, prId, uuid }, "Adding reviewer to PR");
    try {
      const pr = await this.getPR(repoFullName, prId);
      const existing = pr.reviewers.map((r) => ({ uuid: r.uuid }));

      // Skip if reviewer is already assigned
      if (existing.some((r) => r.uuid === uuid)) {
        this.logger.debug({ uuid }, "Reviewer already assigned, skipping");
        return;
      }

      await this.request(
        "PUT",
        `/repositories/${repoFullName}/pullrequests/${prId}`,
        { reviewers: [...existing, { uuid }] },
      );
    } catch (err) {
      throw new Error(
        `Failed to add reviewer ${uuid} to ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // File content (used for CODEOWNERS, etc.)
  // ---------------------------------------------------------------------------

  async getFileContent(
    repoFullName: string,
    branch: string,
    path: string,
  ): Promise<string> {
    const url = `${this.baseUrl}/repositories/${repoFullName}/src/${encodeURIComponent(branch)}/${path}`;
    this.logger.debug({ url }, "Fetching file content");

    try {
      const res = await fetch(url, {
        headers: { Authorization: this.authHeader },
      });
      if (!res.ok) {
        this.logger.debug(
          { status: res.status, path },
          "File not found or inaccessible",
        );
        return "";
      }
      return await res.text();
    } catch (err) {
      this.logger.warn(
        { err, repoFullName, branch, path },
        "Failed to fetch file content",
      );
      return "";
    }
  }

  // ---------------------------------------------------------------------------
  // Activity and comments
  // ---------------------------------------------------------------------------

  async getPRActivity(
    repoFullName: string,
    prId: number,
  ): Promise<PRActivity[]> {
    this.logger.debug({ repoFullName, prId }, "Fetching PR activity");
    try {
      const data = (await this.request(
        "GET",
        `/repositories/${repoFullName}/pullrequests/${prId}/activity`,
      )) as { values?: PRActivity[] };
      return data.values ?? [];
    } catch (err) {
      throw new Error(
        `Failed to get activity for ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async getPRComments(
    repoFullName: string,
    prId: number,
  ): Promise<PRComment[]> {
    this.logger.debug({ repoFullName, prId }, "Fetching PR comments");
    try {
      const data = (await this.request(
        "GET",
        `/repositories/${repoFullName}/pullrequests/${prId}/comments?pagelen=100`,
      )) as { values?: PRComment[] };
      return data.values ?? [];
    } catch (err) {
      throw new Error(
        `Failed to get comments for ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Commit statuses and code insight reports
  // ---------------------------------------------------------------------------

  async getCommitStatuses(
    repoFullName: string,
    commitHash: string,
  ): Promise<CommitStatus[]> {
    this.logger.debug({ repoFullName, commitHash }, "Fetching commit statuses");
    try {
      const data = (await this.request(
        "GET",
        `/repositories/${repoFullName}/commit/${commitHash}/statuses`,
      )) as { values?: CommitStatus[] };
      return data.values ?? [];
    } catch (err) {
      throw new Error(
        `Failed to get commit statuses for ${repoFullName}@${commitHash}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async getCodeInsightReports(
    repoFullName: string,
    commitHash: string,
  ): Promise<CodeInsightReport[]> {
    this.logger.debug(
      { repoFullName, commitHash },
      "Fetching code insight reports",
    );
    try {
      const data = (await this.request(
        "GET",
        `/repositories/${repoFullName}/commit/${commitHash}/reports`,
      )) as { values?: CodeInsightReport[] };
      return data.values ?? [];
    } catch (err) {
      throw new Error(
        `Failed to get code insight reports for ${repoFullName}@${commitHash}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // PR lifecycle
  // ---------------------------------------------------------------------------

  async declinePR(repoFullName: string, prId: number): Promise<void> {
    this.logger.debug({ repoFullName, prId }, "Declining PR");
    try {
      await this.request(
        "POST",
        `/repositories/${repoFullName}/pullrequests/${prId}/decline`,
      );
    } catch (err) {
      throw new Error(
        `Failed to decline PR ${repoFullName}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * List open PRs. When repoSlug is provided, lists PRs for that repo.
   * When omitted, lists all repos in the workspace then fetches open PRs
   * for each (uses Promise.allSettled so one repo failure doesn't block others).
   */
  async listOpenPRs(
    workspace: string,
    repoSlug?: string,
  ): Promise<BitbucketPR[]> {
    this.logger.debug({ workspace, repoSlug }, "Listing open PRs");

    try {
      if (repoSlug) {
        const data = (await this.request(
          "GET",
          `/repositories/${workspace}/${repoSlug}/pullrequests?state=OPEN&pagelen=50`,
        )) as { values?: BitbucketPR[] };
        return data.values ?? [];
      }

      // No specific repo — list all repos, then fetch PRs for each
      const repos = (await this.request(
        "GET",
        `/repositories/${workspace}?pagelen=100`,
      )) as { values?: Array<{ full_name: string }> };

      const repoList = repos.values ?? [];
      const results = await Promise.allSettled(
        repoList.map(async (repo) => {
          const data = (await this.request(
            "GET",
            `/repositories/${repo.full_name}/pullrequests?state=OPEN&pagelen=50`,
          )) as { values?: BitbucketPR[] };
          return data.values ?? [];
        }),
      );

      const allPRs: BitbucketPR[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") {
          allPRs.push(...result.value);
        } else {
          this.logger.warn(
            { reason: result.reason },
            "Failed to fetch PRs for one repo",
          );
        }
      }
      return allPRs;
    } catch (err) {
      throw new Error(
        `Failed to list open PRs for ${workspace}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
