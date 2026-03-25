import type { Pool } from "mysql2/promise";
import type { Client as ESClient } from "@elastic/elasticsearch";
import type Anthropic from "@anthropic-ai/sdk";
import type { Logger } from "pino";

// =============================================================================
// Config Types
// =============================================================================

export interface AppConfig {
  service: {
    port: number;
    host: string;
    log_level: "debug" | "info" | "warn" | "error";
    environment: "development" | "staging" | "production";
  };
  integrations: {
    bitbucket: {
      workspace: string;
      base_url: string;
      auth: { username: string; password: string };
      webhook_secret: string;
    };
    jira: {
      base_url: string;
      auth: { email: string; api_token: string };
      custom_fields: { story_points: string; sprint: string };
    };
    datadog: {
      api_key: string;
      app_key: string;
      site: string;
      monitor_window_minutes: number;
      error_rate_multiplier: number;
      latency_increase_pct: number;
    };
    devtron: {
      base_url: string;
      api_token: string;
    };
    claude: {
      api_key: string;
      default_model: string;
      deep_analysis_model: string;
      deep_analysis_threshold: {
        lines: number;
        services: number;
        risk_score: number;
      };
    };
    slack: {
      bot_token: string;
      channels: {
        compliance_reports: string;
        emergency_deploys: string;
        alerts: string;
      };
    };
  };
  database: {
    mysql: {
      host: string;
      port: number;
      database: string;
      username: string;
      password: string;
      pool_size: number;
    };
    redis: {
      url: string;
      key_prefix: string;
    };
    elasticsearch: {
      node: string;
      api_key: string;
      indices: {
        pr_search: string;
        decisions: string;
        risk_patterns: string;
      };
    };
  };
  policy: {
    approvals: {
      required_count: number;
      must_be_codeowners: boolean;
      stale_on_push: boolean;
    };
    pr_size: {
      max_lines: number;
      exclude_patterns: string[];
    };
    naming: {
      branch_pattern: string;
      title_pattern: string;
      title_max_length: number;
      commit_require_ticket: boolean;
    };
    staleness: {
      inactive_close_days: number;
      approved_unmerged_close_days: number;
      warning_before_close_hours: number;
    };
    review_sla: {
      first_response_minutes: number;
      business_hours: {
        timezone: string;
        start: string;
        end: string;
        days: string[];
      };
    };
    merge_method: "squash" | "merge";
  };
  ai_review: {
    critical_blocks_merge: boolean;
    warning_requires_justification: boolean;
    submitter_cannot_resolve: boolean;
  };
  lint_suppression: {
    flag_all: boolean;
    security_rules_require_security_team: Record<string, string[]>;
  };
  scheduler: {
    staleness_check: { cron: string };
    daily_sla_report: { cron: string };
    weekly_compliance_report: { cron: string };
  };
  learning: {
    enabled: boolean;
    pattern_threshold: number;
    similarity_window_days: number;
    similar_pr_limit: number;
    pattern_ttl_days: number;
    track_description_edits: boolean;
    track_dismissal_rates: boolean;
  };
}

// =============================================================================
// Shared Context — passed to all handlers and workers
// =============================================================================

export interface SharedContext {
  config: AppConfig;
  bitbucket: BitbucketClient;
  jira: JiraClient;
  datadog: DatadogClient;
  devtron: DevtronClient;
  claude: Anthropic;
  slack: SlackClient;
  db: Pool;
  es: ESClient;
  logger: Logger;
}

// =============================================================================
// Integration Client Interfaces
// =============================================================================

export interface BitbucketClient {
  getDiff(repoFullName: string, prId: number): Promise<DiffResult>;
  getPR(repoFullName: string, prId: number): Promise<BitbucketPR>;
  updatePR(
    repoFullName: string,
    prId: number,
    data: { title?: string; description?: string },
  ): Promise<void>;
  addComment(repoFullName: string, prId: number, body: string): Promise<void>;
  addReviewer(
    repoFullName: string,
    prId: number,
    username: string,
  ): Promise<void>;
  getFileContent(
    repoFullName: string,
    branch: string,
    path: string,
  ): Promise<string>;
  getPRActivity(
    repoFullName: string,
    prId: number,
  ): Promise<PRActivity[]>;
  getPRComments(
    repoFullName: string,
    prId: number,
  ): Promise<PRComment[]>;
  getCommitStatuses(
    repoFullName: string,
    commitHash: string,
  ): Promise<CommitStatus[]>;
  getCodeInsightReports(
    repoFullName: string,
    commitHash: string,
  ): Promise<CodeInsightReport[]>;
  declinePR(repoFullName: string, prId: number): Promise<void>;
  listOpenPRs(
    workspace: string,
    repoSlug?: string,
  ): Promise<BitbucketPR[]>;
  request(method: string, path: string, body?: unknown): Promise<unknown>;
}

export interface JiraClient {
  getTicket(key: string): Promise<JiraTicket>;
  addComment(key: string, body: string): Promise<void>;
  transition(key: string, transitionName: string): Promise<void>;
}

export interface DatadogClient {
  getMonitorStatus(serviceTags: string[]): Promise<MonitorStatus[]>;
  queryMetrics(
    query: string,
    from: number,
    to: number,
  ): Promise<MetricResult>;
}

export interface DevtronClient {
  getDeployments(appName: string, since: Date): Promise<Deployment[]>;
  getApps(): Promise<DevtronApp[]>;
}

export interface SlackClient {
  post(channel: string, message: string): Promise<void>;
  postBlocks(channel: string, blocks: unknown[]): Promise<void>;
}

// =============================================================================
// Bitbucket Data Types
// =============================================================================

export interface DiffResult {
  files: DiffFile[];
  totalLines: number;
  linesAdded: number;
  linesRemoved: number;
  fileSummary: string;
  raw: string;
}

export interface DiffFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  linesAdded: number;
  linesRemoved: number;
  language?: string;
  isBinary: boolean;
  isGenerated: boolean;
}

export interface BitbucketPR {
  id: number;
  title: string;
  description: string;
  state: string;
  source: { branch: { name: string }; commit: { hash: string } };
  destination: { branch: { name: string } };
  author: { display_name: string; uuid: string; account_id: string };
  reviewers: Array<{
    display_name: string;
    uuid: string;
    account_id: string;
  }>;
  participants: Array<{
    user: { display_name: string };
    role: string;
    approved: boolean;
  }>;
  created_on: string;
  updated_on: string;
  links: { html: { href: string } };
}

export interface PRActivity {
  type: "update" | "approval" | "comment";
  timestamp: string;
  user: { display_name: string; uuid: string };
  content?: string;
}

export interface PRComment {
  id: number;
  user: { display_name: string; uuid: string; account_id: string };
  content: { raw: string };
  created_on: string;
  resolved?: boolean;
  resolved_by?: { display_name: string; account_id: string };
}

export interface CommitStatus {
  key: string;
  state: "SUCCESSFUL" | "FAILED" | "INPROGRESS" | "STOPPED";
  name: string;
  description: string;
  url: string;
}

export interface CodeInsightReport {
  title: string;
  result: "PASSED" | "FAILED";
  data: Array<{ title: string; value: unknown }>;
  annotations?: Array<{
    path: string;
    line: number;
    message: string;
    severity: string;
  }>;
}

// =============================================================================
// Jira Data Types
// =============================================================================

export interface JiraTicket {
  key: string;
  summary: string;
  description: string;
  status: string;
  assignee: string;
  storyPoints: number | null;
  acceptanceCriteria: string;
  linkedIssues: string[];
  epic: string | null;
  sprint: string | null;
}

// =============================================================================
// Datadog Data Types
// =============================================================================

export interface MonitorStatus {
  id: number;
  name: string;
  overall_state: "OK" | "Alert" | "Warn" | "No Data";
  tags: string[];
}

export interface MetricResult {
  series: Array<{
    pointlist: Array<[number, number]>;
  }>;
}

// =============================================================================
// Devtron Data Types
// =============================================================================

export interface Deployment {
  id: number;
  appName: string;
  status: string;
  commitHash: string;
  deployedAt: string;
  environment: string;
}

export interface DevtronApp {
  id: number;
  appName: string;
}

// =============================================================================
// Language & Learning Types
// =============================================================================

export interface LanguagePlugin {
  extensions: string[];
  framework: string;
  linters: string[];
  patterns_to_flag: Array<{
    name: string;
    description?: string;
    regex?: string;
    context?: string;
    severity: "critical" | "warning" | "suggestion";
    suggestion?: string;
    exclude_paths?: string[];
  }>;
  review_focus: string;
  test_expectations: string;
}

export interface LearningContext {
  similarPRs: unknown[];
  authorPatterns: unknown[];
  decisions: unknown[];
  risks: unknown[];
}

// =============================================================================
// Service Mapping
// =============================================================================

export interface ServiceMapping {
  path: string;
  service: string;
  datadog_tag?: string;
  devtron_app?: string;
}

// =============================================================================
// Compliance Types
// =============================================================================

export type CheckStatus = "pass" | "fail" | "warning";

export interface ComplianceCheck {
  name: string;
  status: CheckStatus;
  details: string;
}

export interface ComplianceReport {
  checks: ComplianceCheck[];
  merge_eligible: boolean;
  blockers: string[];
  warnings: string[];
  markdown: string;
}

export interface LintSuppression {
  file: string;
  line: number;
  rule: string;
  type: string;
  content: string;
}
