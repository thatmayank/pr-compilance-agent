import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { Queue } from "bullmq";
import type { SharedContext } from "../types.js";
import { verifyBitbucketSignature } from "../integrations/bitbucket/webhooks.js";
import type { QueueSet } from "../queue/setup.js";

// =============================================================================
// Job options for webhook-enqueued jobs
// =============================================================================

const WEBHOOK_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: { age: 7 * 24 * 3600 },   // 7 days
  removeOnFail: { age: 30 * 24 * 3600 },       // 30 days
};

// =============================================================================
// Event → queue routing table (from CLAUDE.md)
// =============================================================================

interface JobDef {
  queue: "prAuthor" | "ciGate" | "audit" | "learning";
  name: string;
  buildData: (payload: Record<string, unknown>) => Record<string, unknown>;
}

function buildRouting(): Record<string, JobDef[]> {
  const prAndRepo = (payload: Record<string, unknown>) => ({
    pr: payload.pullrequest,
    repo: payload.repository,
  });

  return {
    "pullrequest:created": [
      {
        queue: "prAuthor",
        name: "auto_populate",
        buildData: (p) => ({ action: "auto_populate", ...prAndRepo(p) }),
      },
    ],

    "pullrequest:updated": [
      {
        queue: "prAuthor",
        name: "revalidate",
        buildData: (p) => ({ action: "revalidate", ...prAndRepo(p) }),
      },
      {
        queue: "audit",
        name: "check_stale_approvals",
        buildData: (p) => ({ action: "check_stale_approvals", ...prAndRepo(p) }),
      },
    ],

    "repo:commit_status_created": [
      {
        queue: "ciGate",
        name: "check_status_created",
        buildData: (p) => ({
          action: "check_status_created",
          status: p.commit_status,
          repo: p.repository,
        }),
      },
    ],

    "repo:commit_status_updated": [
      {
        queue: "ciGate",
        name: "check_status_updated",
        buildData: (p) => ({
          action: "check_status_updated",
          status: p.commit_status,
          repo: p.repository,
        }),
      },
    ],

    "pullrequest:comment_created": [
      {
        queue: "ciGate",
        name: "track_ai_comment",
        buildData: (p) => ({
          action: "track_ai_comment",
          comment: p.comment,
          ...prAndRepo(p),
        }),
      },
    ],

    "pullrequest:approved": [
      {
        queue: "audit",
        name: "track_approval",
        buildData: (p) => ({
          action: "track_approval",
          approval: p.approval,
          ...prAndRepo(p),
        }),
      },
    ],

    "pullrequest:unapproved": [
      {
        queue: "audit",
        name: "track_unapproval",
        buildData: (p) => ({ action: "track_unapproval", ...prAndRepo(p) }),
      },
    ],

    "pullrequest:fulfilled": [
      {
        queue: "audit",
        name: "verify_merge",
        buildData: (p) => ({ action: "verify_merge", ...prAndRepo(p) }),
      },
      {
        queue: "audit",
        name: "start_deploy_watch",
        buildData: (p) => ({ action: "start_deploy_watch", ...prAndRepo(p) }),
      },
      {
        queue: "learning",
        name: "ingest_pr",
        buildData: (p) => ({ action: "ingest_pr", ...prAndRepo(p) }),
      },
    ],

    "pullrequest:rejected": [
      {
        queue: "learning",
        name: "ingest_closed_pr",
        buildData: (p) => ({ action: "ingest_closed_pr", ...prAndRepo(p) }),
      },
    ],
  };
}

// =============================================================================
// Route registration
// =============================================================================

export function webhookRoutes(queues: QueueSet) {
  const routing = buildRouting();

  return async function register(app: FastifyInstance): Promise<void> {
    const ctx = (app as unknown as { ctx: SharedContext }).ctx;

    // Fastify needs the raw body for HMAC verification.
    // Add a content type parser that stores the raw buffer.
    app.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        try {
          done(null, JSON.parse(body.toString()));
        } catch (err) {
          done(err as Error, undefined);
        }
      },
    );

    app.post(
      "/webhooks/bitbucket",
      {
        config: { rawBody: true },
      },
      async (req: FastifyRequest, reply: FastifyReply) => {
        // 1. Verify signature
        const rawBody =
          (req as unknown as { rawBody?: Buffer }).rawBody ??
          JSON.stringify(req.body);
        const signature = req.headers["x-hub-signature"] as
          | string
          | undefined;

        if (
          !verifyBitbucketSignature(
            rawBody,
            signature,
            ctx.config.integrations.bitbucket.webhook_secret,
          )
        ) {
          return reply.code(401).send({ error: "Invalid webhook signature" });
        }

        // 2. Read event type
        const event = req.headers["x-event-key"] as string | undefined;
        if (!event) {
          return reply.code(400).send({ error: "Missing x-event-key header" });
        }

        const payload = req.body as Record<string, unknown>;
        const jobDefs = routing[event];

        if (!jobDefs || jobDefs.length === 0) {
          ctx.logger.debug({ event }, "Unhandled webhook event");
          return reply.code(200).send({ received: event, jobs_enqueued: 0 });
        }

        // 3. Enqueue all jobs
        let enqueued = 0;
        const queueMap: Record<string, Queue> = {
          prAuthor: queues.prAuthor,
          ciGate: queues.ciGate,
          audit: queues.audit,
          learning: queues.learning,
        };

        for (const def of jobDefs) {
          try {
            const queue = queueMap[def.queue];
            const data = def.buildData(payload);
            await queue.add(def.name, data, WEBHOOK_JOB_OPTIONS);
            enqueued++;
          } catch (err) {
            ctx.logger.error(
              { err, event, queue: def.queue, name: def.name },
              "Failed to enqueue job",
            );
          }
        }

        // 4. Respond immediately
        return reply.code(200).send({
          received: event,
          jobs_enqueued: enqueued,
        });
      },
    );
  };
}
