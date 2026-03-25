# PR Compliance Agent — Complete Handoff Plan

## Part 0: What You Need BEFORE Opening Claude Code

### 0.1 — Install These on Your Machine

| Tool | Why | Install Command (Mac) | Install Command (Windows) |
|------|-----|-----------------------|---------------------------|
| Node.js 22 | Runtime for the project | `brew install node@22` | Download from nodejs.org |
| npm | Package manager (comes with Node) | _(included with Node)_ | _(included with Node)_ |
| Docker Desktop | Run MySQL, Redis, Elasticsearch locally | `brew install --cask docker` | Download from docker.com |
| Git | Version control | `brew install git` | Download from git-scm.com |
| Claude Code | AI coding agent in terminal | `npm install -g @anthropic-ai/claude-code` | `npm install -g @anthropic-ai/claude-code` |
| A code editor | View and edit files | VS Code recommended | VS Code recommended |

**Verify installations:**
```bash
node --version          # Should show v22.x.x
npm --version           # Should show 10.x.x
docker --version        # Should show Docker 27.x.x
git --version           # Should show git 2.x.x
claude --version        # Should show Claude Code version
```

### 0.2 — API Keys and Accounts You Need

Collect ALL of these before starting. Store them in a text file temporarily (you'll put them in config later).

| Service | What You Need | Where to Get It |
|---------|---------------|-----------------|
| **Anthropic** | API key | console.anthropic.com → API Keys |
| **Bitbucket** | App password (for the bot account) | Bitbucket → Personal Settings → App passwords → Create with repos:read+write, PRs:read+write |
| **Bitbucket** | Webhook secret | You generate this yourself: run `openssl rand -hex 32` in terminal |
| **Jira** | API token | id.atlassian.com → Security → API tokens → Create |
| **Jira** | Your Jira base URL | Something like `https://your-org.atlassian.net` |
| **Jira** | Bot account email | The email for the Jira service account |
| **Datadog** | API key + Application key | Datadog → Organization Settings → API Keys / Application Keys |
| **Devtron** | API token | Devtron dashboard → Global Configurations → API tokens |
| **Devtron** | Base URL | Your Devtron instance URL like `https://devtron.your-org.com` |
| **Slack** | Bot token | api.slack.com → Your Apps → Create app → OAuth → Bot token |

**Optional for Phase 1 (can add later):**
- Datadog keys (needed in Phase 2)
- Devtron token (needed in Phase 3)
- Slack token (needed in Phase 3)

**Mandatory for Phase 1:**
- Anthropic API key
- Bitbucket app password + webhook secret
- Jira API token + base URL

### 0.3 — Jira Custom Field IDs

You need to find these in your Jira instance because they're different for every org:

1. Open any Jira ticket in your browser
2. Add `.json` to the URL (e.g., `https://your-org.atlassian.net/rest/api/3/issue/PAY-892.json`)
3. Search the JSON for:
   - **Story Points** field — look for `customfield_XXXXX` where the value is a number like 3 or 5. Note down the field ID (e.g., `customfield_10016`)
   - **Sprint** field — usually `customfield_10020`
   - **Acceptance Criteria** — if you have a custom field for this, note its ID

### 0.4 — Files You'll Give to Claude Code

You need 3 files ready. Save them from this conversation:

| File | What It Contains | Source |
|------|------------------|--------|
| `CLAUDE.md` | Architecture, structure, implementation order, code style rules | The artifact I just generated above |
| `implementation-reference.ts` | The full TypeScript implementation from our conversation | The "PR Compliance Agent — Complete Implementation" artifact |
| `architecture.md` | The microservice architecture with config, schemas, prompts | The "PR Compliance Microservice — Full Architecture" artifact |

---

## Part 1: Project Initialization

### What you do manually (one time):

```bash
# Create project directory
mkdir pr-compliance-agent
cd pr-compliance-agent
git init

# Copy in the files you saved
# CLAUDE.md → project root
# implementation-reference.ts → project root (temporary, Claude Code will read this)
# architecture.md → project root (temporary, Claude Code will read this)
```

### Claude Code Session 1 — Scaffolding

```bash
claude
```

**Prompt 1 — Project setup:**
```
Read CLAUDE.md, implementation-reference.ts, and architecture.md. 

These contain the complete architecture and working implementation for a PR 
Compliance Agent microservice.

Do these things in order:

1. Create package.json with these exact dependencies:
   fastify, @fastify/cors, bullmq, ioredis, mysql2, 
   @elastic/elasticsearch, @anthropic-ai/sdk, node-cron, 
   js-yaml, zod, pino, minimatch
   
   Dev dependencies: typescript, tsx, @types/node, @types/js-yaml, 
   @types/node-cron

   Scripts: 
   "build": "tsc"
   "dev": "tsx watch src/server.ts"  
   "start": "node dist/server.js"
   "migrate": "tsx src/database/migrate.ts"

2. Create tsconfig.json for Node 22 with strict mode, ES2022 target, 
   NodeNext module resolution, outDir: dist, rootDir: src

3. Create the complete directory structure from CLAUDE.md with empty 
   .gitkeep files in empty directories

4. Create .gitignore for Node.js (node_modules, dist, .env, *.log)

5. Create docker-compose.yml with:
   - MySQL 8 on port 3306 (root password: localdev, database: pr_compliance)
   - Redis 7 on port 6379
   - Elasticsearch 8.12 on port 9200 (single-node, security disabled)
   - All with named volumes for persistence

6. Run npm install

Do NOT implement any TypeScript files yet. Just scaffolding.
```

**Verify:** After this prompt completes:
```bash
ls -la                  # Should see package.json, tsconfig.json, docker-compose.yml, CLAUDE.md
ls src/                 # Should see all subdirectories
npm list                # Should show all dependencies installed
docker-compose up -d    # Should start MySQL, Redis, ES (check with docker ps)
```

---

## Part 2: Types and Config (Foundation)

### Claude Code Session 2

**Prompt 2 — Types + Config:**
```
Now implement these files using implementation-reference.ts as the source. 
Adapt and improve the code, don't just copy — fix any issues you see.

1. src/types.ts — All TypeScript interfaces. Include: AppConfig, 
   SharedContext, and all integration client interfaces (BitbucketClient, 
   JiraClient, DatadogClient, DevtronClient, SlackClient), and all data 
   types (DiffResult, DiffFile, BitbucketPR, PRActivity, PRComment, 
   CommitStatus, CodeInsightReport, JiraTicket, MonitorStatus, MetricResult, 
   Deployment, DevtronApp, LanguagePlugin, LearningContext, ServiceMapping, 
   ComplianceReport, LintSuppression).

2. src/config/index.ts — Config loader that reads YAML, resolves ${ENV_VAR} 
   references from process.env, and exports loadConfig(), 
   loadLanguagePlugins(), loadServiceMap() functions.

3. src/config/defaults.ts — Default language plugins for: Java (spring-boot), 
   TypeScript (angular), JavaScript, Python, SQL (mysql), YAML (devtron/k8s), 
   CSS. Each with extensions, patterns_to_flag (with regex + severity), 
   review_focus, and test_expectations.

4. config/pr-agent.config.yml — The full config file with all sections. 
   Use ${ENV_VAR} syntax for all credentials. Include sensible defaults for 
   all policy rules per the CLAUDE.md spec.

5. config/languages.yml — Language plugin config that mirrors the defaults 
   (so users can customize).

6. config/service-map.yml — Example service mapping with 2-3 example entries.

Make sure the Zod schema in config/schema.ts validates the full config 
structure. Every field should have a sensible default except credentials.
```

**Verify:**
```bash
npx tsx -e "const { loadConfig } = require('./src/config'); console.log('Config loads:', !!loadConfig('./config/pr-agent.config.yml'))"
# Should print: Config loads: true (or show specific missing env vars, which is expected)
```

---

## Part 3: Integration Clients

### Claude Code Session 3

**Prompt 3 — Bitbucket + Jira clients:**
```
Implement the Bitbucket and Jira integration clients. Reference 
implementation-reference.ts for the approach but write clean, 
well-typed code.

1. src/integrations/bitbucket/client.ts — BitbucketClientImpl class 
   implementing the BitbucketClient interface. Must include:
   - Generic request() method with auth header and error handling
   - getDiff() with the full diff parser (parse unified diff format into 
     DiffFile array, detect generated files, count meaningful lines)
   - getPR(), updatePR(), addComment(), addReviewer()
   - getFileContent() for reading CODEOWNERS
   - getPRActivity(), getPRComments()
   - getCommitStatuses(), getCodeInsightReports()
   - declinePR(), listOpenPRs()
   
   The diff parser is critical — it needs to:
   - Split on "diff --git" boundaries
   - Extract file paths from "b/..." 
   - Count +/- lines (excluding +++ and --- headers)
   - Detect binary files
   - Mark generated files (*.lock, *.snap, generated/**, package-lock.json)

2. src/integrations/bitbucket/webhooks.ts — HMAC-SHA256 signature 
   verification function

3. src/integrations/bitbucket/codeowners.ts — Parse CODEOWNERS file format, 
   match changed files against patterns using minimatch, return list of 
   required reviewer usernames

4. src/integrations/jira/client.ts — JiraClientImpl class with:
   - getTicket() that fetches issue with renderedFields, extracts summary, 
     description (with ADF-to-markdown converter), story points (custom field), 
     acceptance criteria, linked issues, epic, sprint
   - addComment() using ADF document format
   - transition() that looks up transition ID by name then executes it

5. src/integrations/jira/smart-commits.ts — Helper function that builds 
   Jira Smart Commit strings: #comment, #time (estimate from story points: 
   1 SP ≈ 2h), #in-review

Every method must have try/catch with meaningful error messages. 
Every API call must log the endpoint being called.
```

**Verify:**
```bash
# You can't fully test without real credentials, but you can check compilation:
npx tsx -e "import './src/integrations/bitbucket/client'; console.log('Bitbucket client compiles')"
npx tsx -e "import './src/integrations/jira/client'; console.log('Jira client compiles')"
```

### Claude Code Session 4

**Prompt 4 — Remaining clients:**
```
Implement the remaining integration clients:

1. src/integrations/datadog/client.ts — DatadogClientImpl with:
   - getMonitorStatus() — GET /api/v1/monitor filtered by service tags
   - queryMetrics() — GET /api/v1/query with metric query, from/to timestamps
   - Auth via DD-API-KEY and DD-APPLICATION-KEY headers

2. src/integrations/devtron/client.ts — DevtronClientImpl with:
   - getApps() — GET /orchestrator/app/list
   - getDeployments() — Get CD pipeline workflow history for an app, 
     filtered by date
   - Auth via token header

3. src/integrations/slack/client.ts — SlackClientImpl with:
   - post() — POST to chat.postMessage with text
   - postBlocks() — POST to chat.postMessage with blocks array
   - Auth via Bearer token

4. src/integrations/claude/client.ts — A thin wrapper around the 
   @anthropic-ai/sdk that:
   - Takes model name and messages
   - Handles retries (3 attempts with exponential backoff) for rate limits
   - Returns parsed content text
   - Logs token usage for cost tracking

5. src/integrations/claude/prompts/pr-author.ts — The PR Author Agent 
   system prompt (copy from implementation-reference.ts, it's already complete)

6. src/integrations/claude/prompts/ci-orchestrator.ts — The CI Orchestrator 
   system prompt (copy from implementation-reference.ts)

7. src/integrations/claude/prompts/compliance-auditor.ts — The Compliance 
   Auditor system prompt (copy from implementation-reference.ts)

All clients should follow the same pattern: constructor takes config, 
private auth headers, async methods with try/catch.
```

---

## Part 4: Database + Elasticsearch

### Claude Code Session 5

**Prompt 5 — Database layer:**
```
Implement the database and Elasticsearch layer:

1. src/database/connection.ts — Export a function that creates a mysql2 
   promise pool from config. Include connection error handling.

2. src/database/migrate.ts — A standalone script (run via npm run migrate) 
   that:
   - Connects to MySQL
   - Reads all .sql files from src/database/migrations/ in alphabetical order
   - Creates a migrations tracking table if it doesn't exist
   - Runs any migrations not yet applied
   - Logs each migration applied

3. src/database/migrations/001_initial.sql — Create all 4 tables:
   - pr_records (with all columns from CLAUDE.md schema)
   - review_patterns
   - risk_patterns  
   - compliance_violations
   Include all indexes and foreign keys.

4. src/database/repositories/pr-records.repo.ts — Data access functions:
   - upsertPR(data) — INSERT ON DUPLICATE KEY UPDATE
   - getPR(repoSlug, prId)
   - updateComplianceStatus(repoSlug, prId, status, details)
   - updateMergeData(repoSlug, prId, data)
   - getRecentPRs(filters) — for dashboard

5. src/database/repositories/review-patterns.repo.ts:
   - upsertPattern(data) — increment frequency if exists
   - getActivePatterns(language, minFrequency)
   - getAuthorPatterns(author, languages)

6. src/database/repositories/risk-patterns.repo.ts:
   - createRiskPattern(data)
   - getRisksForFiles(filePaths, repoSlug)

7. src/database/repositories/violations.repo.ts:
   - createViolation(prRecordId, type, description, severity)
   - getViolationSummary(dateRange)

8. src/elasticsearch/connection.ts — Create and export ES client from config

9. src/elasticsearch/indices.ts — Function to ensure all 3 indices exist 
   with proper mappings (pr_search, decisions, risk_patterns)

10. src/elasticsearch/search.ts — Search helpers:
    - searchSimilarPRs(files, languages, repo, limit)
    - searchDecisions(filePaths)
    - searchRiskPatterns(files, repo)
    - indexPR(data), indexDecision(data)

Use parameterized queries everywhere in MySQL (never string concatenation). 
Handle "index already exists" gracefully in Elasticsearch.
```

**Verify:**
```bash
# Make sure Docker containers are running
docker-compose up -d

# Run the migration
npm run migrate
# Should show: "Applied migration: 001_initial.sql"

# Verify tables exist
docker exec -it $(docker ps -q --filter name=mysql) mysql -ulocaldev -plocaldev pr_compliance -e "SHOW TABLES;"
# Should list: pr_records, review_patterns, risk_patterns, compliance_violations, migrations
```

---

## Part 5: Shared Handlers + Queue Setup

### Claude Code Session 6

**Prompt 6 — Shared utilities + queue:**
```
Implement shared handler utilities and the job queue:

1. src/handlers/shared/language-detector.ts — detectLanguages(files) 
   Maps file extensions to language names. Return unique list.

2. src/handlers/shared/diff-analyzer.ts — findLintSuppressions(diffRaw)
   Scan the raw diff for NEW lines (starting with +) containing lint 
   suppression comments: eslint-disable, noqa, nolint, @SuppressWarnings, 
   stylelint-disable, tflint-ignore, noinspection.
   Return array of {file, line, rule, type, content}.

3. src/handlers/shared/service-mapper.ts — mapFilesToServices(changedFiles, 
   serviceMappings) using minimatch to match file paths to service definitions.

4. src/queue/jobs.ts — Define TypeScript types for all job payloads:
   PRAuthorJobData, CIGateJobData, AuditJobData, LearningJobData.
   Each with an "action" discriminator field.

5. src/queue/setup.ts — setupQueues(ctx, redisConfig) function that:
   - Creates IORedis connection
   - Creates 4 BullMQ Queue instances (pr-author, ci-gate, audit, learning)
   - Creates 4 Worker instances, each importing its handler function
   - Workers share the ctx (SharedContext) via closure
   - Config: concurrency 5 for pr-author and ci-gate, 3 for audit, 
     2 for learning
   - Returns queues object for use in webhook routing
   - Add error handlers on each worker (log failures, don't crash)

Make sure the queue setup returns both the queues (for adding jobs) and 
starts the workers (for processing jobs).
```

---

## Part 6: The Three Workers

### Claude Code Session 7

**Prompt 7 — PR Author Worker (the big one):**
```
Implement the PR Author worker. This is the most important file — it's 
what runs when a new PR is created.

src/queue/workers/pr-author.worker.ts — handlePRAuthorJob(job, ctx):

action: "auto_populate":
1. Extract Jira ticket key from branch name using regex:
   - Strict: /^(?:feat|fix|refactor|chore|docs|test|perf)\/([A-Z]+-\d+)/
   - Fallback loose: /([A-Z]+-\d+)/
   - If neither matches, post error comment on PR and return

2. Fetch in parallel using Promise.allSettled (NOT Promise.all):
   - ctx.jira.getTicket(ticketKey)
   - ctx.bitbucket.getDiff(repoFullName, prId)
   - ctx.bitbucket.getFileContent(repoFullName, destBranch, "CODEOWNERS")

3. Detect languages from diff files
4. Load matching language plugins from config
5. Get required reviewers from CODEOWNERS
6. If learning is enabled, try to fetch learning context (catch errors, 
   don't fail the job)

7. Choose Claude model:
   - If diff > threshold lines: use deep_analysis_model (Opus)
   - Otherwise: use default_model (Sonnet)

8. Truncate the raw diff to ~12000 chars for the prompt (prioritize 
   non-generated files)

9. Call Claude with PR_AUTHOR_SYSTEM_PROMPT and a JSON user message 
   containing all gathered context

10. Parse JSON response (strip markdown fences, try/catch the parse)

11. Write back to Bitbucket:
    - updatePR with generated title + description
    - addReviewer for each required reviewer
    - addComment with warnings (size, branch name, risk notes)
    - addComment with suggested squash commit message

12. Store in MySQL via pr-records repo (upsertPR)
13. job.log() at each major step for observability

action: "revalidate":
- Just re-fetch the diff and check if size exceeds limit
- Post a warning comment if it does
- Don't overwrite the description (human may have edited it)

This worker must handle every error gracefully — if Jira is down, still 
generate a description from the diff alone. If Claude's response can't be 
parsed, post a fallback comment telling the dev to write the description 
manually.
```

### Claude Code Session 8

**Prompt 8 — CI Gate Worker:**
```
Implement the CI Gate worker.

src/queue/workers/ci-gate.worker.ts — handleCIGateJob(job, ctx):

action: "check_status_updated" / "check_status_created":
1. Get the commit hash from the status event
2. Fetch all commit statuses for that commit
3. If any are still INPROGRESS, log and return (wait for all to finish)
4. Once all complete, find the PR for this commit (search open PRs, 
   match by commit hash prefix)
5. If no PR found, log and return
6. Fetch in parallel:
   - Code insight reports for the commit
   - PR comments (to find AI review bot comments)
   - PR diff (to scan for lint suppressions)
   - Service mappings (to check Datadog)
7. If affected services have Datadog tags, query monitor status
8. Find lint suppressions in the diff using findLintSuppressions()
9. Call Claude with CI_ORCHESTRATOR_SYSTEM_PROMPT and all collected data
10. Parse JSON response
11. Post the markdown compliance report as a PR comment
12. Update pr_records with compliance_status and compliance_details

action: "track_ai_comment":
- Minimal: just log that an AI comment was tracked
- In Phase 4, this will feed into dismissal rate learning

The compliance report should clearly show:
- Table of all checks with ✅/❌/⚠️
- AI review findings grouped by severity
- Lint suppression issues
- Service health status
- Final verdict: MERGE ELIGIBLE or BLOCKED with reasons
```

### Claude Code Session 9

**Prompt 9 — Audit Worker:**
```
Implement the Audit worker.

src/queue/workers/audit.worker.ts — handleAuditJob(job, ctx):

action: "verify_merge":
1. Fetch PR with full participant/approval data
2. Count approvals (participants where approved=true and role=REVIEWER)
3. Check for violations:
   - Insufficient approvals (< required_count from config)
   - Self-approval (author in approvers list)
   - Missing Jira ticket key in branch name
4. Store each violation in compliance_violations table
5. Update pr_records with approvers, was_emergency_merge flag
6. If violations found, post Slack alert with PR link and violation list

action: "start_deploy_watch":
1. Map changed files to Devtron apps via service mapper
2. If no Devtron apps mapped, log and return
3. Poll Devtron deployments every 30 seconds for up to 10 minutes
4. If deploy detected with "Succeeded" status:
   - Wait for the configured monitoring window (e.g., 30 minutes)
   - Query Datadog monitor status for affected service tags
   - If any monitors in Alert or Warn state, post Slack alert 
     suggesting rollback
5. If no deploy detected in 10 minutes, log and return

action: "check_stale_approvals":
- Log that approvals may be stale (Bitbucket handles dismissal 
  via branch protection)

action: "track_approval":
- Log the approval with timestamp for SLA tracking

Important: The deploy watch involves waiting (polling). Use setTimeout 
with await, not blocking loops. BullMQ can handle long-running jobs — 
just make sure to set an appropriate job timeout.
```

---

## Part 7: Routes + Server + Scheduler

### Claude Code Session 10

**Prompt 10 — Routes and server wiring:**
```
Implement the HTTP routes, scheduler, and main server entry point.

1. src/routes/health.ts — Two Fastify routes:
   - GET /health → { status: "ok", timestamp }
   - GET /ready → Ping MySQL, return { status: "ready", db: "connected" }
     or { status: "not_ready" } on failure

2. src/routes/webhooks.ts — POST /webhooks/bitbucket
   - Verify HMAC-SHA256 signature using webhook secret from config
   - Read x-event-key header to determine event type
   - Route to job queues using the mapping table from CLAUDE.md
   - Enqueue with: attempts: 3, backoff: exponential 5000ms,
     removeOnComplete: 7 days, removeOnFail: 30 days
   - Respond 200 immediately with { received: event, jobs_enqueued: N }
   - The route needs access to the BullMQ queues — pass via Fastify 
     decorator or closure

3. src/routes/api.ts — REST endpoints for CLI and dashboard:
   - POST /api/plan — Receive branch + diff, call Claude for split strategy
   - POST /api/prepare — Receive branch + diff, generate PR artifacts
   - POST /api/validate — Check branch name, commits, diff size against 
     config policy rules
   - GET /api/pr/:workspace/:repo/:prId/status — Query compliance status 
     from MySQL
   - GET /api/compliance/summary — Aggregated compliance stats with 
     date range + repo filters
   - GET /api/learning/patterns — List learned review patterns

4. src/scheduler/index.ts — setupScheduler(ctx) using node-cron:
   - Staleness check (configurable cron): find and auto-close inactive PRs
   - Daily SLA report: query MySQL for review times, post to Slack
   - Weekly compliance report: aggregate stats, post to Slack
   - Each cron job wrapped in try/catch, logs start/end

5. src/server.ts — Main entry point. In order:
   - Create pino logger
   - Load config from YAML
   - Initialize all integration clients (one instance each)
   - Create MySQL pool
   - Create ES client
   - Build SharedContext object
   - Create Fastify app with CORS
   - Decorate app with ctx and config
   - Register all route plugins (health, webhooks, api)
   - Setup BullMQ queues and workers
   - Setup scheduler
   - Ensure ES indices exist
   - Listen on configured port
   - Log startup banner with port, environment, workspace, learning status

Test: npm run dev should start without crashing (it will show errors about 
missing env vars for credentials — that's expected at this stage).
```

**Verify:**
```bash
# Set minimal env vars for startup test
export ANTHROPIC_API_KEY=test
export BITBUCKET_USERNAME=test  
export BITBUCKET_APP_PASSWORD=test
export BITBUCKET_WEBHOOK_SECRET=test
export JIRA_USER_EMAIL=test@test.com
export JIRA_API_TOKEN=test
export MYSQL_HOST=localhost
export MYSQL_USER=root
export MYSQL_PASSWORD=localdev
export REDIS_URL=redis://localhost:6379
export ES_NODE=http://localhost:9200

npm run dev
# Should see: "PR Compliance Agent running on port 3000"

# In another terminal:
curl http://localhost:3000/health
# Should return: {"status":"ok","timestamp":"..."}

curl http://localhost:3000/ready
# Should return: {"status":"ready","db":"connected"}
```

---

## Part 8: Learning Engine

### Claude Code Session 11

**Prompt 11 — Learning system:**
```
Implement the self-learning engine:

1. src/learning/retrieval.ts — getRelevantContext(ctx, params)
   - params: { files, author, languages, repo }
   - Query Elasticsearch for similar past PRs (by file paths + language, 
     last 90 days, limit 5)
   - Query MySQL review_patterns for this author + these languages 
     (frequency >= threshold)
   - Query ES decisions index for architectural decisions affecting 
     changed file paths
   - Query ES risk_patterns for matching files/repo
   - Each query wrapped in try/catch (return empty array on failure)
   - Return { similarPRs, authorPatterns, decisions, risks }

2. src/learning/ingestion.ts:
   - ingestPROutcome(ctx, pr, repo):
     a. Fetch final PR state from Bitbucket
     b. Get stored auto-generated description from MySQL
     c. Compute simple diff between auto-generated and final description
     d. Detect languages from diff
     e. Upsert MySQL pr_records with final data
     f. Index in Elasticsearch (pr_search index)
   
   - extractReviewPatterns(ctx, pr, repo):
     a. Fetch PR comments
     b. Filter to human reviewer comments (exclude bots, exclude author)
     c. If no reviewer comments, return
     d. Call Claude to analyze comments and extract patterns as JSON:
        [{type, description, suggested_check, language}]
     e. Upsert each pattern in review_patterns table (increment frequency 
        if exists)

3. src/learning/description-learner.ts:
   - computeDescriptionDiff(original, edited) — Simple line-level comparison
     showing what humans added/changed vs the auto-generated version

4. src/learning/risk-scorer.ts:
   - scoreRisk(ctx, files, repo) — Query risk_patterns for matching files,
     return a numeric score (0-10) based on severity and occurrence count
   - createRiskFromIncident(ctx, prId, incidentId, description)

5. src/learning/pattern-extractor.ts:
   - Wrapper around the Claude call that analyzes reviewer comments
   - System prompt tells Claude to output only actionable patterns, 
     not conversational comments like "LGTM"

6. src/queue/workers/learning.worker.ts — handleLearningJob(job, ctx):
   - action "ingest_pr": call ingestPROutcome + extractReviewPatterns
   - action "ingest_closed_pr": just mark closed_at in MySQL
   - Skip everything if learning is disabled in config
```

---

## Part 9: CLI Tool

### Claude Code Session 12

**Prompt 12 — CLI:**
```
Implement the CLI tool as a separate package in the cli/ directory:

1. cli/package.json:
   - name: "@your-org/pr-agent"
   - bin: { "pr-agent": "./bin/pr-agent.js" }
   - dependencies: js-yaml (for reading ~/.pr-agent.yml config)

2. cli/bin/pr-agent.ts — Entry point (#!/usr/bin/env node):
   - Read server URL from ~/.pr-agent.yml or PR_AGENT_SERVER env var, 
     default to http://localhost:3000
   - Parse command from process.argv[2]
   - Commands: plan, prepare, validate, status, help

3. cli/commands/plan.ts:
   - Get current branch via: git rev-parse --abbrev-ref HEAD
   - Get diff via: git diff main...HEAD (or detect default branch)
   - Extract ticket key from branch name
   - POST to /api/plan with { branch, diff, ticket_key }
   - Pretty-print the recommended PR split

4. cli/commands/prepare.ts:
   - Same git info gathering
   - POST to /api/prepare
   - Pretty-print: title, commit message, description
   - Offer to copy commit message to clipboard (if pbcopy/xclip available)

5. cli/commands/validate.ts:
   - Get branch, commits (git log main...HEAD --format='%h|||%s'), 
     diff stats (git diff main...HEAD --stat)
   - POST to /api/validate
   - Print pass/fail with colored output (green ✅, red ❌, yellow ⚠️)

6. cli/commands/status.ts:
   - Take PR ID from process.argv[3]
   - Detect workspace and repo from git remote URL
   - GET /api/pr/:workspace/:repo/:prId/status
   - Pretty-print compliance status

The CLI should handle connection errors gracefully: if the server is 
unreachable, print a clear message saying "Cannot connect to PR Compliance 
Agent at <url>. Is it running?"
```

---

## Part 10: Docker + Helm (Production Deployment)

### Claude Code Session 13

**Prompt 13 — Production packaging:**
```
Create the production deployment files:

1. Dockerfile (multi-stage):
   - Stage 1 (builder): node:22-alpine, copy package files, npm ci, 
     copy source, npm run build
   - Stage 2 (runtime): node:22-alpine, copy dist + node_modules + 
     config from builder
   - EXPOSE 3000, HEALTHCHECK using wget to /health
   - CMD ["node", "dist/server.js"]

2. .dockerignore — node_modules, dist, .git, *.md, .env

3. helm/pr-compliance-agent/Chart.yaml — Standard Helm chart metadata

4. helm/pr-compliance-agent/values.yaml:
   - replicaCount: 2
   - image repository and tag placeholders
   - resource limits: 500m CPU, 512Mi memory
   - resource requests: 200m CPU, 256Mi memory
   - service: ClusterIP on port 3000
   - ingress: enabled, with host placeholder
   - liveness/readiness probes pointing to /health and /ready
   - env section referencing Kubernetes secrets for all credentials
   - configMap section for pr-agent.config.yml

5. helm/pr-compliance-agent/templates/:
   - deployment.yaml
   - service.yaml
   - ingress.yaml
   - configmap.yaml (for pr-agent.config.yml)
   - secret.yaml (placeholder, actual secrets managed by Devtron)
   - hpa.yaml (optional horizontal pod autoscaler)

6. README.md — Quick start guide covering:
   - Prerequisites
   - Local development setup (docker-compose + npm run dev)
   - Configuration guide
   - Bitbucket webhook setup
   - CLI installation
   - Production deployment via Devtron
```

---

## Part 11: Testing + Final Integration

### Claude Code Session 14

**Prompt 14 — Integration test + wire everything:**
```
Now let's make sure everything works end-to-end:

1. Create a test script at scripts/test-webhook.ts that:
   - Simulates a Bitbucket pullrequest:created webhook payload
   - Signs it with the configured webhook secret
   - POSTs it to http://localhost:3000/webhooks/bitbucket
   - Prints the response
   
   The payload should look like a real Bitbucket webhook with:
   - pullrequest.id, pullrequest.title, pullrequest.description
   - pullrequest.source.branch.name: "feat/TEST-123-example-feature"
   - pullrequest.source.commit.hash
   - pullrequest.destination.branch.name: "main"
   - pullrequest.author.display_name, account_id
   - repository.full_name, slug, workspace.slug

2. Create scripts/test-api.ts that:
   - Tests POST /api/validate with a valid and invalid branch name
   - Tests POST /api/prepare with a sample diff
   - Tests GET /health and GET /ready
   - Prints results for each

3. Review all files and fix any import issues. Make sure:
   - All imports use the correct relative paths
   - All types are properly imported from types.ts
   - The queue setup correctly passes queues to the webhook route
   - The server.ts correctly wires everything in the right order
   - No circular dependencies exist

4. Run npm run build and fix any TypeScript compilation errors.
```

**Final verification:**
```bash
# Build
npm run build
# Should complete with 0 errors

# Start
npm run dev

# In another terminal, run tests
npx tsx scripts/test-webhook.ts
npx tsx scripts/test-api.ts
```

---

## Troubleshooting Guide (When Things Go Wrong in Claude Code)

### If Claude Code generates code that doesn't compile:
```
Run npm run build and show me all TypeScript errors. Fix them one by one.
```

### If Claude Code forgets the architecture:
```
Re-read CLAUDE.md and remind yourself of the project structure, 
types, and patterns before making changes.
```

### If an import is wrong:
```
Check the actual file at <path> and fix the import. Don't guess — 
read the file first.
```

### If a worker isn't processing jobs:
```
Add console.log at the start of the worker function. Check that 
the queue name in setup.ts matches the queue name used in webhooks.ts 
when enqueuing. Check Redis is running with: docker ps
```

### If MySQL queries fail:
```
Connect to MySQL and check the table structure:
docker exec -it $(docker ps -q --filter name=mysql) mysql -uroot -plocaldev pr_compliance -e "DESCRIBE pr_records;"
Compare with what the code expects.
```

### If Elasticsearch errors:
```
Check ES is running: curl http://localhost:9200
Check indices: curl http://localhost:9200/_cat/indices
The learning system should gracefully handle ES being down — 
it adds context but isn't required for core functionality.
```

### General rule for Claude Code:
```
When in doubt, always: 
1. Read the actual file before editing it
2. Run npm run build after changes
3. Check docker ps to verify services are running
4. Read error messages carefully — they usually say exactly what's wrong
```
