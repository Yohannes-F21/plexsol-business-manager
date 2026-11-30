/**
 * Send pending "Admin Fanout Check" subscription jobs (one successful send per inbox).
 * pnpm --filter @plexsol/database exec tsx scripts/qa-resend-admin-fanout.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  claimEmailJobs,
  createEmailTransport,
  processEmailJob,
  resolveSubscriptionReminderRecipients,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

async function main() {
  if (!process.env.SMTP_HOST) throw new Error("SMTP_HOST required");

  const recipients = await resolveSubscriptionReminderRecipients(prisma);
  console.log("[recipients]", recipients);

  const jobs = await prisma.emailJob.findMany({
    where: {
      subject: { startsWith: "Action required: subscription renewal — Admin Fanout Check" },
      status: { in: ["PENDING", "APPROVED", "SENDING"] },
    },
    orderBy: { createdAt: "asc" },
  });

  // One job per recipient (avoid sending 3 offsets × N admins).
  const chosen: typeof jobs = [];
  const seen = new Set<string>();
  for (const job of jobs) {
    const email = job.toEmail.toLowerCase();
    if (seen.has(email)) continue;
    if (!recipients.includes(email)) continue;
    seen.add(email);
    chosen.push(job);
  }

  console.log(
    "[chosen]",
    chosen.map((j) => ({ id: j.id, to: j.toEmail, status: j.status })),
  );

  if (chosen.length !== recipients.length) {
    throw new Error(
      `Expected one job per recipient (${recipients.length}), got ${chosen.length}`,
    );
  }

  // Cancel duplicates so they don't send later.
  const chosenIds = new Set(chosen.map((j) => j.id));
  const dupes = jobs.filter((j) => !chosenIds.has(j.id));
  if (dupes.length) {
    await prisma.emailJob.updateMany({
      where: { id: { in: dupes.map((j) => j.id) } },
      data: {
        status: "CANCELLED",
        lastError: "QA: duplicate offset job cancelled — one send per admin",
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
      },
    });
    console.log("[cancelled duplicates]", dupes.length);
  }

  await prisma.emailJob.updateMany({
    where: { id: { in: chosen.map((j) => j.id) } },
    data: {
      status: "PENDING",
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      nextAttemptAt: null,
      lastError: null,
    },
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

  const workerId = `qa-resend-fanout-${Date.now()}`;
  const claimed = await claimEmailJobs(prisma, {
    workerId,
    limit: 50,
    now: new Date(),
  });
  const ours = claimed.filter((j) => chosenIds.has(j.id));
  const extras = claimed.filter((j) => !chosenIds.has(j.id));
  if (extras.length) {
    await prisma.emailJob.updateMany({
      where: { id: { in: extras.map((j) => j.id) } },
      data: { claimedBy: null, claimedAt: null, leaseExpiresAt: null },
    });
  }

  if (ours.length !== chosen.length) {
    throw new Error(`Claimed ${ours.length}, expected ${chosen.length}`);
  }

  for (const job of ours) {
    await processEmailJob(prisma, {
      workerId,
      job,
      transport,
      fromAddress,
    });
    const updated = await prisma.emailJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    console.log("[send]", {
      to: updated.toEmail,
      status: updated.status,
      lastError: updated.lastError,
    });
    if (updated.status !== "SENT") {
      throw new Error(`Send failed for ${updated.toEmail}: ${updated.lastError}`);
    }
  }

  console.log("\n[ok] Sent subscription reminder to every active admin inbox.");
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
