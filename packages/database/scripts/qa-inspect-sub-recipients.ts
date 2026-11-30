import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import {
  PrismaClient,
  resolveSubscriptionReminderRecipients,
} from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    select: {
      email: true,
      name: true,
      role: true,
      isActive: true,
    },
    orderBy: [{ role: "asc" }, { email: "asc" }],
  });
  console.log("[users]", users);

  const recipients = await resolveSubscriptionReminderRecipients(prisma);
  console.log("[resolved recipients]", recipients);

  const recent = await prisma.emailJob.findMany({
    where: {
      subject: { contains: "subscription renewal" },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      toEmail: true,
      status: true,
      subject: true,
      createdAt: true,
      sentAt: true,
      lastError: true,
    },
  });
  console.log("[recent subscription jobs]", recent);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
