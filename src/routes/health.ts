import type { FastifyInstance } from "fastify";
import type { SharedContext } from "../types.js";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const ctx = (app as unknown as { ctx: SharedContext }).ctx;

  /** Basic liveness probe. */
  app.get("/health", async () => ({
    status: "ok",
    timestamp: new Date().toISOString(),
  }));

  /** Readiness probe — verifies MySQL is reachable. */
  app.get("/ready", async () => {
    try {
      await ctx.db.query("SELECT 1");
      return { status: "ready", db: "connected" };
    } catch {
      return { status: "not_ready", db: "disconnected" };
    }
  });
}
