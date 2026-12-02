import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { loadWorkerEnv } from "./env.js";
import { startWorkerHealthServer } from "./health.js";
import { runWorkerTick } from "./tick.js";

// Match API: load monorepo root `.env` when cPanel UI env vars are not set.
const rootEnv = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);
loadEnv({ path: rootEnv });

const env = loadWorkerEnv();

if (!env.WORKER_ENABLED) {
  console.log("[worker] WORKER_ENABLED=false — exiting.");
  process.exit(0);
}

console.log(
  `[worker] Plexsol Business Manager worker started (poll every ${env.WORKER_POLL_INTERVAL_MS}ms)`,
);

// cPanel / Passenger injects PORT and proxies the Application URL to it.
// Prefer that over WORKER_HEALTH_PORT so https://worker-host/health works.
const cpanelPort = Number(process.env.PORT);
const healthPort =
  Number.isFinite(cpanelPort) && cpanelPort > 0
    ? cpanelPort
    : env.WORKER_HEALTH_PORT;

const healthServer = startWorkerHealthServer(healthPort);

let tickInFlight = false;

const schedule = async () => {
  if (tickInFlight) {
    return;
  }

  tickInFlight = true;
  try {
    await runWorkerTick(env);
  } catch (error) {
    console.error("[worker] Tick failed:", error);
  } finally {
    tickInFlight = false;
  }
};

void schedule();
const interval = setInterval(() => {
  void schedule();
}, env.WORKER_POLL_INTERVAL_MS);

const shutdown = (signal: string) => {
  console.log(`[worker] Received ${signal}, shutting down...`);
  clearInterval(interval);
  healthServer?.close();
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
