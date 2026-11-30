/**
 * Fix undeliverable admin emails, then send one subscription reminder to all recipients.
 * pnpm --filter @plexsol/database exec tsx scripts/qa-fix-admins-and-resend-sub.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  claimEmailJobs,
  createEmailTransport,
  processEmailJob,
  processScheduledEvent,
  resolveSubscriptionReminderRecipients,
  scheduleDueSubscriptionReminders,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

function daysFromNow(n: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

async function main() {
  if (!process.env.SMTP_HOST) throw new Error("SMTP_HOST required");

  // Typo from earlier QA: gmial → gmail
  const typo = await prisma.user.findUnique({
    where: { email: "yohannesfantahun.m@gmial.com" },
  });
  if (typo) {
    const target = "yohannesfantahun88@gmail.com";
    const existing = await prisma.user.findUnique({ where: { email: target } });
    if (existing) {
      await prisma.user.update({
        where: { id: typo.id },
        data: { isActive: false },
      });
      console.log("[admin] deactivated typo account", typo.email);
      if (existing.role !== "ADMIN" || !existing.isActive) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { role: "ADMIN", isActive: true },
        });
        console.log("[admin] ensured ADMIN on", target);
      }
    } else {
      await prisma.user.update({
        where: { id: typo.id },
        data: { email: target },
      });
      console.log("[admin] fixed typo email →", target);
    }
  }

  // Seed admin@plexsol.com is not a deliverable mailbox — deactivate for fan-out.
  // Login for ops should use plexsoltechnologies@gmail.com (or create-admin).
  const seedAdmin = await prisma.user.findUnique({
    where: { email: "admin@plexsol.com" },
  });
  if (seedAdmin?.isActive) {
    await prisma.user.update({
      where: { id: seedAdmin.id },
      data: { isActive: false },
    });
    console.log("[admin] deactivated undeliverable admin@plexsol.com");
  }

  // Ensure Mengistu is an active admin so a second real inbox is covered.
  const { createAdminUser } = await import("../src/index.js");
  const password =
    process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe-Plexsol-Admin-1!";
  const mengistu = await createAdminUser(prisma, {
    email: "yohannesmengistu1@gmail.com",
    name: "Yohannes Mengistu",
    password,
    role: "ADMIN",
  });
  console.log("[admin] mengistu", {
    created: mengistu.created,
    email: mengistu.user.email,
    active: mengistu.user.isActive,
  });

  const recipients = await resolveSubscriptionReminderRecipients(prisma);
  console.log("[recipients]", recipients);
  if (recipients.length < 2) {
    throw new Error("Expected at least 2 subscription reminder recipients");
  }

  const category =
    (await prisma.subscriptionCategory.findFirst()) ??
    (await prisma.subscriptionCategory.create({
      data: { name: "Ops", slug: `ops-${Date.now()}` },
    }));

  const subscription = await prisma.subscription.create({
    data: {
      name: `Admin Fanout Check ${Date.now()}`,
      vendor: "Plexsol",
      categoryId: category.id,
      amount: "40.0000",
      currencyCode: "USD",
      billingPeriod: "MONTHLY",
      startDate: daysFromNow(-10),
      expirationDate: daysFromNow(0),
      status: "ACTIVE",
      reminderDaysBefore: [0],
      notes: "Verify subscription reminder reaches every admin inbox",
    },
  });

  await scheduleDueSubscriptionReminders(prisma);

  const events = await prisma.scheduledEvent.findMany({
    where: {
      type: "SUBSCRIPTION_REMINDER",
      entityId: subscription.id,
      status: "PENDING",
    },
  });
  console.log("[events]", events.length);
  for (const event of events) {
    await processScheduledEvent(prisma, {
      workerId: "qa-fix-admins",
      event,
    });
  }

  const jobs = await prisma.emailJob.findMany({
    where: { scheduledEvent: { entityId: subscription.id } },
    orderBy: { toEmail: "asc" },
  });
  console.log(
    "[jobs]",
    jobs.map((j) => ({ to: j.toEmail, status: j.status, subject: j.subject })),
  );

  const jobEmails = new Set(jobs.map((j) => j.toEmail.toLowerCase()));
  for (const email of recipients) {
    if (!jobEmails.has(email)) {
      throw new Error(`Missing job for recipient ${email}`);
    }
  }

  await prisma.emailJob.updateMany({
    where: { id: { in: jobs.map((j) => j.id) } },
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

  const idSet = new Set(jobs.map((j) => j.id));
  const workerId = `qa-fix-admins-send-${Date.now()}`;
  const claimed = await claimEmailJobs(prisma, {
    workerId,
    limit: 50,
    now: new Date(),
  });
  const ours = claimed.filter((j) => idSet.has(j.id));
  const extras = claimed.filter((j) => !idSet.has(j.id));
  if (extras.length) {
    await prisma.emailJob.updateMany({
      where: { id: { in: extras.map((j) => j.id) } },
      data: { claimedBy: null, claimedAt: null, leaseExpiresAt: null },
    });
  }
  if (ours.length !== recipients.length) {
    throw new Error(
      `Expected ${recipients.length} claimed jobs, got ${ours.length}`,
    );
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

  console.log("\n[ok] Subscription reminder fan-out sent to all active admins:");
  for (const email of recipients) console.log(`  - ${email}`);
  console.log(
    "[note] admin@plexsol.com was deactivated (not a real inbox). Use plexsoltechnologies@gmail.com or create-admin to sign in.",
  );
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
