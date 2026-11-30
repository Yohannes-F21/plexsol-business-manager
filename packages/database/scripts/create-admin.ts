/**
 * Register (or update) an application user.
 *
 * Usage:
 *   pnpm --filter @plexsol/database create-admin -- --email=ops@example.com --name="Ops Admin" --password="YourSecurePass1"
 *   pnpm --filter @plexsol/database create-admin -- --email=staff@example.com --name="Staff" --password="YourSecurePass1" --role=STAFF
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { PrismaClient, createAdminUser } from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(root, ".env") });

function argValue(flag: string): string | undefined {
  const prefix = `${flag}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  if (hit) return hit.slice(prefix.length);
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith("-")) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const email = argValue("--email");
  const name = argValue("--name");
  const password = argValue("--password");
  const roleRaw = (argValue("--role") ?? "ADMIN").toUpperCase();

  if (!email || !name || !password) {
    console.error(
      "Usage: create-admin --email=user@example.com --name=\"Full Name\" --password=\"AtLeast10Chars\" [--role=ADMIN|STAFF]",
    );
    process.exitCode = 1;
    return;
  }

  if (roleRaw !== "ADMIN" && roleRaw !== "STAFF") {
    console.error("Role must be ADMIN or STAFF");
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  try {
    const result = await createAdminUser(prisma, {
      email,
      name,
      password,
      role: roleRaw,
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          created: result.created,
          id: result.user.id,
          email: result.user.email,
          name: result.user.name,
          role: result.user.role,
          isActive: result.user.isActive,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("[create-admin] Failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
