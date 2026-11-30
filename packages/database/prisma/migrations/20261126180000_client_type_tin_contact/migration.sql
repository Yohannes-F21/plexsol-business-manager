-- CreateEnum
CREATE TYPE "ClientType" AS ENUM ('INDIVIDUAL', 'COMPANY');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN "client_type" "ClientType" NOT NULL DEFAULT 'INDIVIDUAL';
ALTER TABLE "clients" ADD COLUMN "tin_number" TEXT;
ALTER TABLE "clients" ADD COLUMN "contact_person" TEXT;

-- Existing rows that had a company name become COMPANY clients.
UPDATE "clients"
SET "client_type" = 'COMPANY'
WHERE "company" IS NOT NULL AND btrim("company") <> '';

-- DropTable column
ALTER TABLE "clients" DROP COLUMN "company";

-- CreateIndex
CREATE INDEX "clients_client_type_idx" ON "clients"("client_type");
