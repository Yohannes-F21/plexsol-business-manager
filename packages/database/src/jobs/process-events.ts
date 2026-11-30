import { Prisma, type PrismaClient, type ScheduledEvent } from "@prisma/client";
import { DEFAULT_EMAIL_MAX_ATTEMPTS, TEMPLATE_KEYS } from "./constants.js";
import { revalidateScheduledEvent } from "./eligibility.js";
import { writeJobLog } from "./logs.js";
import { renderTemplate } from "./templates.js";
import { createNotificationForAdmins } from "./notifications.js";

type Db = PrismaClient;

function templateKeyFor(type: ScheduledEvent["type"]): string {
  switch (type) {
    case "SUBSCRIPTION_REMINDER":
      return TEMPLATE_KEYS.subscriptionReminder;
    case "MAINTENANCE_DUE_REMINDER":
      return TEMPLATE_KEYS.maintenanceDue;
    case "OVERDUE_PAYMENT_EMAIL":
      return TEMPLATE_KEYS.overduePayment;
    default:
      return TEMPLATE_KEYS.subscriptionReminder;
  }
}

async function maxAttempts(db: Db): Promise<number> {
  const setting = await db.setting.findUnique({
    where: { key: "email_max_attempts" },
  });
  return typeof setting?.value === "number"
    ? setting.value
    : DEFAULT_EMAIL_MAX_ATTEMPTS;
}

function recipientsFor(
  eligibility: Extract<
    Awaited<ReturnType<typeof revalidateScheduledEvent>>,
    { ok: true }
  >,
): string[] {
  if (eligibility.toEmails && eligibility.toEmails.length > 0) {
    return eligibility.toEmails;
  }
  return [eligibility.toEmail];
}

/**
 * Process a claimed scheduled event: revalidate, then create email job(s).
 * Overdue emails are created as AWAITING_APPROVAL and never sent automatically.
 * Subscription reminders fan out to the default ops inbox + every active admin.
 */
export async function processScheduledEvent(
  db: Db,
  input: { workerId: string; event: ScheduledEvent },
): Promise<void> {
  const { event, workerId } = input;
  const eligibility = await revalidateScheduledEvent(db, event);

  if (!eligibility.ok) {
    await db.scheduledEvent.update({
      where: { id: event.id },
      data: {
        status: "CANCELLED",
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
        lastError: eligibility.reason,
      },
    });
    await writeJobLog(db, {
      workerId,
      jobKind: "ScheduledEvent",
      jobId: event.id,
      action: "CANCELLED_INELIGIBLE",
      message: eligibility.reason,
    });
    return;
  }

  const template = await db.emailTemplate.findUnique({
    where: { key: templateKeyFor(event.type) },
  });
  if (!template) {
    await db.scheduledEvent.update({
      where: { id: event.id },
      data: {
        status: "FAILED",
        lastError: `Missing email template for ${event.type}`,
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
      },
    });
    return;
  }

  const subject = renderTemplate(template.subject, eligibility.vars);
  const bodyHtml = renderTemplate(template.bodyHtml, eligibility.vars);
  const bodyText = template.bodyText
    ? renderTemplate(template.bodyText, eligibility.vars)
    : null;

  const requiresApproval =
    event.requiresApproval || event.type === "OVERDUE_PAYMENT_EMAIL";
  const emailStatus = requiresApproval ? "AWAITING_APPROVAL" : "PENDING";
  const recipients = recipientsFor(eligibility);
  const attempts = await maxAttempts(db);
  const baseKey = event.idempotencyKey ?? event.id;

  const createdJobIds: string[] = [];
  let duplicateHits = 0;

  try {
    for (const toEmail of recipients) {
      const idempotencyKey =
        recipients.length > 1
          ? `email:${baseKey}:${toEmail}`
          : `email:${baseKey}`;
      try {
        const job = await db.emailJob.create({
          data: {
            templateId: template.id,
            scheduledEventId: event.id,
            toEmail,
            subject,
            bodyHtml,
            bodyText,
            status: emailStatus,
            maxAttempts: attempts,
            idempotencyKey,
          },
        });
        createdJobIds.push(job.id);

        if (requiresApproval) {
          await createNotificationForAdmins(db, {
            type: "ACTION_REQUIRED",
            title: "Overdue email awaiting approval",
            body: `${eligibility.vars.project_name ?? "A client"} has an overdue payment email draft ready for review.`,
            entityType: "EmailJob",
            entityId: job.id,
          });
        }
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          duplicateHits += 1;
          continue;
        }
        throw error;
      }
    }

    if (createdJobIds.length === 0 && duplicateHits > 0) {
      await db.scheduledEvent.update({
        where: { id: event.id },
        data: {
          status: "COMPLETED",
          claimedBy: null,
          claimedAt: null,
          leaseExpiresAt: null,
          lastError: "Email job already existed (idempotent)",
        },
      });
      return;
    }

    if (createdJobIds.length === 0) {
      throw new Error("No email jobs were created for eligible recipients");
    }

    await db.scheduledEvent.update({
      where: { id: event.id },
      data: {
        status: requiresApproval ? "AWAITING_APPROVAL" : "COMPLETED",
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
        lastError: null,
      },
    });

    await writeJobLog(db, {
      workerId,
      jobKind: "ScheduledEvent",
      jobId: event.id,
      action: requiresApproval ? "DRAFT_EMAIL_CREATED" : "EMAIL_ENQUEUED",
      message: `Created ${createdJobIds.length} email job(s)`,
      detail: {
        emailJobIds: createdJobIds,
        recipients,
        status: emailStatus,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      await db.scheduledEvent.update({
        where: { id: event.id },
        data: {
          status: "COMPLETED",
          claimedBy: null,
          claimedAt: null,
          leaseExpiresAt: null,
          lastError: "Email job already existed (idempotent)",
        },
      });
      return;
    }

    const message = error instanceof Error ? error.message : "Process failed";
    const nextAttempts = event.attemptCount + 1;
    const failed = nextAttempts >= event.maxAttempts;
    await db.scheduledEvent.update({
      where: { id: event.id },
      data: {
        status: failed ? "FAILED" : "PENDING",
        attemptCount: nextAttempts,
        lastError: message,
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
      },
    });
    await writeJobLog(db, {
      workerId,
      jobKind: "ScheduledEvent",
      jobId: event.id,
      action: failed ? "FAILED" : "RETRY_SCHEDULED",
      message,
    });
  }
}
