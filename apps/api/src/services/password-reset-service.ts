import { createHash, randomBytes } from "node:crypto";
import {
  PASSWORD_RESET_TTL_MS,
  TEMPLATE_KEYS,
  createEmailTransport,
  prisma,
  renderTemplate,
} from "@plexsol/database";
import type { ApiEnv } from "@plexsol/shared";
import { hashPassword } from "../lib/password.js";

const GENERIC_FORGOT_MESSAGE =
  "If an account exists for that email, a reset link has been sent.";

function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createResetToken(): string {
  return randomBytes(32).toString("base64url");
}

function webOrigin(env: ApiEnv): string {
  // Always use APP_WEB_URL for email links so production can set the public host.
  return env.APP_WEB_URL.replace(/\/$/, "");
}

export async function requestPasswordReset(input: {
  email: string;
  env: ApiEnv;
}): Promise<{ message: string }> {
  const email = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  // Always return the same message (no email enumeration).
  if (!user || !user.isActive) {
    return { message: GENERIC_FORGOT_MESSAGE };
  }

  // Invalidate outstanding unused tokens for this user.
  await prisma.passwordResetToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: new Date() },
  });

  const rawToken = createResetToken();
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
  const expiresInMinutes = Math.round(PASSWORD_RESET_TTL_MS / 60_000);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  const resetUrl = `${webOrigin(input.env)}/reset-password?token=${encodeURIComponent(rawToken)}`;

  const template = await prisma.emailTemplate.findUnique({
    where: { key: TEMPLATE_KEYS.passwordReset },
  });

  const vars = {
    user_name: user.name,
    user_email: user.email,
    reset_url: resetUrl,
    expires_in_minutes: String(expiresInMinutes),
  };

  const subject = template
    ? renderTemplate(template.subject, vars)
    : "Reset your Plexsol Business Manager password";
  const html = template
    ? renderTemplate(template.bodyHtml, vars)
    : `<p>Reset your password: <a href="${resetUrl}">${resetUrl}</a></p>`;
  const text = template?.bodyText
    ? renderTemplate(template.bodyText, vars)
    : `Reset your password: ${resetUrl}`;

  const transport = createEmailTransport({
    smtpHost: input.env.SMTP_HOST || undefined,
    smtpPort: input.env.SMTP_PORT,
    smtpUser: input.env.SMTP_USER || undefined,
    smtpPassword: input.env.SMTP_PASSWORD || undefined,
  });

  const result = await transport.send({
    to: user.email,
    subject,
    html,
    text,
    from: input.env.EMAIL_FROM,
    idempotencyKey: `password-reset:${tokenHash}`,
  });

  if (!result.ok) {
    // Mark token used so a failed send cannot leave a dangling valid link.
    await prisma.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    throw new Error(result.errorMessage ?? "Failed to send password reset email");
  }

  return { message: GENERIC_FORGOT_MESSAGE };
}

export async function resetPasswordWithToken(input: {
  token: string;
  password: string;
}): Promise<{ message: string }> {
  const tokenHash = hashResetToken(input.token.trim());
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (
    !record ||
    record.usedAt ||
    record.expiresAt.getTime() <= Date.now() ||
    !record.user.isActive
  ) {
    throw new PasswordResetError(
      "This reset link is invalid or has expired. Please request a new one.",
    );
  }

  const passwordHash = await hashPassword(input.password);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash },
    });
    await tx.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });
    // Invalidate any other outstanding reset tokens.
    await tx.passwordResetToken.updateMany({
      where: { userId: record.userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    // Force re-login everywhere.
    await tx.session.deleteMany({ where: { userId: record.userId } });
  });

  return {
    message: "Your password has been updated. You can sign in with the new password.",
  };
}

export class PasswordResetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordResetError";
  }
}
