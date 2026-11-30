import { hash } from "@node-rs/argon2";
import type { Prisma, PrismaClient, User, UserRole } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export type CreateAdminInput = {
  email: string;
  name: string;
  password: string;
  role?: UserRole;
};

export type CreateAdminResult = {
  user: User;
  created: boolean;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function hashPassword(password: string): Promise<string> {
  return hash(password, {
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
}

/**
 * Create or update an application user (default role ADMIN).
 * Use for bootstrap / ops registration — there is no public self-signup.
 */
export async function createAdminUser(
  db: Db,
  input: CreateAdminInput,
): Promise<CreateAdminResult> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  const password = input.password;
  const role = input.role ?? "ADMIN";

  if (!email || !email.includes("@")) {
    throw new Error("A valid email is required");
  }
  if (!name) {
    throw new Error("Name is required");
  }
  if (password.length < 10) {
    throw new Error("Password must be at least 10 characters");
  }
  if (role !== "ADMIN" && role !== "STAFF") {
    throw new Error("Role must be ADMIN or STAFF");
  }

  const passwordHash = await hashPassword(password);
  const existing = await db.user.findUnique({ where: { email } });

  if (existing) {
    const user = await db.user.update({
      where: { id: existing.id },
      data: {
        name,
        role,
        isActive: true,
        passwordHash,
      },
    });
    return { user, created: false };
  }

  const user = await db.user.create({
    data: {
      email,
      name,
      role,
      isActive: true,
      passwordHash,
    },
  });
  return { user, created: true };
}
