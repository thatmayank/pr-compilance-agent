# PR Compliance Agent

## What This Project Is

A unified Node.js/TypeScript microservice that automates PR compliance enforcement. It receives Bitbucket webhooks, uses Claude AI to generate PR descriptions and compliance reports, and learns from past reviews over time.

One service. One deployment. Three internal agent handlers. No human in the loop for routine compliance work.

## Tech Stack

- **Runtime:** Node.js 22 + TypeScript (strict mode)
- **Framework:** Fastify 4 (lightweight, schema validation, fast routing)
- **Job Queue:** BullMQ on Redis (async webhook processing with retries)
- **Database:** MySQL 8 (audit trail, learning data, compliance records)
- **Search:** Elasticsearch 8 (RAG retrieval for self-learning)
- **AI:** Claude API via `@anthropic-ai/sdk` (Sonnet for routine, Opus for complex PRs)
- **Deploy:** Devtron (Helm chart, runs alongside other services)

## External Integrations

All API clients are shared singleton instances, initialized once in `server.ts` and passed via `SharedContext` to all handlers.

| System     | Purpose                                      | Auth Method            |
|------------|----------------------------------------------|------------------------|
| Bitbucket  | Webhooks, PR CRUD, diffs, CODEOWNERS, statuses | App password (Basic)  |
| Jira       | Ticket fetching, comments, transitions        | API token (Basic)     |
| Datadog    | Monitor status, metric queries (post-deploy)  | API + App key headers |
| Devtron    | Deployment history, app listing               | API token header      |
| Claude     | AI analysis (PR authoring, compliance, audit)  | Anthropic SDK         |
| Slack      | Notifications, reports, alerts                 | Bot token (Bearer)    |

## Project Structure

```
pr-compliance-agent/
├── src/
│   ├── server.ts                          # Entry point — init clients, register routes, start
│   ├── types.ts                           # All TypeScript interfaces and types
│   ├── config/
│   │   ├── index.ts                       # Load + resolve env vars in YAML config
│   │   ├── schema.ts                      # Zod validation schema for config
│   │   └── defaults.ts                    # Default language plugins + fallback config
│   ├── integrations/                      # Shared API clients (one instance each)
│   │   ├── bitbucket/
│   │   │   ├── client.ts                  # Full Bitbucket REST API wrapper
│   │   │   ├── webhooks.ts                # Webhook signature verification (HMAC-SHA256)
│   │   │   ├── codeowners.ts              # CODEOWNERS parser + file matcher
│   │   │   └── types.ts
│   │   ├── jira/
│   │   │   ├── client.ts                  # Jira REST API v3 wrapper + ADF→markdown
│   │   │   ├── smart-commits.ts           # Smart Commit message builder
│   │   │   └── types.ts
│   │   ├── datadog/
│   │   │   ├── client.ts                  # Monitor status + metric query
│   │   │   └── types.ts
│   │   ├── devtron/
│   │   │   ├── client.ts                  # Deploy history + app listing
│   │   │   └── types.ts
│   │   ├── claude/
│   │   │   ├── client.ts                  # Claude API wrapper with retry + model selection
│   │   │   └── prompts/
│   │   │       ├── pr-author.ts           # Agent 1 system prompt
│   │   │       ├── ci-orchestrator.ts     # Agent 2 system prompt
│   │   │       └── compliance-auditor.ts  # Agent 3 system prompt
│   │   └── slack/
│   │       └── client.ts
│   ├── handlers/                          # Three agent handlers (NOT separate services)
│   │   ├── pr-author.handler.ts           # Agent 1: auto-populate PR on creation
│   │   ├── ci-orchestrator.handler.ts     # Agent 2: unified compliance report
│   │   ├── compliance-auditor.handler.ts  # Agent 3: audit, staleness, reports
│   │   └── shared/
│   │       ├── diff-analyzer.ts           # Diff parser + lint suppression scanner
│   │       ├── language-detector.ts       # File extension → language mapping
│   │       └── service-mapper.ts          # File path → Datadog/Devtron service mapping
│   ├── learning/                          # Self-learning engine (shared by all agents)
│   │   ├── ingestion.ts                   # Store PR outcomes, extract review patterns
│   │   ├── retrieval.ts                   # RAG: query ES + MySQL for prompt context
│   │   ├── pattern-extractor.ts           # Claude-powered reviewer comment analysis
│   │   ├── description-learner.ts         # Track human edits to auto-generated content
│   │   └── risk-scorer.ts                # Score changes based on incident history
│   ├── queue/
│   │   ├── setup.ts                       # BullMQ queue + worker initialization
│   │   ├── jobs.ts                        # Job type definitions
│   │   └── workers/
│   │       ├── pr-author.worker.ts        # Processes PR authoring jobs
│   │       ├── ci-gate.worker.ts          # Processes compliance gate jobs
│   │       ├── audit.worker.ts            # Processes audit jobs
│   │       └── learning.worker.ts         # Processes learning ingestion (async, low priority)
│   ├── scheduler/
│   │   └── index.ts                       # node-cron: staleness, daily SLA, weekly report
│   ├── routes/
│   │   ├── webhooks.ts                    # POST /webhooks/bitbucket (single entry point)
│   │   ├── api.ts                         # REST API for CLI + dashboard
│   │   └── health.ts                      # GET /health, GET /ready
│   ├── database/
│   │   ├── connection.ts                  # MySQL pool (mysql2/promise)
│   │   ├── migrate.ts                     # Migration runner
│   │   ├── migrations/
│   │   │   └── 001_initial.sql            # pr_records, review_patterns, risk_patterns, compliance_violations
│   │   └── repositories/
│   │       ├── pr-records.repo.ts
│   │       ├── review-patterns.repo.ts
│   │       ├── risk-patterns.repo.ts
│   │       └── violations.repo.ts
│   └── elasticsearch/
│       ├── connection.ts
│       ├── indices.ts                     # Index creation + mappings
│       └── search.ts                      # Search helpers for RAG
├── cli/
│   ├── bin/
│   │   └── pr-agent.ts                   # CLI entry: pr-agent plan|prepare|validate|status
│   ├── commands/
│   │   ├── plan.ts                        # Suggest PR split strategy
│   │   ├── prepare.ts                     # Generate PR artifacts locally
│   │   ├── validate.ts                    # Check branch/commit naming + size
│   │   └── status.ts                      # Query compliance status of a PR
│   └── package.json
├── config/
│   ├── pr-agent.config.yml                # SINGLE config file — all settings + key references
│   ├── languages.yml                      # Language plugin definitions
│   └── service-map.yml                    # File path → service mapping
├── Dockerfile                             # Multi-stage: builder → slim runtime
├── docker-compose.yml                     # Local dev: app + MySQL + Redis + ES
├── helm/
│   └── pr-compliance-agent/
│       ├── Chart.yaml
│       ├── values.yaml
│       └── templates/
├── package.json
├── tsconfig.json
└── README.md
```

## Architecture — How Events Flow

```
Bitbucket Webhook (all PR events)
        │
        ▼
POST /webhooks/bitbucket (Fastify route)
        │
        ├── Verify HMAC-SHA256 signature
        ├── Classify event type
        ├── Enqueue job(s) to BullMQ (respond 200 immediately)
        │
        ▼
BullMQ Redis Queues (4 queues, all in-process workers)
        │
        ├── pr-author queue    ← pullrequest:created, pullrequest:updated
        ├── ci-gate queue      ← repo:commit_status_*, pullrequest:comment_created
        ├── audit queue        ← pullrequest:fulfilled, pullrequest:approved
        └── learning queue     ← pullrequest:fulfilled, pullrequest:rejected

Each worker:
  1. Fetches context from integrations (Jira, Bitbucket, Datadog, etc.)
  2. Optionally queries learning engine (ES + MySQL) for RAG context
  3. Calls Claude API with agent-specific system prompt
  4. Parses JSON response
  5. Writes results back (Bitbucket PR update, comment, Slack, DB)
```

## Webhook Event → Queue Routing

| Bitbucket Event              | Queue(s)          | Action                           |
|------------------------------|-------------------|----------------------------------|
| `pullrequest:created`        | pr-author         | auto_populate                    |
| `pullrequest:updated`        | pr-author, audit  | revalidate, check_stale_approvals|
| `repo:commit_status_created` | ci-gate           | check_status_created             |
| `repo:commit_status_updated` | ci-gate           | check_status_updated             |
| `pullrequest:comment_created`| ci-gate           | track_ai_comment                 |
| `pullrequest:approved`       | audit             | track_approval                   |
| `pullrequest:unapproved`     | audit             | track_unapproval                 |
| `pullrequest:fulfilled`      | audit, learning   | verify_merge, deploy_watch, ingest_pr |
| `pullrequest:rejected`       | learning          | ingest_closed_pr                 |

## Database Schema (MySQL)

4 tables:
- **pr_records** — One row per PR. Stores auto-generated + final title/description, diff metadata, compliance status, merge audit data. Unique on (repo_slug, pr_id).
- **review_patterns** — Learned patterns from reviewer feedback. Tracks frequency, language, last_seen. Patterns with frequency >= 3 get injected into future prompts.
- **risk_patterns** — Change patterns linked to incidents/reverts. Stored with severity and occurrence count. Matched against future PR diffs.
- **compliance_violations** — Log of every policy violation. FK to pr_records. Tracks resolution.

## Elasticsearch Indices

3 indices:
- **pr-compliance-prs** — Full-text searchable PR data for RAG retrieval. Fields: repo, author, languages, files, title, description, review comments.
- **pr-compliance-decisions** — Architectural decisions extracted from PR discussions. Matched by affected file paths.
- **pr-compliance-risks** — Risk patterns with affected files, severity, incident links.

## Self-Learning System

The system gets smarter over time through 3 feedback loops:

1. **Description quality** — Compare auto-generated description vs what human actually merged. Store the diff. Periodically analyze with Claude to extract patterns. Inject into future prompts for similar PRs.

2. **Review pattern extraction** — After each merge, analyze reviewer comments with Claude. Extract recurring feedback (e.g., "missing @Transactional"). Store in review_patterns table. When frequency >= threshold, proactively check in future PRs.

3. **Incident correlation** — When post-deploy Datadog anomalies or reverts occur, link to the original PR. Store as risk_pattern. Future PRs touching similar files get warnings.

RAG retrieval at prompt time: query ES for similar past PRs, query MySQL for author-specific patterns and architectural decisions, inject as context alongside the system prompt.

## Language Plugin System

Language rules live in `config/languages.yml`. The system detects languages from file extensions in the diff and loads matching plugins. Each plugin defines:
- File extensions it matches
- Framework context (spring-boot, angular, etc.)
- Patterns to flag (with regex + severity)
- Review focus areas (injected into Claude prompt)
- Test expectations

Built-in plugins: Java, TypeScript, JavaScript, Python, SQL, YAML/K8s, CSS.
Adding a new language = adding a YAML block. No code changes.

## Config

Single file: `config/pr-agent.config.yml`. Contains:
- Service settings (port, log level, environment)
- All integration credentials (referenced as `${ENV_VAR}`)
- Policy rules (approval count, PR size limit, naming patterns, staleness thresholds, review SLA)
- AI review policy (critical blocks merge, warning requires justification)
- Lint suppression policy (security rules requiring Security team sign-off)
- Scheduler cron expressions
- Learning system settings (thresholds, windows, feature flags)

Credentials are injected as env vars via Devtron secrets. The config loader resolves `${VAR_NAME}` references at startup.

## Key Design Decisions

1. **Single process, not microservices.** All 3 agents run in one Node.js process sharing one connection pool for each dependency. This service is I/O-bound (API calls + waiting), not CPU-bound. No need for separate deployments.

2. **Async job queue, not synchronous webhook handling.** Webhooks respond 200 immediately after enqueueing. All work happens in BullMQ workers with automatic retries (3 attempts, exponential backoff) and dead-letter queues.

3. **Claude for judgment, config for rules.** Claude handles the fuzzy stuff (writing descriptions, categorizing review comments, assessing risk). Hard rules (approval count, naming patterns, size limits) live in config and are checked deterministically.

4. **Learning is additive, not destructive.** The learning system only ADDS context to prompts via RAG. It never modifies the base system prompts or config. If learning data is bad, you can clear the tables/indices and the system falls back to static rules.

5. **Language-agnostic by design.** The service never runs linters or compilers. Your CI does that. This service only consumes results and applies language-aware AI analysis via plugin config.

## Commands

```bash
# Development
npm install
docker-compose up -d          # MySQL + Redis + Elasticsearch
npm run migrate               # Create database tables
npm run dev                   # Start with hot reload (tsx watch)

# Production
npm run build                 # TypeScript → JavaScript
npm start                     # Run compiled output

# CLI (separate package)
cd cli && npm install && npm link
pr-agent plan                 # Suggest PR split strategy
pr-agent prepare              # Generate PR title + description + commit message
pr-agent validate             # Check branch name, commits, diff size
pr-agent status <pr-id>       # Query compliance status
```

## Implementation Order

Build in this order. Each phase is independently useful.

### Phase 1 — Foundation + PR Author Agent (Week 1-3)
1. Project scaffolding: package.json, tsconfig, Dockerfile, docker-compose
2. Config loader with env var resolution
3. SharedContext type + all integration client stubs
4. Bitbucket client (full: getDiff, getPR, updatePR, addComment, addReviewer, getFileContent)
5. Jira client (getTicket, addComment, transition)
6. CODEOWNERS parser + file matcher
7. Language detector + default plugins
8. Diff parser (file extraction, line counting, generated file detection)
9. MySQL connection pool + migration runner + 001_initial.sql
10. BullMQ setup (queues + workers skeleton)
11. Webhook route with signature verification + event routing
12. PR Author worker (full implementation)
13. Claude system prompt for PR Author
14. Health routes
15. server.ts entry point wiring everything together
16. REST API routes for CLI (/api/plan, /api/prepare, /api/validate)
17. CLI tool (thin client calling REST API)

### Phase 2 — CI Gate Agent (Week 4-6)
1. Bitbucket: getCommitStatuses, getCodeInsightReports
2. Lint suppression scanner (regex across all suppression types)
3. Service mapper (file path → Datadog/Devtron mapping)
4. Datadog client (getMonitorStatus)
5. CI Gate worker (full implementation)
6. Claude system prompt for CI Orchestrator

### Phase 3 — Audit Agent + Scheduling (Week 7-9)
1. Devtron client (getDeployments, getApps)
2. Slack client (post, postBlocks)
3. Bitbucket: listOpenPRs, declinePR, getPRActivity
4. Audit worker (verify_merge, start_deploy_watch, check_stale_approvals)
5. Scheduler (staleness check, daily SLA, weekly report)
6. Claude system prompt for Compliance Auditor
7. Datadog: queryMetrics (for post-deploy anomaly detection)

### Phase 4 — Self-Learning (Week 10-14)
1. Elasticsearch connection + index creation
2. Learning ingestion (ingestPROutcome, extractReviewPatterns)
3. RAG retrieval (getRelevantContext)
4. Learning worker
5. Description quality tracking (diff auto vs final)
6. Risk pattern storage + scoring
7. Wire learning context into all 3 agent prompts
8. Dashboard API endpoints (/api/compliance/summary, /api/learning/patterns, /api/reviews/sla)

## Code Style

- Use `async/await` everywhere, never raw `.then()` chains
- Every async function must have try/catch or be wrapped by the caller
- Use `Promise.allSettled` (not `Promise.all`) when fetching multiple external APIs — one failure shouldn't block the others
- Concise variable names in tight scopes (e.g., `res`, `data`, `pr`, `ctx`)
- Descriptive names for exported functions and interfaces
- No classes for pure data — use TypeScript interfaces
- Classes for API clients (they hold connection state)
- All Claude responses: always strip markdown fences before JSON.parse, always try/catch the parse
- BullMQ workers: always call `job.log()` for observability
- Config values referenced through `ctx.config`, never direct env var access in handlers
