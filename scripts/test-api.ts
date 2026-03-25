/**
 * Test the API endpoints of the PR Compliance Agent.
 *
 * Usage:
 *   npx tsx scripts/test-api.ts
 *
 * Requires the server to be running on localhost:3000 (or PR_AGENT_SERVER).
 */

const SERVER = process.env.PR_AGENT_SERVER ?? "http://localhost:3000";

async function request(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  const url = `${SERVER}${path}`;
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } catch (err) {
    return {
      status: 0,
      data: {
        error: `Cannot connect to ${SERVER}. Is the server running?`,
        details: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

function printResult(label: string, result: { status: number; data: unknown }): void {
  const icon = result.status >= 200 && result.status < 300 ? "\u2705" : "\u274C";
  console.log(`\n${icon} ${label} (${result.status})`);
  console.log(JSON.stringify(result.data, null, 2));
}

async function main(): Promise<void> {
  console.log(`Testing API at ${SERVER}\n${"=".repeat(50)}`);

  // -------------------------------------------------------------------------
  // 1. Health check
  // -------------------------------------------------------------------------

  printResult("GET /health", await request("GET", "/health"));

  // -------------------------------------------------------------------------
  // 2. Ready check
  // -------------------------------------------------------------------------

  printResult("GET /ready", await request("GET", "/ready"));

  // -------------------------------------------------------------------------
  // 3. Validate — valid branch
  // -------------------------------------------------------------------------

  printResult(
    "POST /api/validate — valid branch",
    await request("POST", "/api/validate", {
      branch: "feat/TEST-123-add-user-auth",
      commits: [
        { hash: "abc1234", message: "TEST-123 feat: add user auth" },
      ],
      diff_stats: { lines_added: 150, lines_removed: 20 },
    }),
  );

  // -------------------------------------------------------------------------
  // 4. Validate — invalid branch
  // -------------------------------------------------------------------------

  printResult(
    "POST /api/validate — invalid branch",
    await request("POST", "/api/validate", {
      branch: "my-feature-branch",
      commits: [
        { hash: "def5678", message: "did some stuff" },
      ],
      diff_stats: { lines_added: 500, lines_removed: 100 },
    }),
  );

  // -------------------------------------------------------------------------
  // 5. Prepare — sample diff
  // -------------------------------------------------------------------------

  printResult(
    "POST /api/prepare — sample diff",
    await request("POST", "/api/prepare", {
      branch: "feat/TEST-456-add-login",
      diff: `diff --git a/src/auth/login.ts b/src/auth/login.ts
new file mode 100644
--- /dev/null
+++ b/src/auth/login.ts
@@ -0,0 +1,20 @@
+export async function login(username: string, password: string) {
+  const user = await db.findUser(username);
+  if (!user) throw new Error("User not found");
+  const valid = await bcrypt.compare(password, user.passwordHash);
+  if (!valid) throw new Error("Invalid password");
+  return generateToken(user);
+}`,
      ticket_key: "TEST-456",
    }),
  );

  // -------------------------------------------------------------------------
  // 6. PR Status — will 404 (no data)
  // -------------------------------------------------------------------------

  printResult(
    "GET /api/pr/test-workspace/test-repo/1/status — expect 404",
    await request("GET", "/api/pr/test-workspace/test-repo/1/status"),
  );

  console.log("\n" + "=".repeat(50));
  console.log("Done.");
}

main();
