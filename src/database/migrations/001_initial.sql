-- =============================================================================
-- PR Compliance Agent — Initial Schema
-- =============================================================================

-- One row per PR. Stores auto-generated + final title/description,
-- diff metadata, compliance status, and merge audit data.
CREATE TABLE IF NOT EXISTS pr_records (
  id                    BIGINT PRIMARY KEY AUTO_INCREMENT,
  repo_slug             VARCHAR(255) NOT NULL,
  workspace             VARCHAR(255) NOT NULL DEFAULT '',
  pr_id                 INT NOT NULL,
  branch_name           VARCHAR(500),
  jira_ticket_key       VARCHAR(50),
  author                VARCHAR(255),

  -- Diff metadata
  languages             JSON,
  files_changed         JSON,
  lines_added           INT DEFAULT 0,
  lines_removed         INT DEFAULT 0,

  -- Auto-generated vs final (for learning)
  auto_title            TEXT,
  final_title           TEXT,
  auto_description      LONGTEXT,
  final_description     LONGTEXT,
  description_edit_diff LONGTEXT,

  -- Compliance
  compliance_status     ENUM('pass', 'fail', 'warning') DEFAULT 'warning',
  compliance_details    JSON,

  -- Review metrics
  review_rounds         INT DEFAULT 0,
  time_to_first_review  INT COMMENT 'Minutes from PR creation to first review comment',
  time_to_merge         INT COMMENT 'Minutes from PR creation to merge',
  approvers             JSON,

  -- Merge audit
  was_emergency_merge   BOOLEAN DEFAULT FALSE,
  was_reverted          BOOLEAN DEFAULT FALSE,
  revert_pr_id          INT,
  incident_id           VARCHAR(100),

  -- Timestamps
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  merged_at             DATETIME,
  closed_at             DATETIME,

  UNIQUE KEY uk_repo_pr (repo_slug, pr_id),
  INDEX idx_repo_date (repo_slug, created_at),
  INDEX idx_author (author),
  INDEX idx_ticket (jira_ticket_key),
  INDEX idx_compliance (compliance_status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- Learned patterns from reviewer feedback. Patterns with frequency >= threshold
-- get injected into future prompts.
CREATE TABLE IF NOT EXISTS review_patterns (
  id                    BIGINT PRIMARY KEY AUTO_INCREMENT,
  pattern_type          ENUM('design', 'correctness', 'style', 'security', 'testing', 'performance', 'other') NOT NULL,
  language              VARCHAR(50),
  framework             VARCHAR(50),
  repo_slug             VARCHAR(255),
  author                VARCHAR(255),
  description           TEXT NOT NULL,
  example_comment       TEXT,
  suggested_check       TEXT,
  frequency             INT DEFAULT 1,
  last_seen             DATETIME,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_active             BOOLEAN DEFAULT TRUE,

  INDEX idx_lang_freq (language, frequency DESC),
  INDEX idx_author_active (author, is_active),
  INDEX idx_repo_type (repo_slug, pattern_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- Change patterns linked to incidents/reverts. Matched against future PR diffs
-- to surface warnings.
CREATE TABLE IF NOT EXISTS risk_patterns (
  id                    BIGINT PRIMARY KEY AUTO_INCREMENT,
  repo_slug             VARCHAR(255),
  affected_paths        JSON,
  change_type           VARCHAR(100),
  risk_description      TEXT,
  incident_ids          JSON,
  severity              ENUM('low', 'medium', 'high', 'critical') DEFAULT 'medium',
  occurrence_count      INT DEFAULT 1,
  last_incident         DATETIME,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  INDEX idx_repo_severity (repo_slug, severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- Log of every policy violation. FK to pr_records for traceability.
CREATE TABLE IF NOT EXISTS compliance_violations (
  id                    BIGINT PRIMARY KEY AUTO_INCREMENT,
  pr_record_id          BIGINT,
  violation_type        VARCHAR(100) NOT NULL,
  description           TEXT,
  severity              ENUM('info', 'warning', 'error', 'critical') DEFAULT 'warning',
  was_resolved          BOOLEAN DEFAULT FALSE,
  resolved_by           VARCHAR(255),
  resolved_at           DATETIME,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  INDEX idx_type_date (violation_type, created_at),
  INDEX idx_pr_record (pr_record_id),
  INDEX idx_severity (severity, was_resolved),
  FOREIGN KEY (pr_record_id) REFERENCES pr_records(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
