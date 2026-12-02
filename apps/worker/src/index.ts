import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorkerEnv } from "./env.js";
import { startWorkerHealthServer } from "./health.js";

// Match API: load monorepo root `.env` when cPanel UI env vars are not set.
const rootEnv = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);
if (fs.existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const env = loadWorkerEnv();

if (!env.WORKER_ENABLED) {
  console.log("[worker] WORKER_ENABLED=false — exiting.");
  process.exit(0);
}

console.log(
  `[worker] Plexsol Business Manager worker started (poll every ${env.WORKER_POLL_INTERVAL_MS}ms)`,
);

// Bind HTTP first (LiteSpeed needs listen() before Prisma/tick work).
const cpanelPort = Number(process.env.PORT);
const healthPort =
  Number.isFinite(cpanelPort) && cpanelPort > 0
    ? cpanelPort
    : env.WORKER_HEALTH_PORT;
const healthServer = startWorkerHealthServer(healthPort);

let tickInFlight = false;
let interval: ReturnType<typeof setInterval> | undefined;

const schedule = async () => {
  if (tickInFlight) {
    return;
  }

  tickInFlight = true;
  try {
    // Lazy-load so /health can answer even if Prisma native engine misbehaves.
    const { runWorkerTick } = await import("./tick.js");
    await runWorkerTick(env);
  } catch (error) {
    console.error("[worker] Tick failed:", error);
    // Prisma Rust panics leave the engine dead; only a process restart recovers.
    const name =
      error && typeof error === "object" && "name" in error
        ? String((error as { name?: string }).name)
        : "";
    const message = error instanceof Error ? error.message : String(error);
    if (
      name === "PrismaClientRustPanicError" ||
      message.includes("timer has gone away") ||
      message.includes("PrismaClientRustPanicError")
    ) {
      console.error(
        "[worker] Non-recoverable Prisma engine panic — exiting so the host can restart the process",
      );
      if (interval) clearInterval(interval);
      healthServer.close();
      process.exit(1);
    }
  } finally {
    tickInFlight = false;
  }
};

void schedule();
interval = setInterval(() => {
  void schedule();
}, env.WORKER_POLL_INTERVAL_MS);

const shutdown = (signal: string) => {
  console.log(`[worker] Received ${signal}, shutting down...`);
  if (interval) clearInterval(interval);
  healthServer.close();
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
