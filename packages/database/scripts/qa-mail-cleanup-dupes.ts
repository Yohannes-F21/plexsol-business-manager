import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { PrismaClient } from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

async function main() {
  const cancelled = await prisma.emailJob.updateMany({
    where: { status: "AWAITING_APPROVAL" },
    data: {
      status: "CANCELLED",
      lastError: "QA cleanup — duplicate draft after successful SMTP send",
    },
  });
  const notes = await prisma.notification.deleteMany({
    where: { type: "ACTION_REQUIRED" },
  });
  const clients = await prisma.client.findMany({
    select: { name: true, email: true },
    orderBy: { name: "asc" },
  });
  const sent = await prisma.emailJob.findMany({
    where: { status: "SENT" },
    select: { toEmail: true, subject: true, sentAt: true },
    orderBy: { sentAt: "asc" },
  });
  console.log({ cancelled: cancelled.count, notificationsRemoved: notes.count, clients, sent });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
