/**
 * Webhook payload shapes (subset of Bitbucket webhook data).
 * Used as job data passed through BullMQ queues.
 */

export interface WebhookPR {
  id: number;
  title: string;
  description: string;
  state: string;
  source: { branch: { name: string }; commit: { hash: string } };
  destination: { branch: { name: string } };
  author: { display_name: string; uuid: string; account_id: string };
  reviewers: Array<{ display_name: string; uuid: string; account_id: string }>;
  participants: Array<{ user: { display_name: string }; role: string; approved: boolean }>;
  created_on: string;
  updated_on: string;
  links: { html: { href: string } };
}

export interface WebhookRepo {
  full_name: string;
  slug: string;
  workspace?: { slug: string };
}

export interface WebhookCommitStatus {
  key: string;
  state: string;
  name: string;
  description: string;
  url: string;
  commit?: { hash: string };
}

export interface WebhookComment {
  id: number;
  user: { display_name: string; uuid: string; account_id: string };
  content: { raw: string };
}

export interface WebhookApproval {
  user: { display_name: string; uuid: string; account_id: string };
  date: string;
}

// =============================================================================
// PR Author Agent — Queue: "pr-author"
// =============================================================================

export type PRAuthorAction = "auto_populate" | "revalidate";

export interface PRAuthorJobData {
  action: PRAuthorAction;
  pr: WebhookPR;
  repo: WebhookRepo;
}

// =============================================================================
// CI Gate Agent — Queue: "ci-gate"
// =============================================================================

export type CIGateAction =
  | "check_status_created"
  | "check_status_updated"
  | "track_ai_comment";

export type CIGateJobData =
  | {
      action: "check_status_created" | "check_status_updated";
      status: WebhookCommitStatus;
      repo: WebhookRepo;
      pr?: WebhookPR;
    }
  | {
      action: "track_ai_comment";
      comment: WebhookComment;
      pr: WebhookPR;
      repo: WebhookRepo;
    };

// =============================================================================
// Audit Agent — Queue: "audit"
// =============================================================================

export type AuditAction =
  | "verify_merge"
  | "start_deploy_watch"
  | "check_stale_approvals"
  | "track_approval"
  | "track_unapproval";

export type AuditJobData =
  | {
      action: "verify_merge" | "start_deploy_watch" | "check_stale_approvals";
      pr: WebhookPR;
      repo: WebhookRepo;
    }
  | {
      action: "track_approval";
      approval: WebhookApproval;
      pr: WebhookPR;
      repo: WebhookRepo;
    }
  | {
      action: "track_unapproval";
      pr: WebhookPR;
      repo: WebhookRepo;
    };

// =============================================================================
// Learning Agent — Queue: "learning"
// =============================================================================

export type LearningAction = "ingest_pr" | "ingest_closed_pr";

export interface LearningJobData {
  action: LearningAction;
  pr: WebhookPR;
  repo: WebhookRepo;
}

// =============================================================================
// Union type for all job data (useful for the webhook router)
// =============================================================================

export type AnyJobData =
  | PRAuthorJobData
  | CIGateJobData
  | AuditJobData
  | LearningJobData;

// =============================================================================
// Queue names (single source of truth)
// =============================================================================

export const QUEUE_NAMES = {
  PR_AUTHOR: "pr-author",
  CI_GATE: "ci-gate",
  AUDIT: "audit",
  LEARNING: "learning",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
