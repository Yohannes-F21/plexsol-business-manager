/**
 * Repair + resend maintenance due / overdue jobs left claimed by the all-templates QA.
 * pnpm --filter @plexsol/database exec tsx scripts/qa-resend-due-overdue.ts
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

function snippet(html: string, max = 160) {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

async function main() {
  if (!process.env.SMTP_HOST) throw new Error("SMTP_HOST required");

  const jobs = await prisma.emailJob.findMany({
    where: {
      OR: [
        { subject: { startsWith: "Maintenance fee payment notice — Template QA Due" } },
        { subject: { startsWith: "Overdue account notice — Template QA Overdue" } },
      ],
      status: { notIn: ["SENT", "CANCELLED", "FAILED"] },
    },
    orderBy: { createdAt: "desc" },
  });

  console.log(
    "[found]",
    jobs.map((j) => ({
      id: j.id,
      to: j.toEmail,
      status: j.status,
      subject: j.subject,
      claimedBy: j.claimedBy,
    })),
  );

  if (jobs.length === 0) {
    throw new Error("No unsent due/overdue QA jobs found");
  }

  for (const job of jobs) {
    const nextStatus =
      job.status === "AWAITING_APPROVAL" || job.status === "APPROVED"
        ? "APPROVED"
        : "PENDING";
    await prisma.emailJob.update({
      where: { id: job.id },
      data: {
        status: nextStatus,
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
        nextAttemptAt: null,
        lastError: null,
      },
    });
  }

  const transport = createEmailTransport({
    smtpHost: process.env.SMTP_HOST,
    smtpPort: Number(process.env.SMTP_PORT || 465),
    smtpUser: process.env.SMTP_USER || undefined,
    smtpPassword: process.env.SMTP_PASSWORD || undefined,
  });
  const fromAddress =
    process.env.EMAIL_FROM ||
    "Plexsol Business Manager <noreply@plexsol.com>";

  const ids = new Set(jobs.map((j) => j.id));
  const workerId = `qa-resend-due-overdue-${Date.now()}`;
  const claimed = await claimEmailJobs(prisma, {
    workerId,
    limit: 50,
    now: new Date(),
  });
  const ours = claimed.filter((j) => ids.has(j.id));
  console.log("[claimed]", ours.length);

  // If claim picked extras, release them so we don't strand other jobs.
  const extras = claimed.filter((j) => !ids.has(j.id));
  if (extras.length) {
    await prisma.emailJob.updateMany({
      where: { id: { in: extras.map((j) => j.id) } },
      data: {
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
      },
    });
  }

  if (ours.length === 0) {
    throw new Error("Claim returned 0 target jobs");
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
      subject: updated.subject,
      preview: snippet(updated.bodyHtml),
      lastError: updated.lastError,
    });
    if (updated.status !== "SENT") {
      throw new Error(`Send failed for ${updated.toEmail}: ${updated.lastError}`);
    }
  }

  console.log("\n[ok] Maintenance due + overdue templates sent.");
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
