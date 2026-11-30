import type { Prisma, PrismaClient } from "@prisma/client";
import { DEFAULT_SUBSCRIPTION_REMINDER_EMAIL } from "./constants.js";

type Db = PrismaClient | Prisma.TransactionClient;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Subscription reminders go to the ops default inbox plus every active admin.
 * Returns deduped, lowercased addresses (stable: default first, then admins by email).
 */
export async function resolveSubscriptionReminderRecipients(
  db: Db,
): Promise<string[]> {
  const admins = await db.user.findMany({
    where: { role: "ADMIN", isActive: true },
    select: { email: true },
    orderBy: { email: "asc" },
  });

  const seen = new Set<string>();
  const recipients: string[] = [];

  const push = (raw: string | null | undefined) => {
    if (!raw?.trim()) return;
    const email = normalizeEmail(raw);
    if (seen.has(email)) return;
    seen.add(email);
    recipients.push(email);
  };

  push(DEFAULT_SUBSCRIPTION_REMINDER_EMAIL);
  for (const admin of admins) {
    push(admin.email);
  }

  return recipients;
}
