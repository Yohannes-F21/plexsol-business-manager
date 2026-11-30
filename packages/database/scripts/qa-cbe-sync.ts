/**
 * pnpm --filter @plexsol/database exec tsx scripts/qa-cbe-sync.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { PrismaClient, syncCbeUsdEtbRates } from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

const prisma = new PrismaClient();

async function main() {
  const result = await syncCbeUsdEtbRates(prisma, { maxFetches: 5 });
  console.log(JSON.stringify(result, null, 2));
  const latest = await prisma.exchangeRate.findMany({
    where: { source: "cbe", fromCurrencyCode: "USD", toCurrencyCode: "ETB" },
    orderBy: { effectiveAt: "desc" },
    take: 5,
  });
  console.log(
    "[latest]",
    latest.map((row) => ({
      date: row.effectiveAt.toISOString().slice(0, 10),
      rate: row.rate.toString(),
    })),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
