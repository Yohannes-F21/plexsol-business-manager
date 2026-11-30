/**
 * Create/update plexsol admin, trigger a subscription reminder, send via SMTP.
 * pnpm --filter @plexsol/database exec tsx scripts/qa-verify-subscription-fanout.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  claimEmailJobs,
  claimScheduledEvents,
  createAdminUser,
  createEmailTransport,
  processEmailJob,
  processScheduledEvent,
  resolveSubscriptionReminderRecipients,
  scheduleDueSubscriptionReminders,
  DEFAULT_SUBSCRIPTION_REMINDER_EMAIL,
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
  if (!process.env.SMTP_HOST) {
    throw new Error("SMTP_HOST required");
  }

  const password =
    process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe-Plexsol-Admin-1!";

  const plexsolAdmin = await createAdminUser(prisma, {
    email: DEFAULT_SUBSCRIPTION_REMINDER_EMAIL,
    name: "Plexsol Technologies",
    password,
    role: "ADMIN",
  });
  console.log("[admin]", {
    created: plexsolAdmin.created,
    email: plexsolAdmin.user.email,
    role: plexsolAdmin.user.role,
  });

  const recipients = await resolveSubscriptionReminderRecipients(prisma);
  console.log("[recipients]", recipients);
  if (!recipients.includes(DEFAULT_SUBSCRIPTION_REMINDER_EMAIL)) {
    throw new Error("Default subscription email missing from recipients");
  }
  if (recipients.length < 2) {
    console.warn(
      "[warn] Only one recipient — create another admin to fully test fan-out",
    );
  }

  // Fresh subscription expiring today so due scheduler fires.
  const category =
    (await prisma.subscriptionCategory.findFirst()) ??
    (await prisma.subscriptionCategory.create({
      data: { name: "Ops", slug: "ops" },
    }));

  const subscription = await prisma.subscription.create({
    data: {
      name: `Fanout QA ${Date.now()}`,
      vendor: "Plexsol",
      categoryId: category.id,
      amount: "50.0000",
      currencyCode: "USD",
      billingPeriod: "MONTHLY",
      startDate: daysFromNow(-20),
      expirationDate: daysFromNow(0),
      status: "ACTIVE",
      reminderDaysBefore: [0],
      notes: "QA subscription fan-out",
    },
  });

  const scheduled = await scheduleDueSubscriptionReminders(prisma);
  console.log("[schedule] created=", scheduled);

  const events = await claimScheduledEvents(prisma, {
    workerId: `qa-fanout-${Date.now()}`,
    limit: 50,
    now: new Date(),
  });
  const subEvents = events.filter(
    (event) =>
      event.type === "SUBSCRIPTION_REMINDER" &&
      event.entityId === subscription.id,
  );
  console.log("[events] claimed subscription events=", subEvents.length);

  for (const event of subEvents) {
    await processScheduledEvent(prisma, {
      workerId: `qa-fanout-process`,
      event,
    });
  }

  // Also process any leftover PENDING for this subscription if claim missed them
  const pending = await prisma.scheduledEvent.findMany({
    where: {
      type: "SUBSCRIPTION_REMINDER",
      entityId: subscription.id,
      status: "PENDING",
    },
  });
  for (const event of pending) {
    await processScheduledEvent(prisma, {
      workerId: `qa-fanout-pending`,
      event,
    });
  }

  const jobs = await prisma.emailJob.findMany({
    where: {
      scheduledEvent: { entityId: subscription.id },
    },
    orderBy: { toEmail: "asc" },
  });
  console.log(
    "[jobs]",
    jobs.map((job) => ({ to: job.toEmail, status: job.status, subject: job.subject })),
  );

  const jobEmails = new Set(jobs.map((job) => job.toEmail.toLowerCase()));
  for (const email of recipients) {
    if (!jobEmails.has(email)) {
      throw new Error(`Missing email job for recipient ${email}`);
    }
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

  await prisma.emailJob.updateMany({
    where: {
      id: { in: jobs.map((job) => job.id) },
      status: { in: ["PENDING", "APPROVED"] },
    },
    data: {
      nextAttemptAt: null,
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
    },
  });

  const sendable = await claimEmailJobs(prisma, {
    workerId: `qa-fanout-send`,
    limit: 50,
    now: new Date(),
  });
  const ours = sendable.filter((job) =>
    jobs.some((known) => known.id === job.id),
  );
  console.log("[send] claimed=", ours.length);

  for (const job of ours) {
    await processEmailJob(prisma, {
      workerId: `qa-fanout-send`,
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

  console.log("\n[ok] Subscription fan-out verified via SMTP.");
  console.log(
    `[note] Admin login for ${DEFAULT_SUBSCRIPTION_REMINDER_EMAIL} uses SEED_ADMIN_PASSWORD (or default ChangeMe-Plexsol-Admin-1!).`,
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
