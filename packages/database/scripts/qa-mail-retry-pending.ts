/**
 * Retry PENDING/APPROVED email jobs via SMTP (after wipe+seed already done).
 * pnpm --filter @plexsol/database exec tsx scripts/qa-mail-retry-pending.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  claimEmailJobs,
  createEmailTransport,
  processEmailJob,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

async function main() {
  console.log(
    "[env] SMTP_HOST=%s SMTP_PORT=%s SMTP_USER=%s",
    process.env.SMTP_HOST,
    process.env.SMTP_PORT,
    process.env.SMTP_USER,
  );

  // Make failed retries immediately claimable
  await prisma.emailJob.updateMany({
    where: { status: { in: ["PENDING", "APPROVED"] } },
    data: { nextAttemptAt: null, claimedBy: null, claimedAt: null, leaseExpiresAt: null },
  });

  const transport = createEmailTransport({
    smtpHost: process.env.SMTP_HOST,
    smtpPort: Number(process.env.SMTP_PORT || 465),
    smtpUser: process.env.SMTP_USER || undefined,
    smtpPassword: process.env.SMTP_PASSWORD || undefined,
  });
  const fromAddress =
    process.env.EMAIL_FROM ||
    "Plexsol Business Manager <noreply@plexsol.com>";
  const workerId = `qa-retry-${Date.now()}`;

  const sendable = await claimEmailJobs(prisma, {
    workerId,
    limit: 50,
    now: new Date(),
  });
  console.log("[send] Claimed %s jobs", sendable.length);

  for (const job of sendable) {
    await processEmailJob(prisma, {
      workerId,
      job,
      transport,
      fromAddress,
    });
    const updated = await prisma.emailJob.findUniqueOrThrow({ where: { id: job.id } });
    console.log("[send]", {
      to: updated.toEmail,
      subject: updated.subject,
      status: updated.status,
      lastError: updated.lastError,
      sentAt: updated.sentAt,
    });
  }

  const jobs = await prisma.emailJob.findMany({
    select: {
      toEmail: true,
      subject: true,
      status: true,
      lastError: true,
      sentAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
  console.log("\n=== JOBS ===");
  console.log(JSON.stringify(jobs, null, 2));
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
