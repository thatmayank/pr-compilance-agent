import type { Pool, RowDataPacket } from "mysql2/promise";

export interface PRRecordRow {
  id: number;
  repo_slug: string;
  workspace: string;
  pr_id: number;
  branch_name: string | null;
  jira_ticket_key: string | null;
  author: string | null;
  languages: string[] | null;
  files_changed: string[] | null;
  lines_added: number;
  lines_removed: number;
  auto_title: string | null;
  final_title: string | null;
  auto_description: string | null;
  final_description: string | null;
  description_edit_diff: string | null;
  compliance_status: "pass" | "fail" | "warning";
  compliance_details: Record<string, unknown> | null;
  review_rounds: number;
  time_to_first_review: number | null;
  time_to_merge: number | null;
  approvers: string[] | null;
  was_emergency_merge: boolean;
  was_reverted: boolean;
  revert_pr_id: number | null;
  incident_id: string | null;
  created_at: Date;
  merged_at: Date | null;
  closed_at: Date | null;
}

export interface UpsertPRData {
  repo_slug: string;
  workspace: string;
  pr_id: number;
  branch_name?: string;
  jira_ticket_key?: string;
  author?: string;
  languages?: string[];
  files_changed?: string[];
  lines_added?: number;
  lines_removed?: number;
  auto_title?: string;
  final_title?: string;
  auto_description?: string;
  final_description?: string;
  description_edit_diff?: string;
}

export interface PRFilters {
  repo_slug?: string;
  author?: string;
  compliance_status?: "pass" | "fail" | "warning";
  since?: Date;
  limit?: number;
  offset?: number;
}

export interface MergeData {
  final_title?: string;
  final_description?: string;
  description_edit_diff?: string;
  approvers?: string[];
  was_emergency_merge?: boolean;
  time_to_merge?: number;
}

export class PRRecordsRepo {
  constructor(private readonly db: Pool) {}

  /**
   * Insert a new PR record or update on conflict (same repo_slug + pr_id).
   */
  async upsertPR(data: UpsertPRData): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO pr_records
          (repo_slug, workspace, pr_id, branch_name, jira_ticket_key, author,
           languages, files_changed, lines_added, lines_removed,
           auto_title, final_title, auto_description, final_description,
           description_edit_diff, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE
           branch_name = COALESCE(VALUES(branch_name), branch_name),
           jira_ticket_key = COALESCE(VALUES(jira_ticket_key), jira_ticket_key),
           author = COALESCE(VALUES(author), author),
           languages = COALESCE(VALUES(languages), languages),
           files_changed = COALESCE(VALUES(files_changed), files_changed),
           lines_added = COALESCE(VALUES(lines_added), lines_added),
           lines_removed = COALESCE(VALUES(lines_removed), lines_removed),
           auto_title = COALESCE(VALUES(auto_title), auto_title),
           final_title = COALESCE(VALUES(final_title), final_title),
           auto_description = COALESCE(VALUES(auto_description), auto_description),
           final_description = COALESCE(VALUES(final_description), final_description),
           description_edit_diff = COALESCE(VALUES(description_edit_diff), description_edit_diff)`,
        [
          data.repo_slug,
          data.workspace,
          data.pr_id,
          data.branch_name ?? null,
          data.jira_ticket_key ?? null,
          data.author ?? null,
          data.languages ? JSON.stringify(data.languages) : null,
          data.files_changed ? JSON.stringify(data.files_changed) : null,
          data.lines_added ?? 0,
          data.lines_removed ?? 0,
          data.auto_title ?? null,
          data.final_title ?? null,
          data.auto_description ?? null,
          data.final_description ?? null,
          data.description_edit_diff ?? null,
        ],
      );
    } catch (err) {
      throw new Error(
        `Failed to upsert PR ${data.repo_slug}#${data.pr_id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Get a single PR record by repo slug and PR ID.
   */
  async getPR(repoSlug: string, prId: number): Promise<PRRecordRow | null> {
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM pr_records WHERE repo_slug = ? AND pr_id = ?`,
        [repoSlug, prId],
      );
      return (rows[0] as PRRecordRow) ?? null;
    } catch (err) {
      throw new Error(
        `Failed to get PR ${repoSlug}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Update compliance status and details for a PR.
   */
  async updateComplianceStatus(
    repoSlug: string,
    prId: number,
    status: "pass" | "fail" | "warning",
    details: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.db.query(
        `UPDATE pr_records
         SET compliance_status = ?, compliance_details = ?
         WHERE repo_slug = ? AND pr_id = ?`,
        [status, JSON.stringify(details), repoSlug, prId],
      );
    } catch (err) {
      throw new Error(
        `Failed to update compliance for ${repoSlug}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Update merge-related data after a PR is fulfilled.
   */
  async updateMergeData(
    repoSlug: string,
    prId: number,
    data: MergeData,
  ): Promise<void> {
    try {
      await this.db.query(
        `UPDATE pr_records
         SET final_title = COALESCE(?, final_title),
             final_description = COALESCE(?, final_description),
             description_edit_diff = COALESCE(?, description_edit_diff),
             approvers = COALESCE(?, approvers),
             was_emergency_merge = COALESCE(?, was_emergency_merge),
             time_to_merge = COALESCE(?, time_to_merge),
             merged_at = NOW()
         WHERE repo_slug = ? AND pr_id = ?`,
        [
          data.final_title ?? null,
          data.final_description ?? null,
          data.description_edit_diff ?? null,
          data.approvers ? JSON.stringify(data.approvers) : null,
          data.was_emergency_merge ?? null,
          data.time_to_merge ?? null,
          repoSlug,
          prId,
        ],
      );
    } catch (err) {
      throw new Error(
        `Failed to update merge data for ${repoSlug}#${prId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Get recent PRs with optional filters for the dashboard.
   */
  async getRecentPRs(filters: PRFilters = {}): Promise<PRRecordRow[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.repo_slug) {
      conditions.push("repo_slug = ?");
      params.push(filters.repo_slug);
    }
    if (filters.author) {
      conditions.push("author = ?");
      params.push(filters.author);
    }
    if (filters.compliance_status) {
      conditions.push("compliance_status = ?");
      params.push(filters.compliance_status);
    }
    if (filters.since) {
      conditions.push("created_at >= ?");
      params.push(filters.since);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    try {
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM pr_records ${where}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return rows as PRRecordRow[];
    } catch (err) {
      throw new Error(
        `Failed to get recent PRs: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
