/**
 * Exercise all three email templates end-to-end via SMTP.
 * pnpm --filter @plexsol/database exec tsx scripts/qa-verify-all-templates.ts
 *
 * Sends:
 *  1) subscription_reminder → admins / plexsoltechnologies@gmail.com
 *  2) maintenance_due_reminder → client (Yohannes Fantahun)
 *  3) overdue_payment → client (Yohannes Mengistu) after approve
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  TEMPLATE_KEYS,
  approveEmailJob,
  claimEmailJobs,
  claimScheduledEvents,
  createEmailTransport,
  processEmailJob,
  processScheduledEvent,
  scheduleDueSubscriptionReminders,
  scheduleMaintenanceDueReminders,
  scheduleOverduePaymentDrafts,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

const CLIENT_DUE = {
  name: "Yohannes Fantahun",
  email: "yohannesfantahun88@gmail.com",
  phone: "+251900000001",
} as const;

const CLIENT_OVERDUE = {
  name: "Yohannes Mengistu",
  email: "yohannesmengistu1@gmail.com",
  phone: "+251900000002",
} as const;

function daysFromNow(n: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

function snippet(html: string, max = 160) {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

async function assertFormalTemplates() {
  const templates = await prisma.emailTemplate.findMany({
    where: {
      key: {
        in: [
          TEMPLATE_KEYS.subscriptionReminder,
          TEMPLATE_KEYS.maintenanceDue,
          TEMPLATE_KEYS.overduePayment,
        ],
      },
    },
  });
  if (templates.length !== 3) {
    throw new Error(`Expected 3 templates, found ${templates.length}`);
  }
  for (const template of templates) {
    if (!template.bodyHtml.includes("Plexsol Technologies")) {
      throw new Error(`Template ${template.key} missing formal sign-off`);
    }
    console.log("[template]", {
      key: template.key,
      subject: template.subject,
      preview: snippet(template.bodyHtml),
    });
  }
}

async function sendJobs(jobIds: string[], label: string) {
  if (jobIds.length === 0) {
    throw new Error(`No jobs to send for ${label}`);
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

  // Reset only these jobs so a previous claim batch cannot strand them.
  await prisma.emailJob.updateMany({
    where: {
      id: { in: jobIds },
      status: { in: ["PENDING", "APPROVED", "PROCESSING", "SENDING"] },
    },
    data: {
      status: "PENDING",
      nextAttemptAt: null,
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      lastError: null,
    },
  });
  // Restore APPROVED for overdue drafts that were already approved.
  await prisma.emailJob.updateMany({
    where: {
      id: { in: jobIds },
      approvedAt: { not: null },
      status: "PENDING",
    },
    data: { status: "APPROVED" },
  });

  const idSet = new Set(jobIds);
  const workerId = `qa-templates-${label}-${Date.now()}`;
  const claimed = await claimEmailJobs(prisma, {
    workerId,
    limit: Math.max(jobIds.length, 10),
    now: new Date(),
  });
  const ours = claimed.filter((job) => idSet.has(job.id));
  const extras = claimed.filter((job) => !idSet.has(job.id));
  if (extras.length) {
    await prisma.emailJob.updateMany({
      where: { id: { in: extras.map((job) => job.id) } },
      data: {
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
      },
    });
  }
  console.log(`[${label}] claimed=`, ours.length);

  if (ours.length === 0) {
    throw new Error(`${label}: claim returned 0 target jobs`);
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
    console.log(`[${label}] send`, {
      to: updated.toEmail,
      status: updated.status,
      subject: updated.subject,
      preview: snippet(updated.bodyHtml),
      lastError: updated.lastError,
    });
    if (updated.status !== "SENT") {
      throw new Error(
        `${label} send failed for ${updated.toEmail}: ${updated.lastError}`,
      );
    }
  }
}

async function processEventsForEntities(entityIds: string[], label: string) {
  const workerId = `qa-templates-events-${label}`;
  const claimed = await claimScheduledEvents(prisma, {
    workerId,
    limit: 50,
    now: new Date(),
  });
  const ours = claimed.filter((event) => entityIds.includes(event.entityId));
  for (const event of ours) {
    await processScheduledEvent(prisma, { workerId, event });
  }

  const pending = await prisma.scheduledEvent.findMany({
    where: {
      entityId: { in: entityIds },
      status: "PENDING",
    },
  });
  for (const event of pending) {
    await processScheduledEvent(prisma, {
      workerId: `${workerId}-pending`,
      event,
    });
  }
}

async function main() {
  if (!process.env.SMTP_HOST) {
    throw new Error("SMTP_HOST required");
  }

  console.log("[env]", {
    smtpHost: process.env.SMTP_HOST,
    smtpPort: process.env.SMTP_PORT,
    emailFrom: process.env.EMAIL_FROM,
  });

  await assertFormalTemplates();

  const stamp = Date.now();

  // --- 1) Subscription reminder (admin) ---
  const category =
    (await prisma.subscriptionCategory.findFirst()) ??
    (await prisma.subscriptionCategory.create({
      data: { name: "Ops", slug: `ops-${stamp}` },
    }));

  const subscription = await prisma.subscription.create({
    data: {
      name: `Template QA Sub ${stamp}`,
      vendor: "Plexsol",
      categoryId: category.id,
      amount: "75.0000",
      currencyCode: "USD",
      billingPeriod: "MONTHLY",
      startDate: daysFromNow(-20),
      expirationDate: daysFromNow(0),
      status: "ACTIVE",
      reminderDaysBefore: [0],
      notes: "QA all templates — subscription_reminder",
    },
  });

  // --- 2) Maintenance due tomorrow (client Fantahun) ---
  const clientDue = await prisma.client.create({
    data: {
      name: CLIENT_DUE.name,
      email: CLIENT_DUE.email,
      phone: CLIENT_DUE.phone,
      clientType: "INDIVIDUAL",
      isActive: true,
      notes: `QA all templates due ${stamp}`,
    },
  });
  const projectDue = await prisma.project.create({
    data: {
      clientId: clientDue.id,
      name: `Template QA Due Project ${stamp}`,
      status: "DELIVERED",
      agreedPrice: "10000.0000",
      currencyCode: "ETB",
      startDate: daysFromNow(-60),
      endDate: daysFromNow(-10),
    },
  });
  const agreementDue = await prisma.maintenanceAgreement.create({
    data: {
      projectId: projectDue.id,
      billingFrequency: "MONTHLY",
      amount: "1500.0000",
      currencyCode: "ETB",
      startDate: daysFromNow(-30),
      status: "ACTIVE",
    },
  });
  const cycleDue = await prisma.maintenanceBillingCycle.create({
    data: {
      maintenanceAgreementId: agreementDue.id,
      periodStart: daysFromNow(-29),
      periodEnd: daysFromNow(1),
      dueDate: daysFromNow(1),
      amount: "1500.0000",
      amountAllocated: "0.0000",
      currencyCode: "ETB",
      status: "PENDING",
    },
  });

  // --- 3) Overdue cycle (client Mengistu) ---
  const clientOverdue = await prisma.client.create({
    data: {
      name: CLIENT_OVERDUE.name,
      email: CLIENT_OVERDUE.email,
      phone: CLIENT_OVERDUE.phone,
      clientType: "INDIVIDUAL",
      isActive: true,
      notes: `QA all templates overdue ${stamp}`,
    },
  });
  const projectOverdue = await prisma.project.create({
    data: {
      clientId: clientOverdue.id,
      name: `Template QA Overdue Project ${stamp}`,
      status: "DELIVERED",
      agreedPrice: "12000.0000",
      currencyCode: "ETB",
      startDate: daysFromNow(-90),
      endDate: daysFromNow(-30),
    },
  });
  const agreementOverdue = await prisma.maintenanceAgreement.create({
    data: {
      projectId: projectOverdue.id,
      billingFrequency: "MONTHLY",
      amount: "2000.0000",
      currencyCode: "ETB",
      startDate: daysFromNow(-60),
      status: "ACTIVE",
    },
  });
  const cycleOverdue = await prisma.maintenanceBillingCycle.create({
    data: {
      maintenanceAgreementId: agreementOverdue.id,
      periodStart: daysFromNow(-35),
      periodEnd: daysFromNow(-5),
      dueDate: daysFromNow(-5),
      amount: "2000.0000",
      amountAllocated: "0.0000",
      currencyCode: "ETB",
      status: "OVERDUE",
    },
  });

  console.log("[fixtures]", {
    subscriptionId: subscription.id,
    cycleDueId: cycleDue.id,
    cycleOverdueId: cycleOverdue.id,
  });

  const scheduledSub = await scheduleDueSubscriptionReminders(prisma);
  const scheduledDue = await scheduleMaintenanceDueReminders(prisma);
  const scheduledOverdue = await scheduleOverduePaymentDrafts(prisma);
  console.log("[schedule]", {
    subscription: scheduledSub,
    maintenanceDue: scheduledDue,
    overdue: scheduledOverdue,
  });

  await processEventsForEntities(
    [subscription.id, cycleDue.id, cycleOverdue.id],
    "all",
  );

  const subJobs = await prisma.emailJob.findMany({
    where: { scheduledEvent: { entityId: subscription.id } },
  });
  const dueJobs = await prisma.emailJob.findMany({
    where: { scheduledEvent: { entityId: cycleDue.id } },
  });
  const overdueJobs = await prisma.emailJob.findMany({
    where: { scheduledEvent: { entityId: cycleOverdue.id } },
  });

  console.log("[jobs created]", {
    subscription: subJobs.map((j) => ({
      to: j.toEmail,
      status: j.status,
      subject: j.subject,
    })),
    maintenanceDue: dueJobs.map((j) => ({
      to: j.toEmail,
      status: j.status,
      subject: j.subject,
    })),
    overdue: overdueJobs.map((j) => ({
      to: j.toEmail,
      status: j.status,
      subject: j.subject,
    })),
  });

  if (subJobs.length === 0) {
    throw new Error("No subscription reminder jobs created");
  }
  if (dueJobs.length === 0) {
    throw new Error("No maintenance due jobs created");
  }
  if (overdueJobs.length === 0) {
    throw new Error("No overdue draft jobs created");
  }

  for (const job of dueJobs) {
    if (!job.subject.includes("Maintenance fee payment notice")) {
      throw new Error(`Unexpected due subject: ${job.subject}`);
    }
    if (!job.bodyHtml.includes("Accounts Receivable")) {
      throw new Error("Due template body missing formal letter content");
    }
  }
  for (const job of overdueJobs) {
    if (!job.subject.includes("Overdue account notice")) {
      throw new Error(`Unexpected overdue subject: ${job.subject}`);
    }
    if (job.status !== "AWAITING_APPROVAL") {
      throw new Error(`Overdue job should await approval, got ${job.status}`);
    }
  }
  for (const job of subJobs) {
    if (!job.subject.includes("Action required: subscription renewal")) {
      throw new Error(`Unexpected subscription subject: ${job.subject}`);
    }
  }

  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (!admin) {
    throw new Error("No active admin to approve overdue drafts");
  }

  // Approve overdue drafts so they can send.
  for (const job of overdueJobs) {
    await approveEmailJob(prisma, {
      emailJobId: job.id,
      approvedById: admin.id,
    });
  }

  await sendJobs(
    subJobs.map((j) => j.id),
    "subscription_reminder",
  );
  await sendJobs(
    dueJobs.map((j) => j.id),
    "maintenance_due_reminder",
  );
  await sendJobs(
    overdueJobs.map((j) => j.id),
    "overdue_payment",
  );

  console.log("\n[ok] All three formal templates sent via SMTP.");
  console.log("[check inboxes]");
  console.log(`  - Admins / plexsoltechnologies@gmail.com → subscription reminder`);
  console.log(`  - ${CLIENT_DUE.email} → maintenance due notice`);
  console.log(`  - ${CLIENT_OVERDUE.email} → overdue account notice`);
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
