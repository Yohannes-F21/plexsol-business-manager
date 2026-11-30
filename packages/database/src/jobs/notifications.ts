import type { NotificationType, Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export async function createNotificationForAdmins(
  db: Db,
  input: {
    type: NotificationType;
    title: string;
    body: string;
    entityType?: string;
    entityId?: string;
  },
) {
  const admins = await db.user.findMany({
    where: { role: "ADMIN", isActive: true },
    select: { id: true },
  });

  if (!admins.length) return;

  await db.notification.createMany({
    data: admins.map((admin) => ({
      userId: admin.id,
      type: input.type,
      title: input.title,
      body: input.body,
      entityType: input.entityType,
      entityId: input.entityId,
    })),
  });
}

export async function createNotification(
  db: Db,
  input: {
    userId?: string | null;
    type?: NotificationType;
    title: string;
    body: string;
    entityType?: string;
    entityId?: string;
  },
) {
  return db.notification.create({
    data: {
      userId: input.userId ?? null,
      type: input.type ?? "INFO",
      title: input.title,
      body: input.body,
      entityType: input.entityType,
      entityId: input.entityId,
    },
  });
}

/**
 * Remove entity-linked alerts so inbox does not keep stale action items (DEF-FS-10).
 * Marking read alone was not enough — the inbox still listed historical rows.
 */
export async function markNotificationsReadForEntity(
  db: Db,
  input: { entityType: string; entityId: string },
) {
  await db.notification.deleteMany({
    where: {
      entityType: input.entityType,
      entityId: input.entityId,
    },
  });
}

/**
 * Drop "Overdue email awaiting approval" alerts whose draft is gone or no longer
 * AWAITING_APPROVAL (cancelled, approved, sent, etc.).
 */
export async function purgeStaleEmailApprovalNotifications(
  db: Db,
  input?: { userId?: string },
) {
  const openDrafts = await db.emailJob.findMany({
    where: { status: "AWAITING_APPROVAL" },
    select: { id: true },
  });
  const openIds = openDrafts.map((job) => job.id);

  const userScope =
    input?.userId !== undefined
      ? { OR: [{ userId: input.userId }, { userId: null }] }
      : {};

  await db.notification.deleteMany({
    where: {
      ...userScope,
      entityType: "EmailJob",
      type: "ACTION_REQUIRED",
      ...(openIds.length > 0
        ? {
            OR: [{ entityId: null }, { entityId: { notIn: openIds } }],
          }
        : {}),
    },
  });
}
