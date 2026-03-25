# PR Compliance Agent

An AI-powered microservice that automates pull request compliance enforcement for Bitbucket. It auto-generates PR descriptions from Jira tickets and diffs, runs unified compliance checks across CI results, audits merged PRs, and learns from reviewer feedback over time.

One service. Three AI agents. Zero manual compliance work.

---

## Table of Contents

- [Features](#features)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Environment Variables](#environment-variables)
- [API Reference](#api-reference)
- [CLI Tool](#cli-tool)
- [Webhook Setup](#webhook-setup)
- [Language Plugins](#language-plugins)
- [Self-Learning System](#self-learning-system)
- [Database Schema](#database-schema)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [License](#license)


---

## Features

### Agent 1: PR Author

Triggered on `pullrequest:created`. Automatically:

- Extracts Jira ticket key from branch name
- Fetches ticket details (summary, description, acceptance criteria, story points)
- Parses the diff (file changes, languages, generated file detection)
- Resolves required reviewers from CODEOWNERS
- Calls Claude to generate a complete PR description, title, and squash-merge commit message
- Updates the PR on Bitbucket and assigns reviewers
- Posts warnings for oversized PRs, invalid branch names, or risk patterns

### Agent 2: CI Gate

Triggered when all CI checks complete. Automatically:

- Collects build statuses, code insight reports, and lint results
- Scans the diff for new lint suppressions (eslint-disable, noqa, @SuppressWarnings, etc.)
- Checks Datadog monitors for affected services
- Calls Claude to produce a unified compliance report
- Posts a markdown table to the PR with pass/fail/warning per check
- Blocks merge if critical findings exist

### Agent 3: Compliance Auditor

Triggered on merge, approval, and PR updates. Automatically:

- Audits merged PRs for compliance violations (insufficient approvals, self-approval, missing ticket keys)
- Monitors post-deploy health via Devtron + Datadog
- Alerts Slack if monitors fire after a deploy
- Tracks review SLA metrics
- Runs scheduled jobs: stale PR cleanup, daily SLA report, weekly compliance report

### Self-Learning Engine

Gets smarter over time through three feedback loops:

- **Description quality** — Compares auto-generated vs human-edited descriptions, learns what to add
- **Review patterns** — Extracts recurring reviewer feedback via Claude, injects into future prompts when frequency exceeds threshold
- **Incident correlation** — Links post-deploy incidents to PRs, warns on similar future changes

---

## How It Works

```
Developer creates PR on Bitbucket
        │
        ▼
Bitbucket fires webhook ──────────► PR Compliance Agent
                                           │
                            ┌──────────────┼──────────────┐
                            ▼              ▼              ▼
                       PR Author      CI Gate        Auditor
                            │              │              │
                    ┌───────┴───────┐      │              │
                    ▼               ▼      ▼              ▼
                  Jira          Bitbucket  Datadog      Devtron
                  Claude        Claude     Claude       Slack
                    │               │      │              │
                    ▼               ▼      ▼              ▼
              Auto-populate    Compliance  Merge audit   Deploy
              PR description   report     + violations   watch
```

All webhook processing is **asynchronous** — the webhook responds `200` immediately after enqueueing jobs to Redis via BullMQ. Workers process jobs with automatic retries and exponential backoff.

---

## Architecture

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Runtime | Node.js 22 + TypeScript | Strict mode, NodeNext modules |
| HTTP | Fastify 4 | Webhook receiver + REST API |
| Job Queue | BullMQ + Redis 7 | Async job processing, retries, DLQ |
| Database | MySQL 8 | Audit trail, compliance records, learning data |
| Search | Elasticsearch 8 | RAG retrieval for self-learning |
| AI | Claude API (Sonnet + Opus) | PR authoring, compliance analysis, pattern extraction |
| Notifications | Slack | Alerts, reports, violations |

### Why One Service?

This is I/O-bound work (API calls and waiting), not CPU-bound. All three agents share connection pools and run in a single Node.js process. No inter-service communication overhead, no distributed transaction problems, simpler deployment.

---

## Quick Start

### Prerequisites

- Node.js 22+
- Docker and Docker Compose
- API credentials for: Bitbucket, Jira, Anthropic (Claude), Slack

### 1. Clone and install

```bash
git clone https://github.com/your-org/pr-compliance-agent.git
cd pr-compliance-agent
npm install
```

### 2. Start infrastructure

```bash
docker-compose up -d
```

This starts:
- **MySQL 8** on port 3306 (root password: `localdev`, database: `pr_compliance`)
- **Redis 7** on port 6379
- **Elasticsearch 8.12** on port 9200 (single-node, security disabled)

### 3. Configure credentials

Create a `.env` file in the project root:

```bash
# Bitbucket
BITBUCKET_WORKSPACE=your-workspace
BITBUCKET_USERNAME=your-username
BITBUCKET_APP_PASSWORD=your-app-password
BITBUCKET_WEBHOOK_SECRET=your-webhook-secret

# Jira
JIRA_BASE_URL=https://your-org.atlassian.net
JIRA_USER_EMAIL=your-email@company.com
JIRA_API_TOKEN=your-jira-api-token

# Claude (Anthropic)
ANTHROPIC_API_KEY=sk-ant-...

# Slack
SLACK_BOT_TOKEN=xoxb-...

# Datadog
DATADOG_API_KEY=your-dd-api-key
DATADOG_APP_KEY=your-dd-app-key

# Devtron
DEVTRON_BASE_URL=https://devtron.your-org.com
DEVTRON_API_TOKEN=your-devtron-token

# Database (local dev defaults)
MYSQL_HOST=localhost
MYSQL_USER=root
MYSQL_PASSWORD=localdev
REDIS_URL=redis://localhost:6379
ES_NODE=http://localhost:9200
ES_API_KEY=
```

### 4. Run database migrations

```bash
npm run migrate
```

### 5. Start the server

```bash
# Development (hot reload)
npm run dev

# Production
npm run build
npm start
```

The server starts on `http://localhost:3000`.

### 6. Verify it's running

```bash
# Health check
curl http://localhost:3000/health

# Readiness check (verifies MySQL)
curl http://localhost:3000/ready
```

### 7. Run test scripts

```bash
# Test API endpoints
npx tsx scripts/test-api.ts

# Simulate a Bitbucket webhook
npx tsx scripts/test-webhook.ts
```

---

## Configuration

All configuration lives in a single YAML file: [`config/pr-agent.config.yml`](config/pr-agent.config.yml)

Credentials use `${ENV_VAR}` syntax and are resolved at startup from environment variables. The config is validated by a [Zod schema](src/config/schema.ts) — missing required fields produce clear error messages.

### Policy Rules

```yaml
policy:
  approvals:
    required_count: 2              # minimum reviewer approvals
    must_be_codeowners: true       # approvers must be in CODEOWNERS
    stale_on_push: true            # dismiss approvals on new commits

  pr_size:
    max_lines: 400                 # warn if diff exceeds this
    exclude_patterns:              # don't count these in line total
      - "*.lock"
      - "**/generated/**"
      - "package-lock.json"

  naming:
    branch_pattern: "^(feat|fix|refactor|chore|docs|test|perf)/([A-Z]+-\\d+)-.+"
    title_pattern: "^\\[[A-Z]+-\\d+\\]\\s+(feat|fix|...):\\s+.+"
    title_max_length: 72
    commit_require_ticket: true

  staleness:
    inactive_close_days: 2         # auto-close after N business days
    warning_before_close_hours: 4  # warn before auto-close

  review_sla:
    first_response_minutes: 60     # SLA for first review (business hours)
```

### AI Review Policy

```yaml
ai_review:
  critical_blocks_merge: true              # critical AI findings block merge
  warning_requires_justification: true     # warnings need reviewer justification
  submitter_cannot_resolve: true           # only reviewers can resolve AI comments
```

### Lint Suppression Policy

```yaml
lint_suppression:
  flag_all: true                           # flag any new suppression
  security_rules_require_security_team:    # these need Security team sign-off
    eslint: ["no-eval", "no-implied-eval", "security/*"]
    ruff: ["S101", "S301", "S608"]
    spotbugs: ["SQL_INJECTION", "XSS_REQUEST_WRAPPER"]
```

### Claude Model Selection

The system automatically uses a more capable model for complex PRs:

| Signal | Threshold | Model |
|--------|-----------|-------|
| Diff size | > 300 lines | Claude Opus |
| Services touched | > 5 | Claude Opus |
| Risk score | > 7 | Claude Opus |
| Everything else | — | Claude Sonnet |

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `BITBUCKET_WORKSPACE` | Yes | Bitbucket workspace slug |
| `BITBUCKET_USERNAME` | Yes | Bitbucket app password username |
| `BITBUCKET_APP_PASSWORD` | Yes | Bitbucket app password |
| `BITBUCKET_WEBHOOK_SECRET` | No | HMAC-SHA256 webhook secret (empty = skip verification) |
| `JIRA_BASE_URL` | Yes | Jira instance URL (e.g., `https://org.atlassian.net`) |
| `JIRA_USER_EMAIL` | Yes | Jira user email for API auth |
| `JIRA_API_TOKEN` | Yes | Jira API token |
| `ANTHROPIC_API_KEY` | Yes | Claude API key |
| `SLACK_BOT_TOKEN` | Yes | Slack bot OAuth token |
| `DATADOG_API_KEY` | Yes | Datadog API key |
| `DATADOG_APP_KEY` | Yes | Datadog application key |
| `DEVTRON_BASE_URL` | Yes | Devtron server URL |
| `DEVTRON_API_TOKEN` | Yes | Devtron API token |
| `MYSQL_HOST` | Yes | MySQL host |
| `MYSQL_USER` | Yes | MySQL username |
| `MYSQL_PASSWORD` | Yes | MySQL password |
| `REDIS_URL` | Yes | Redis connection URL |
| `ES_NODE` | Yes | Elasticsearch node URL |
| `ES_API_KEY` | No | Elasticsearch API key (empty for local dev) |
| `CONFIG_PATH` | No | Path to config YAML (default: `./config/pr-agent.config.yml`) |
| `LOG_LEVEL` | No | Log level override (default: from config) |

---

## API Reference

### Health & Readiness

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness probe. Returns `{ status: "ok", timestamp }` |
| `GET` | `/ready` | Readiness probe. Pings MySQL. Returns `{ status: "ready", db: "connected" }` |

### Webhooks

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/webhooks/bitbucket` | Bitbucket webhook receiver. Verifies HMAC signature, enqueues jobs, responds `200` immediately |

**Headers:**
- `X-Event-Key`: Bitbucket event type (e.g., `pullrequest:created`)
- `X-Hub-Signature`: `sha256=<hex>` HMAC signature (optional if no secret configured)

### CLI & Dashboard API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/plan` | Suggest how to split a large PR |
| `POST` | `/api/prepare` | Generate PR title, description, commit message |
| `POST` | `/api/validate` | Check branch name, commits, diff size against policy |
| `GET` | `/api/pr/:workspace/:repo/:prId/status` | Query compliance status of a PR |
| `GET` | `/api/compliance/summary?from=&to=&repo_slug=` | Aggregated compliance stats |
| `GET` | `/api/learning/patterns?language=&min_frequency=` | List learned review patterns |

### Example: Validate a branch

```bash
curl -X POST http://localhost:3000/api/validate \
  -H "Content-Type: application/json" \
  -d '{
    "branch": "feat/PAY-892-webhook-retry",
    "commits": [{"hash": "abc1234", "message": "PAY-892 feat: add webhook retry"}],
    "diff_stats": {"lines_added": 150, "lines_removed": 20}
  }'
```

Response:
```json
{
  "valid": true,
  "errors": [],
  "warnings": []
}
```

---

## CLI Tool

A separate package in `cli/` that calls the REST API.

### Install

```bash
cd cli
npm install
npm link
```

### Commands

```bash
# Suggest how to split a large PR
pr-agent plan

# Generate PR title, description, commit message
# (copies commit message to clipboard if pbcopy/xclip available)
pr-agent prepare

# Validate branch name, commit messages, diff size
pr-agent validate

# Check compliance status of a PR
pr-agent status 42
```

### Configuration

The CLI reads the server URL from (in priority order):

1. `PR_AGENT_SERVER` environment variable
2. `~/.pr-agent.yml` file (`server: "http://..."`)
3. Default: `http://localhost:3000`

---

## Webhook Setup

### Bitbucket Configuration

1. Go to **Repository Settings** > **Webhooks**
2. Add a new webhook:
   - **URL**: `https://your-server/webhooks/bitbucket`
   - **Secret**: Same value as `BITBUCKET_WEBHOOK_SECRET`
   - **Events**: Select these triggers:
     - Pull Request: Created, Updated, Approved, Unapproved, Fulfilled, Rejected
     - Pull Request Comment: Created
     - Repository: Commit Status Created, Commit Status Updated

### Event Routing

| Bitbucket Event | Queue | Action |
|-----------------|-------|--------|
| `pullrequest:created` | pr-author | Auto-populate PR |
| `pullrequest:updated` | pr-author, audit | Revalidate, check stale approvals |
| `repo:commit_status_created` | ci-gate | Check CI status |
| `repo:commit_status_updated` | ci-gate | Check CI status |
| `pullrequest:comment_created` | ci-gate | Track AI comment |
| `pullrequest:approved` | audit | Track approval |
| `pullrequest:unapproved` | audit | Track unapproval |
| `pullrequest:fulfilled` | audit, learning | Merge audit, deploy watch, ingest PR |
| `pullrequest:rejected` | learning | Ingest closed PR |

---

## Language Plugins

The system detects programming languages from file extensions in the PR diff and loads matching rules from `config/languages.yml`.

### Built-in Languages

| Language | Framework | Patterns Flagged |
|----------|-----------|-----------------|
| Java | Spring Boot | SQL concatenation, field injection, empty catch, System.out, Thread.sleep |
| TypeScript | Angular | `any` type, console.log, direct DOM manipulation, non-null assertions |
| JavaScript | General | `var` usage, `eval` usage |
| Python | General | Bare except, assert in production, hardcoded credentials |
| SQL | MySQL | DROP TABLE/COLUMN, ALTER TABLE, TRUNCATE TABLE |
| YAML | K8s/Devtron | Hardcoded secrets, `:latest` tag, missing resource limits |
| CSS | General | `!important`, magic numbers |

### Adding a New Language

Add a block to `config/languages.yml`. No code changes required:

```yaml
  go:
    extensions: [".go"]
    framework: "general"
    linters: ["golangci-lint"]
    patterns_to_flag:
      - name: "Unhandled error"
        regex: '\w+, _ := '
        severity: "warning"
        suggestion: "Handle the error explicitly"
    review_focus: "Error handling, goroutine leaks, race conditions"
    test_expectations: "Table-driven tests, benchmarks for hot paths"
```

---

## Self-Learning System

### How It Works

```
Merged PR
    │
    ├─► Compare auto-generated vs final description
    │   └─► Store edit diff ──► Improve future descriptions
    │
    ├─► Analyze reviewer comments with Claude
    │   └─► Extract patterns ──► Store in review_patterns (MySQL)
    │       └─► When frequency >= 3 ──► Inject into future prompts
    │
    └─► If post-deploy incident detected
        └─► Link to PR ──► Store in risk_patterns (MySQL + ES)
            └─► Warn on similar future changes
```

### RAG Retrieval at Prompt Time

When generating a PR description or compliance report, the system queries:

1. **Elasticsearch** — Similar past PRs (by file paths, language, within 90-day window)
2. **MySQL** — Review patterns for this author + these languages (frequency >= threshold)
3. **Elasticsearch** — Architectural decisions for affected file paths
4. **Elasticsearch** — Risk patterns for changed files

All results are injected as context into Claude's system prompt.

### Managing Learning Data

Learning is additive — it never modifies base prompts or config. If learning data becomes noisy:

```sql
-- Clear all learned patterns (system falls back to static rules)
TRUNCATE TABLE review_patterns;
TRUNCATE TABLE risk_patterns;

-- Or selectively prune low-quality patterns
DELETE FROM review_patterns WHERE frequency < 2;
```

---

## Database Schema

### Tables

| Table | Purpose | Key Columns |
|-------|---------|------------|
| `pr_records` | One row per PR | repo_slug, pr_id (unique), auto/final title+description, compliance_status, merge audit data |
| `review_patterns` | Learned reviewer feedback | pattern_type, language, description, frequency, is_active |
| `risk_patterns` | Incident-linked change patterns | affected_paths (JSON), severity, occurrence_count |
| `compliance_violations` | Policy violation log | violation_type, severity, was_resolved, FK to pr_records |

### Running Migrations

```bash
npm run migrate
```

The migration runner:
- Creates a `_migrations` tracking table
- Reads `.sql` files from `src/database/migrations/` in alphabetical order
- Wraps each migration in a transaction
- Skips already-applied migrations
- Logs each migration applied

---

## Deployment

### Docker

```dockerfile
# Build
docker build -t pr-compliance-agent .

# Run
docker run -p 3000:3000 --env-file .env pr-compliance-agent
```

### Helm (Devtron)

Helm chart is in `helm/pr-compliance-agent/`. Configure via `values.yaml`:

```yaml
replicaCount: 1    # single instance (stateless, BullMQ handles concurrency)

env:
  ANTHROPIC_API_KEY:
    valueFrom:
      secretKeyRef:
        name: pr-agent-secrets
        key: anthropic-api-key
  # ... other secrets
```

### Health Checks

Configure your orchestrator with:
- **Liveness**: `GET /health` (always returns 200 if the process is alive)
- **Readiness**: `GET /ready` (returns 200 only when MySQL is connected)

---

## Project Structure

```
pr-compliance-agent/
├── src/
│   ├── server.ts              # Entry point
│   ├── types.ts               # All TypeScript interfaces
│   ├── config/                # YAML config loader + Zod schema
│   ├── integrations/          # API clients (Bitbucket, Jira, Datadog, Devtron, Claude, Slack)
│   ├── handlers/shared/       # Diff analyzer, language detector, service mapper
│   ├── learning/              # Self-learning engine (ingestion, retrieval, pattern extraction)
│   ├── queue/                 # BullMQ setup + 4 worker implementations
│   ├── scheduler/             # Cron jobs (staleness, SLA, weekly report)
│   ├── routes/                # HTTP routes (webhooks, API, health)
│   ├── database/              # MySQL connection, migrations, repositories
│   └── elasticsearch/         # ES client, index management, search helpers
├── cli/                       # CLI tool (separate package)
├── config/                    # YAML configuration files
├── scripts/                   # Test scripts
├── docs/                      # Developer documentation
├── docker-compose.yml         # Local dev infrastructure
└── helm/                      # Kubernetes deployment chart
```

---

## Contributing

### Development Setup

```bash
npm install
docker-compose up -d
npm run migrate
npm run dev
```

### Code Style

- TypeScript strict mode with NodeNext modules
- `async/await` everywhere — never raw `.then()` chains
- `Promise.allSettled` when fetching multiple external APIs
- Every Claude response: strip markdown fences before `JSON.parse`, always `try/catch` the parse
- BullMQ workers: call `job.log()` at every major step
- Config values via `ctx.config` — never direct `process.env` in handlers

### Adding a New Agent

1. Define the job data type in `src/queue/jobs.ts`
2. Create the worker in `src/queue/workers/`
3. Add the system prompt in `src/integrations/claude/prompts/`
4. Wire the worker in `src/queue/setup.ts`
5. Add webhook event routing in `src/routes/webhooks.ts`

### Testing

```bash
npm run build                         # Compile TypeScript
npx tsx scripts/test-api.ts           # Test API endpoints
npx tsx scripts/test-webhook.ts       # Simulate Bitbucket webhook
```

---

## License

This project is licensed under the **Business Source License 1.1 (BSL 1.1)**. See the full [LICENSE](LICENSE) file for details.

You may copy, modify, and use this software for **non-production purposes** freely. Production use is permitted under the conditions described in the Additional Use Grant. Commercial licensing is available from the Licensor.

The license converts to **Apache 2.0** on the Change Date (four years from each version's release).

© 2025 Mayank Singh
