/**
 * One-off QA: wipe mock business data, seed two real clients, exercise mail with SMTP.
 * pnpm --filter @plexsol/database exec tsx scripts/qa-mail-reset-and-verify.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  approveEmailJob,
  createEmailTransport,
  processEmailJob,
  processScheduledEvent,
  claimEmailJobs,
  claimScheduledEvents,
  runJobsTick,
  scheduleOverduePaymentDrafts,
  scheduleDueSubscriptionReminders,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

const CLIENTS = [
  {
    name: "Yohannes Fantahun",
    email: "yohannesfantahun88@gmail.com",
    phone: "+251900000001",
  },
  {
    name: "Yohannes Mengistu",
    email: "yohannesmengistu1@gmail.com",
    phone: "+251900000002",
  },
] as const;

function daysAgo(n: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

function daysFromNow(n: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

async function wipeBusinessData() {
  console.log("[wipe] Deleting business / job data (keeping users, templates, refs)…");
  await prisma.emailDeliveryAttempt.deleteMany();
  await prisma.paymentAllocation.deleteMany();
  await prisma.subscriptionRenewal.deleteMany();
  await prisma.clientPayment.deleteMany();
  await prisma.emailJob.deleteMany();
  await prisma.scheduledEvent.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.jobExecutionLog.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.maintenanceBillingCycle.deleteMany();
  await prisma.maintenanceAgreement.deleteMany();
  await prisma.project.deleteMany();
  await prisma.client.deleteMany();
  await prisma.expense.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.session.deleteMany();
  console.log("[wipe] Done.");
}

async function seedFixtures(adminId: string) {
  console.log("[seed] Creating clients and mail fixtures…");

  const clientA = await prisma.client.create({
    data: {
      name: CLIENTS[0].name,
      email: CLIENTS[0].email,
      phone: CLIENTS[0].phone,
      clientType: "INDIVIDUAL",
      isActive: true,
      notes: "SMTP QA client A — overdue maintenance mail",
    },
  });

  const clientB = await prisma.client.create({
    data: {
      name: CLIENTS[1].name,
      email: CLIENTS[1].email,
      phone: CLIENTS[1].phone,
      clientType: "INDIVIDUAL",
      isActive: true,
      notes: "SMTP QA client B — subscription reminder mail",
    },
  });

  const projectA = await prisma.project.create({
    data: {
      clientId: clientA.id,
      name: "Plexsol QA Overdue Project",
      description: "Fixture for overdue payment email approval",
      status: "DELIVERED",
      agreedPrice: "15000.0000",
      currencyCode: "ETB",
      startDate: daysAgo(90),
      endDate: daysAgo(30),
    },
  });

  // Second client also gets a delivered project + overdue cycle so both inboxes get overdue mail.
  const projectB = await prisma.project.create({
    data: {
      clientId: clientB.id,
      name: "Plexsol QA Overdue Project B",
      description: "Fixture for overdue payment email (Mengistu)",
      status: "DELIVERED",
      agreedPrice: "12000.0000",
      currencyCode: "ETB",
      startDate: daysAgo(80),
      endDate: daysAgo(20),
    },
  });

  const agreementA = await prisma.maintenanceAgreement.create({
    data: {
      projectId: projectA.id,
      billingFrequency: "MONTHLY",
      amount: "2500.0000",
      currencyCode: "ETB",
      startDate: daysAgo(60),
      status: "ACTIVE",
      notes: "QA overdue fixture A",
    },
  });

  const agreementB = await prisma.maintenanceAgreement.create({
    data: {
      projectId: projectB.id,
      billingFrequency: "MONTHLY",
      amount: "1800.0000",
      currencyCode: "ETB",
      startDate: daysAgo(50),
      status: "ACTIVE",
      notes: "QA overdue fixture B",
    },
  });

  const cycleA = await prisma.maintenanceBillingCycle.create({
    data: {
      maintenanceAgreementId: agreementA.id,
      periodStart: daysAgo(40),
      periodEnd: daysAgo(10),
      dueDate: daysAgo(7),
      amount: "2500.0000",
      amountAllocated: "0.0000",
      currencyCode: "ETB",
      status: "OVERDUE",
    },
  });

  const cycleB = await prisma.maintenanceBillingCycle.create({
    data: {
      maintenanceAgreementId: agreementB.id,
      periodStart: daysAgo(35),
      periodEnd: daysAgo(5),
      dueDate: daysAgo(3),
      amount: "1800.0000",
      amountAllocated: "0.0000",
      currencyCode: "ETB",
      status: "OVERDUE",
    },
  });

  const category =
    (await prisma.subscriptionCategory.findFirst({ orderBy: { name: "asc" } })) ??
    (await prisma.subscriptionCategory.create({
      data: { name: "QA Software", slug: "qa-software" },
    }));

  // Subscription reminders don't have a client email field — they use admin/vendor flow.
  // Put Mengistu email into a setting override is not available; instead we also create
  // a due-soon subscription and rely on template recipient rules (admin fallback).
  // For a client-addressed subscription-style send to Mengistu, overdue cycle B covers SMTP to him.
  const subscription = await prisma.subscription.create({
    data: {
      name: "Plexsol QA Hosting",
      vendor: "Plexsol",
      categoryId: category.id,
      amount: "100.0000",
      currencyCode: "USD",
      billingPeriod: "MONTHLY",
      startDate: daysAgo(30),
      expirationDate: daysFromNow(0),
      status: "ACTIVE",
      reminderDaysBefore: [0],
      notes: "QA subscription reminder — due today (admin recipient path)",
    },
  });

  console.log("[seed] Clients:", {
    A: { id: clientA.id, email: clientA.email },
    B: { id: clientB.id, email: clientB.email },
    cycleA: cycleA.id,
    cycleB: cycleB.id,
    subscription: subscription.id,
    adminId,
  });

  return { clientA, clientB, cycleA, cycleB, subscription };
}

async function main() {
  if (!process.env.SMTP_HOST) {
    throw new Error("SMTP_HOST is empty — aborting (refusing console transport for this QA run)");
  }
  console.log(
    "[env] SMTP_HOST=%s SMTP_USER=%s EMAIL_FROM=%s",
    process.env.SMTP_HOST,
    process.env.SMTP_USER,
    process.env.EMAIL_FROM,
  );

  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (!admin) throw new Error("No ADMIN user — run pnpm db:seed first");

  await wipeBusinessData();
  const fixtures = await seedFixtures(admin.id);

  const transport = createEmailTransport({
    smtpHost: process.env.SMTP_HOST,
    smtpPort: Number(process.env.SMTP_PORT || 587),
    smtpUser: process.env.SMTP_USER || undefined,
    smtpPassword: process.env.SMTP_PASSWORD || undefined,
  });
  const fromAddress =
    process.env.EMAIL_FROM ||
    "Plexsol Business Manager <noreply@plexsol.com>";
  const workerId = `qa-mail-${Date.now()}`;

  console.log("[tick] Running scheduler tick…");
  const tick1 = await runJobsTick(prisma, {
    workerId,
    transport,
    fromAddress,
    now: new Date(),
    claimLimit: 50,
  });
  console.log("[tick] Result:", tick1);

  const overdueCreated = await scheduleOverduePaymentDrafts(prisma, {
    asOf: new Date(),
  });
  const subCreated = await scheduleDueSubscriptionReminders(prisma);
  console.log("[schedule] overdueCreated=%s subscriptionCreated=%s", overdueCreated, subCreated);

  const events = await claimScheduledEvents(prisma, {
    workerId: `${workerId}-events`,
    limit: 50,
    now: new Date(),
  });
  console.log("[events] Claimed %s scheduled events", events.length);
  for (const event of events) {
    await processScheduledEvent(prisma, { workerId: `${workerId}-events`, event });
  }

  const awaiting = await prisma.emailJob.findMany({
    where: { status: "AWAITING_APPROVAL" },
    orderBy: { createdAt: "desc" },
  });
  console.log(
    "[drafts] AWAITING_APPROVAL",
    awaiting.map((j) => ({ id: j.id, to: j.toEmail, subject: j.subject })),
  );

  const targets = [
    "yohannesfantahun88@gmail.com",
    "yohannesmengistu1@gmail.com",
  ];
  for (const email of targets) {
    const draft = awaiting.find((j) => j.toEmail.toLowerCase() === email);
    if (!draft) {
      throw new Error(`Expected overdue draft to ${email} was not created`);
    }
    console.log("[approve] Approving overdue draft for %s (%s)…", email, draft.id);
    await approveEmailJob(prisma, {
      emailJobId: draft.id,
      approvedById: admin.id,
    });
  }

  const sendable = await claimEmailJobs(prisma, {
    workerId: `${workerId}-send`,
    limit: 50,
    now: new Date(),
  });
  console.log("[send] Claimed %s sendable jobs", sendable.length);

  const results: Array<Record<string, unknown>> = [];
  for (const job of sendable) {
    await processEmailJob(prisma, {
      workerId: `${workerId}-send`,
      job,
      transport,
      fromAddress,
    });
    const updated = await prisma.emailJob.findUniqueOrThrow({ where: { id: job.id } });
    results.push({
      id: updated.id,
      to: updated.toEmail,
      subject: updated.subject,
      status: updated.status,
      lastError: updated.lastError,
      sentAt: updated.sentAt,
    });
    console.log("[send] job", results[results.length - 1]);
  }

  const tick2 = await runJobsTick(prisma, {
    workerId: `${workerId}-2`,
    transport,
    fromAddress,
    now: new Date(),
    claimLimit: 50,
  });
  console.log("[tick2] Result:", tick2);

  const jobs = await prisma.emailJob.findMany({
    select: {
      id: true,
      toEmail: true,
      subject: true,
      status: true,
      lastError: true,
      sentAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const summary = {
    clients: CLIENTS.map((c) => c.email),
    fixtures: {
      overdueCycleA: fixtures.cycleA.id,
      overdueCycleB: fixtures.cycleB.id,
      subscriptionId: fixtures.subscription.id,
    },
    sendResults: results,
    jobs,
    notifications: await prisma.notification.count(),
    overdueCycles: await prisma.maintenanceBillingCycle.count({
      where: { status: "OVERDUE" },
    }),
  };

  console.log("\n=== QA SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));

  for (const email of targets) {
    const sentOk = jobs.some(
      (j) => j.status === "SENT" && j.toEmail.toLowerCase() === email,
    );
    if (!sentOk) {
      throw new Error(`Overdue mail to ${email} was not SENT`);
    }
  }

  console.log("\n[ok] Overdue approval → SMTP send verified for both client inboxes.");
}

main()
  .catch((error) => {
    console.error("[fail]", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
