import { createServer, type Server } from "node:http";
import {
  healthResponseSchema,
  readinessResponseSchema,
} from "@plexsol/shared";

const VERSION = process.env.npm_package_version ?? "0.1.0";

/**
 * Lightweight health HTTP server for managed hosting probes.
 *
 * LiteSpeed `lsnode` intercepts Node `listen()` and binds the CloudLinux
 * Unix socket (`LSNODE_SOCKET`). Prefer empty/`PORT` listen — do not unlink
 * or manually bind the socket path (that breaks the proxy → 503).
 */
export function startWorkerHealthServer(port: number): Server {
  const server = createServer(async (req, res) => {
    const url = req.url?.split("?")[0] ?? "/";

    if (url === "/health" || url === "/") {
      const payload = healthResponseSchema.parse({
        status: "ok",
        service: "plexsol-worker",
        timestamp: new Date().toISOString(),
        version: VERSION,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    if (url === "/health/ready") {
      let database: "up" | "down" = "down";
      let detail: string | undefined;
      try {
        const { prisma } = await import("@plexsol/database");
        await prisma.$queryRaw`SELECT 1`;
        database = "up";
      } catch (error) {
        detail =
          error instanceof Error ? error.message : "Database check failed";
      }
      const payload = readinessResponseSchema.parse({
        status: database === "up" ? "ok" : "error",
        service: "plexsol-worker",
        timestamp: new Date().toISOString(),
        version: VERSION,
        checks: { database },
        ...(detail ? { detail } : {}),
      });
      res.writeHead(database === "up" ? 200 : 503, {
        "content-type": "application/json",
      });
      res.end(JSON.stringify(payload));
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  server.on("error", (error) => {
    console.error("[worker] Health server error:", error);
  });

  const onListening = () => {
    const addr = server.address();
    console.log(
      `[worker] Health listening (${typeof addr === "string" ? addr : JSON.stringify(addr)})`,
    );
  };

  // LiteSpeed docs: `server.listen()` with no args — LS replaces TCP with the
  // auto-generated Unix socket. PORT is used when present (some hosts).
  if (process.env.LSNODE_SOCKET || process.env.PORT) {
    const bindPort = Number(process.env.PORT);
    if (Number.isFinite(bindPort) && bindPort > 0) {
      server.listen(bindPort, onListening);
    } else {
      server.listen(onListening);
    }
  } else if (port > 0) {
    server.listen(port, "0.0.0.0", onListening);
  } else {
    server.listen(onListening);
  }

  return server;
}
