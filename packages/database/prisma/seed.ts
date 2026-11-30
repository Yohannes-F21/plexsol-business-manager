import path from "node:path";
import { fileURLToPath } from "node:url";
import { hash } from "@node-rs/argon2";
import { config as loadEnv } from "dotenv";
import { PrismaClient } from "@prisma/client";

const rootEnv = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);
loadEnv({ path: rootEnv });
loadEnv();

const prisma = new PrismaClient();

/**
 * Development reference seed only — currencies, methods, categories, templates,
 * settings, and a bootstrap admin. No sample clients/payments/projects.
 */
async function seed() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DB_SEED !== "true") {
    throw new Error(
      "Refusing to seed production without ALLOW_DB_SEED=true. " +
        "This seed is for development reference data only.",
    );
  }

  console.log("[seed] Upserting currencies…");
  await prisma.currency.upsert({
    where: { code: "ETB" },
    update: { name: "Ethiopian Birr", symbol: "Br", isReporting: true, isActive: true },
    create: {
      code: "ETB",
      name: "Ethiopian Birr",
      symbol: "Br",
      decimalPlaces: 2,
      isReporting: true,
      isActive: true,
    },
  });
  await prisma.currency.upsert({
    where: { code: "USD" },
    update: { name: "US Dollar", symbol: "$", isActive: true },
    create: {
      code: "USD",
      name: "US Dollar",
      symbol: "$",
      decimalPlaces: 2,
      isActive: true,
    },
  });
  await prisma.currency.upsert({
    where: { code: "EUR" },
    update: { name: "Euro", symbol: "€", isActive: true },
    create: {
      code: "EUR",
      name: "Euro",
      symbol: "€",
      decimalPlaces: 2,
      isActive: true,
    },
  });

  console.log("[seed] Ensuring historical exchange rate rows…");
  const rateEffective = new Date("2026-01-01T00:00:00.000Z");
  await prisma.exchangeRate.upsert({
    where: {
      fromCurrencyCode_toCurrencyCode_effectiveAt: {
        fromCurrencyCode: "USD",
        toCurrencyCode: "ETB",
        effectiveAt: rateEffective,
      },
    },
    update: {},
    create: {
      fromCurrencyCode: "USD",
      toCurrencyCode: "ETB",
      rate: "56.50000000",
      effectiveAt: rateEffective,
      source: "seed",
    },
  });
  await prisma.exchangeRate.upsert({
    where: {
      fromCurrencyCode_toCurrencyCode_effectiveAt: {
        fromCurrencyCode: "EUR",
        toCurrencyCode: "ETB",
        effectiveAt: rateEffective,
      },
    },
    update: {},
    create: {
      fromCurrencyCode: "EUR",
      toCurrencyCode: "ETB",
      rate: "61.20000000",
      effectiveAt: rateEffective,
      source: "seed",
    },
  });

  console.log("[seed] Upserting payment methods…");
  for (const method of [
    { name: "Bank Transfer", type: "BANK_TRANSFER" as const },
    { name: "Cash", type: "CASH" as const },
    { name: "Card", type: "CARD" as const },
    { name: "Mobile Money", type: "MOBILE_MONEY" as const },
  ]) {
    await prisma.paymentMethod.upsert({
      where: { name: method.name },
      update: { type: method.type, isActive: true },
      create: method,
    });
  }

  console.log("[seed] Upserting expense categories…");
  const expenseCategories = [
    {
      slug: "subscription_renewal",
      name: "Subscription Renewal",
      description: "System category for subscription renewal expenses",
      isSystem: true,
    },
    {
      slug: "general",
      name: "General",
      description: "General operating expenses",
      isSystem: false,
    },
    {
      slug: "software",
      name: "Software",
      description: "Software and tooling (non-renewal)",
      isSystem: false,
    },
  ];
  for (const category of expenseCategories) {
    await prisma.expenseCategory.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        description: category.description,
        isSystem: category.isSystem,
      },
      create: category,
    });
  }

  console.log("[seed] Upserting subscription categories…");
  for (const category of [
    {
      slug: "productivity",
      name: "Productivity",
      description: "Office and productivity tools",
    },
    {
      slug: "design",
      name: "Design",
      description: "Design and creative tools",
    },
    {
      slug: "development",
      name: "Development",
      description: "Developer tools and platforms",
    },
    {
      slug: "infrastructure",
      name: "Infrastructure",
      description: "Hosting, cloud, and infrastructure",
    },
  ]) {
    await prisma.subscriptionCategory.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        description: category.description,
      },
      create: category,
    });
  }

  console.log("[seed] Upserting email templates…");
  const templates = [
    {
      key: "subscription_reminder",
      subject: "Action required: subscription renewal — {{subscription_name}}",
      bodyHtml:
        "<p>Dear Administrator,</p>" +
        "<p>This notice is to advise that the following company subscription is approaching " +
        "renewal and requires your attention.</p>" +
        "<p>" +
        "<strong>Subscription:</strong> {{subscription_name}}<br/>" +
        "<strong>Vendor:</strong> {{vendor}}<br/>" +
        "<strong>Expiration date:</strong> {{expiration_date}}" +
        "</p>" +
        "<p>Kindly review the subscription record, confirm whether renewal is required, and " +
        "complete any necessary payment or cancellation steps before the expiration date to " +
        "avoid service interruption.</p>" +
        "<p>This message was generated automatically by Plexsol Business Manager.</p>" +
        "<p>Yours faithfully,<br/>Plexsol Technologies<br/>Operations</p>",
      bodyText:
        "Dear Administrator,\n\n" +
        "This notice is to advise that the following company subscription is approaching renewal " +
        "and requires your attention.\n\n" +
        "Subscription: {{subscription_name}}\n" +
        "Vendor: {{vendor}}\n" +
        "Expiration date: {{expiration_date}}\n\n" +
        "Kindly review the subscription record, confirm whether renewal is required, and complete " +
        "any necessary payment or cancellation steps before the expiration date to avoid service " +
        "interruption.\n\n" +
        "This message was generated automatically by Plexsol Business Manager.\n\n" +
        "Yours faithfully,\nPlexsol Technologies\nOperations",
      description: "Subscription expiration reminder (before, on day, or after)",
    },
    {
      key: "maintenance_due_reminder",
      subject: "Maintenance fee payment notice — {{project_name}}",
      bodyHtml:
        "<p>Dear {{client_name}},</p>" +
        "<p>We hope this message finds you well. We are writing to remind you that the " +
        "maintenance fee for the project referenced below will fall due shortly.</p>" +
        "<p>" +
        "<strong>Project:</strong> {{project_name}}<br/>" +
        "<strong>Due date:</strong> {{due_date}}<br/>" +
        "<strong>Invoice amount:</strong> {{amount}} {{currency_code}}<br/>" +
        "<strong>Outstanding balance:</strong> {{outstanding}} {{currency_code}}" +
        "</p>" +
        "<p>We kindly request that payment of the outstanding balance be arranged on or before " +
        "the due date.</p>" +
        "<p><strong>Payment instructions</strong><br/>{{payment_instructions}}</p>" +
        "<p>Should you have already settled this amount, please disregard this notice or contact " +
        "us with proof of payment so that our records may be updated.</p>" +
        "<p>We appreciate your continued partnership and thank you for your prompt attention to " +
        "this matter.</p>" +
        "<p>Yours sincerely,<br/>Plexsol Technologies<br/>Accounts Receivable</p>",
      bodyText:
        "Dear {{client_name}},\n\n" +
        "We hope this message finds you well. We are writing to remind you that the maintenance " +
        "fee for the project referenced below will fall due shortly.\n\n" +
        "Project: {{project_name}}\n" +
        "Due date: {{due_date}}\n" +
        "Invoice amount: {{amount}} {{currency_code}}\n" +
        "Outstanding balance: {{outstanding}} {{currency_code}}\n\n" +
        "We kindly request that payment of the outstanding balance be arranged on or before the " +
        "due date.\n\n" +
        "Payment instructions\n{{payment_instructions}}\n\n" +
        "Should you have already settled this amount, please disregard this notice or contact us " +
        "with proof of payment so that our records may be updated.\n\n" +
        "We appreciate your continued partnership and thank you for your prompt attention to " +
        "this matter.\n\n" +
        "Yours sincerely,\nPlexsol Technologies\nAccounts Receivable",
      description: "Automatic email one day before due date when balance remains",
    },
    {
      key: "password_reset",
      subject: "Reset your Plexsol Business Manager password",
      bodyHtml:
        "<p>Dear {{user_name}},</p>" +
        "<p>We received a request to reset the password for your Plexsol Business Manager account " +
        "({{user_email}}).</p>" +
        "<p>Please use the secure link below to choose a new password. This link will expire in " +
        "<strong>{{expires_in_minutes}} minutes</strong> and may be used only once.</p>" +
        "<p><a href=\"{{reset_url}}\">Reset your password</a></p>" +
        "<p>If the button above does not work, copy and paste this address into your browser:</p>" +
        "<p>{{reset_url}}</p>" +
        "<p>If you did not request a password reset, you may safely ignore this message. Your " +
        "current password will remain unchanged.</p>" +
        "<p>Yours faithfully,<br/>Plexsol Technologies<br/>Operations</p>",
      bodyText:
        "Dear {{user_name}},\n\n" +
        "We received a request to reset the password for your Plexsol Business Manager account " +
        "({{user_email}}).\n\n" +
        "Open this link to choose a new password (expires in {{expires_in_minutes}} minutes, " +
        "one-time use):\n{{reset_url}}\n\n" +
        "If you did not request a password reset, you may safely ignore this message.\n\n" +
        "Yours faithfully,\nPlexsol Technologies\nOperations",
      description: "Password reset link for active application users",
    },
    {
      key: "overdue_payment",
      subject: "Overdue account notice — {{project_name}}",
      bodyHtml:
        "<p>Dear {{client_name}},</p>" +
        "<p>We write regarding an outstanding maintenance balance on your account. According to " +
        "our records, payment for the project below remains unpaid past the agreed due date.</p>" +
        "<p>" +
        "<strong>Project:</strong> {{project_name}}<br/>" +
        "<strong>Original due date:</strong> {{due_date}}<br/>" +
        "<strong>Outstanding balance:</strong> {{outstanding}} {{currency_code}}" +
        "</p>" +
        "<p>We respectfully request that the outstanding amount be settled at your earliest " +
        "convenience to keep the maintenance agreement in good standing.</p>" +
        "<p><strong>Payment instructions</strong><br/>{{payment_instructions}}</p>" +
        "<p>If payment has already been made, please accept our apologies and forward the " +
        "remittance advice so we may reconcile your account without delay. If you wish to discuss " +
        "a payment arrangement, we will be glad to assist.</p>" +
        "<p>Thank you for your immediate attention to this matter.</p>" +
        "<p>Yours sincerely,<br/>Plexsol Technologies<br/>Accounts Receivable</p>",
      bodyText:
        "Dear {{client_name}},\n\n" +
        "We write regarding an outstanding maintenance balance on your account. According to our " +
        "records, payment for the project below remains unpaid past the agreed due date.\n\n" +
        "Project: {{project_name}}\n" +
        "Original due date: {{due_date}}\n" +
        "Outstanding balance: {{outstanding}} {{currency_code}}\n\n" +
        "We respectfully request that the outstanding amount be settled at your earliest " +
        "convenience to keep the maintenance agreement in good standing.\n\n" +
        "Payment instructions\n{{payment_instructions}}\n\n" +
        "If payment has already been made, please accept our apologies and forward the remittance " +
        "advice so we may reconcile your account without delay. If you wish to discuss a payment " +
        "arrangement, we will be glad to assist.\n\n" +
        "Thank you for your immediate attention to this matter.\n\n" +
        "Yours sincerely,\nPlexsol Technologies\nAccounts Receivable",
      description: "Draft only — requires administrator approval before send",
    },
  ];
  for (const template of templates) {
    await prisma.emailTemplate.upsert({
      where: { key: template.key },
      update: {
        subject: template.subject,
        bodyHtml: template.bodyHtml,
        bodyText: template.bodyText,
        description: template.description,
      },
      create: template,
    });
  }

  console.log("[seed] Upserting settings…");
  await prisma.setting.upsert({
    where: { key: "reporting_currency" },
    update: { value: "ETB" },
    create: {
      key: "reporting_currency",
      value: "ETB",
      description: "Currency used for financial reporting",
    },
  });
  await prisma.setting.upsert({
    where: { key: "subscription_reminder_days" },
    update: { value: [30, 7, 3, 1, 0] },
    create: {
      key: "subscription_reminder_days",
      value: [30, 7, 3, 1, 0],
      description:
        "Default reminder offsets in days before expiration (0 = on expiration day)",
    },
  });
  await prisma.setting.upsert({
    where: { key: "subscription_reminder_after_expiration_days" },
    update: { value: [-1, -7] },
    create: {
      key: "subscription_reminder_after_expiration_days",
      value: [-1, -7],
      description:
        "Configurable post-expiration reminder offsets (negative days relative to expiration)",
    },
  });
  await prisma.setting.upsert({
    where: { key: "email_max_attempts" },
    update: { value: 3 },
    create: {
      key: "email_max_attempts",
      value: 3,
      description: "Max delivery attempts including the first send",
    },
  });
  await prisma.setting.upsert({
    where: { key: "payment_instructions" },
    update: {
      value:
        "Kindly transfer the outstanding balance to the bank account on file with Plexsol Technologies. Please include the project name as the payment reference so that your remittance can be allocated promptly.",
    },
    create: {
      key: "payment_instructions",
      value:
        "Kindly transfer the outstanding balance to the bank account on file with Plexsol Technologies. Please include the project name as the payment reference so that your remittance can be allocated promptly.",
      description: "Reusable payment instructions inserted into billing emails",
    },
  });

  console.log("[seed] Upserting bootstrap admin user…");
  const adminPassword =
    process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe-Plexsol-Admin-1!";
  // @node-rs/argon2 defaults to Argon2id.
  const passwordHash = await hash(adminPassword, {
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  await prisma.user.upsert({
    where: { email: "admin@plexsol.com" },
    update: {
      name: "Admin",
      role: "ADMIN",
      isActive: true,
      passwordHash,
    },
    create: {
      email: "admin@plexsol.com",
      name: "Admin",
      role: "ADMIN",
      passwordHash,
      isActive: true,
    },
  });

  console.log("[seed] Done (reference data only).");
  if (!process.env.SEED_ADMIN_PASSWORD) {
    console.log(
      "[seed] Admin password set from default SEED_ADMIN_PASSWORD fallback. Set SEED_ADMIN_PASSWORD in .env for a custom value.",
    );
  }
}

seed()
  .catch((error: unknown) => {
    console.error("[seed] Failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
