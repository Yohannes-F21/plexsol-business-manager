import type { EmailJob, Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Edit an overdue email draft while it is still AWAITING_APPROVAL.
 * Does not send — Approve & Send remains a separate admin action.
 */
export async function updateEmailJobDraft(
  db: Db,
  input: {
    emailJobId: string;
    actorUserId: string;
    toEmail?: string;
    subject?: string;
    bodyHtml?: string;
    bodyText?: string | null;
  },
): Promise<EmailJob> {
  const job = await db.emailJob.findUnique({
    where: { id: input.emailJobId },
  });
  if (!job) {
    throw new Error("Email job not found");
  }
  if (job.status !== "AWAITING_APPROVAL") {
    throw new Error(
      `Email draft cannot be edited from status ${job.status}`,
    );
  }

  const nextBodyHtml = input.bodyHtml ?? job.bodyHtml;
  const nextBodyText =
    input.bodyText !== undefined
      ? input.bodyText
      : input.bodyHtml !== undefined
        ? htmlToPlainText(input.bodyHtml)
        : job.bodyText;

  const data: Prisma.EmailJobUpdateInput = {
    ...(input.toEmail !== undefined ? { toEmail: input.toEmail } : {}),
    ...(input.subject !== undefined ? { subject: input.subject } : {}),
    ...(input.bodyHtml !== undefined ? { bodyHtml: nextBodyHtml } : {}),
    ...(input.bodyText !== undefined || input.bodyHtml !== undefined
      ? { bodyText: nextBodyText }
      : {}),
  };

  const updated = await db.emailJob.update({
    where: { id: job.id },
    data,
  });

  await db.auditLog.create({
    data: {
      actorUserId: input.actorUserId,
      action: "UPDATE",
      entityType: "EmailJob",
      entityId: job.id,
      before: {
        toEmail: job.toEmail,
        subject: job.subject,
        bodyHtml: job.bodyHtml,
        bodyText: job.bodyText,
      },
      after: {
        toEmail: updated.toEmail,
        subject: updated.subject,
        bodyHtml: updated.bodyHtml,
        bodyText: updated.bodyText,
      },
      reason: "Administrator edited overdue email draft",
    },
  });

  return updated;
}
