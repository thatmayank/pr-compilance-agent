/**
 * Simulate a Bitbucket pullrequest:created webhook.
 *
 * Usage:
 *   npx tsx scripts/test-webhook.ts [webhook-secret]
 *
 * If no secret is provided, the signature header is omitted
 * (works when webhook_secret is empty in config).
 */

import crypto from "node:crypto";

const SERVER = process.env.PR_AGENT_SERVER ?? "http://localhost:3000";
const SECRET = process.argv[2] ?? "";

const payload = {
  pullrequest: {
    id: 1,
    title: "WIP: Example feature",
    description: "",
    state: "OPEN",
    source: {
      branch: { name: "feat/TEST-123-example-feature" },
      commit: { hash: "abc123def456abc123def456abc123def456abcd" },
    },
    destination: {
      branch: { name: "main" },
    },
    author: {
      display_name: "Test Developer",
      uuid: "{test-uuid-1234}",
      account_id: "test-account-123",
    },
    reviewers: [],
    participants: [],
    created_on: new Date().toISOString(),
    updated_on: new Date().toISOString(),
    links: {
      html: { href: "https://bitbucket.org/test-workspace/test-repo/pull-requests/1" },
    },
  },
  repository: {
    full_name: "test-workspace/test-repo",
    slug: "test-repo",
    workspace: { slug: "test-workspace" },
  },
};

async function main(): Promise<void> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Event-Key": "pullrequest:created",
  };

  // Sign the payload if a secret is provided
  if (SECRET) {
    const signature =
      "sha256=" +
      crypto.createHmac("sha256", SECRET).update(body).digest("hex");
    headers["X-Hub-Signature"] = signature;
    console.log("Signing with secret:", SECRET.slice(0, 4) + "...");
  } else {
    console.log("No webhook secret — sending unsigned request");
  }

  console.log(`\nPOST ${SERVER}/webhooks/bitbucket`);
  console.log(`Event: pullrequest:created`);
  console.log(`PR: #${payload.pullrequest.id} — ${payload.pullrequest.source.branch.name}`);
  console.log();

  try {
    const res = await fetch(`${SERVER}/webhooks/bitbucket`, {
      method: "POST",
      headers,
      body,
    });

    const data = await res.json();
    console.log(`Response (${res.status}):`, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(
      `\nCannot connect to ${SERVER}. Is the server running?\n`,
      err instanceof Error ? err.message : err,
    );
    process.exit(1);
  }
}

main();
