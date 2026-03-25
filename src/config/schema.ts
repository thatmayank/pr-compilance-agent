import { z } from "zod";

const serviceSchema = z.object({
  port: z.number().int().min(1).max(65535).default(3000),
  host: z.string().default("0.0.0.0"),
  log_level: z.enum(["debug", "info", "warn", "error"]).default("info"),
  environment: z.enum(["development", "staging", "production"]).default("development"),
});

const bitbucketSchema = z.object({
  workspace: z.string().min(1),
  base_url: z.string().url().default("https://api.bitbucket.org/2.0"),
  auth: z.object({
    username: z.string().min(1),
    password: z.string().min(1),
  }),
  webhook_secret: z.string().default(""),
});

const jiraSchema = z.object({
  base_url: z.string().url(),
  auth: z.object({
    email: z.string().min(1),
    api_token: z.string().min(1),
  }),
  custom_fields: z.object({
    story_points: z.string().default("customfield_10016"),
    sprint: z.string().default("customfield_10020"),
  }).default({}),
});

const datadogSchema = z.object({
  api_key: z.string().min(1),
  app_key: z.string().min(1),
  site: z.string().default("datadoghq.com"),
  monitor_window_minutes: z.number().int().positive().default(30),
  error_rate_multiplier: z.number().positive().default(2.0),
  latency_increase_pct: z.number().positive().default(50),
});

const devtronSchema = z.object({
  base_url: z.string().url(),
  api_token: z.string().min(1),
});

const claudeSchema = z.object({
  api_key: z.string().min(1),
  default_model: z.string().default("claude-sonnet-4-20250514"),
  deep_analysis_model: z.string().default("claude-opus-4-6"),
  deep_analysis_threshold: z.object({
    lines: z.number().int().positive().default(300),
    services: z.number().int().positive().default(5),
    risk_score: z.number().positive().default(7),
  }).default({}),
});

const slackSchema = z.object({
  bot_token: z.string().min(1),
  channels: z.object({
    compliance_reports: z.string().default("#engineering-compliance"),
    emergency_deploys: z.string().default("#emergency-deploys"),
    alerts: z.string().default("#pr-agent-alerts"),
  }).default({}),
});

const integrationsSchema = z.object({
  bitbucket: bitbucketSchema,
  jira: jiraSchema,
  datadog: datadogSchema,
  devtron: devtronSchema,
  claude: claudeSchema,
  slack: slackSchema,
});

const mysqlSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(3306),
  database: z.string().default("pr_compliance"),
  username: z.string().min(1),
  password: z.string().min(1),
  pool_size: z.number().int().positive().default(10),
});

const redisSchema = z.object({
  url: z.string().min(1),
  key_prefix: z.string().default("pr-agent:"),
});

const elasticsearchSchema = z.object({
  node: z.string().min(1),
  api_key: z.string().default(""),
  indices: z.object({
    pr_search: z.string().default("pr-compliance-prs"),
    decisions: z.string().default("pr-compliance-decisions"),
    risk_patterns: z.string().default("pr-compliance-risks"),
  }).default({}),
});

const databaseSchema = z.object({
  mysql: mysqlSchema,
  redis: redisSchema,
  elasticsearch: elasticsearchSchema,
});

const approvalsSchema = z.object({
  required_count: z.number().int().positive().default(2),
  must_be_codeowners: z.boolean().default(true),
  stale_on_push: z.boolean().default(true),
});

const prSizeSchema = z.object({
  max_lines: z.number().int().positive().default(400),
  exclude_patterns: z.array(z.string()).default([
    "*.lock",
    "*.snap",
    "**/generated/**",
    "**/migrations/*.sql",
    "package-lock.json",
    "yarn.lock",
  ]),
});

const namingSchema = z.object({
  branch_pattern: z.string().default(
    "^(feat|fix|refactor|chore|docs|test|perf)/([A-Z]+-\\d+)-.+",
  ),
  title_pattern: z.string().default(
    "^\\[[A-Z]+-\\d+\\]\\s+(feat|fix|refactor|chore|docs|test|perf):\\s+.+",
  ),
  title_max_length: z.number().int().positive().default(72),
  commit_require_ticket: z.boolean().default(true),
});

const stalenessSchema = z.object({
  inactive_close_days: z.number().int().positive().default(2),
  approved_unmerged_close_days: z.number().int().positive().default(2),
  warning_before_close_hours: z.number().int().positive().default(4),
});

const reviewSlaSchema = z.object({
  first_response_minutes: z.number().int().positive().default(60),
  business_hours: z.object({
    timezone: z.string().default("America/New_York"),
    start: z.string().default("09:00"),
    end: z.string().default("18:00"),
    days: z.array(z.string()).default([
      "Monday", "Tuesday", "Wednesday", "Thursday", "Friday",
    ]),
  }).default({}),
});

const policySchema = z.object({
  approvals: approvalsSchema.default({}),
  pr_size: prSizeSchema.default({}),
  naming: namingSchema.default({}),
  staleness: stalenessSchema.default({}),
  review_sla: reviewSlaSchema.default({}),
  merge_method: z.enum(["squash", "merge"]).default("squash"),
});

const aiReviewSchema = z.object({
  critical_blocks_merge: z.boolean().default(true),
  warning_requires_justification: z.boolean().default(true),
  submitter_cannot_resolve: z.boolean().default(true),
});

const lintSuppressionSchema = z.object({
  flag_all: z.boolean().default(true),
  security_rules_require_security_team: z.record(z.array(z.string())).default({
    eslint: ["no-eval", "no-implied-eval", "security/*"],
    ruff: ["S101", "S301", "S608"],
    checkstyle: [],
    spotbugs: ["SQL_INJECTION", "XSS_REQUEST_WRAPPER"],
  }),
});

const schedulerSchema = z.object({
  staleness_check: z.object({
    cron: z.string().default("0 */2 9-18 * * 1-5"),
  }).default({}),
  daily_sla_report: z.object({
    cron: z.string().default("0 0 9 * * 1-5"),
  }).default({}),
  weekly_compliance_report: z.object({
    cron: z.string().default("0 0 9 * * 1"),
  }).default({}),
});

const learningSchema = z.object({
  enabled: z.boolean().default(true),
  pattern_threshold: z.number().int().positive().default(3),
  similarity_window_days: z.number().int().positive().default(90),
  similar_pr_limit: z.number().int().positive().default(5),
  pattern_ttl_days: z.number().int().positive().default(180),
  track_description_edits: z.boolean().default(true),
  track_dismissal_rates: z.boolean().default(true),
});

export const appConfigSchema = z.object({
  service: serviceSchema.default({}),
  integrations: integrationsSchema,
  database: databaseSchema,
  policy: policySchema.default({}),
  ai_review: aiReviewSchema.default({}),
  lint_suppression: lintSuppressionSchema.default({}),
  scheduler: schedulerSchema.default({}),
  learning: learningSchema.default({}),
});

export type ValidatedAppConfig = z.infer<typeof appConfigSchema>;
