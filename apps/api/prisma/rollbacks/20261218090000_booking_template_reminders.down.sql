-- Rollback of migrations/20261218090000_booking_template_reminders. Run by hand (deploy the code from before first):
--   npx prisma db execute --file prisma/rollbacks/20261218090000_booking_template_reminders.down.sql --schema prisma/schema.prisma
-- Reminders made by the update stay as ordinary reminders; Overdue ones become Cancelled.

DROP INDEX IF EXISTS "reminders_template_booking_template_key";
DROP INDEX IF EXISTS "reminders_auto_status_idx";

-- Remove the OVERDUE status.
UPDATE "reminders" SET "status" = 'CANCELLED', "error" = 'Overdue reminders were removed' WHERE "status" = 'OVERDUE';
ALTER TYPE "ReminderStatus" RENAME TO "ReminderStatus_old";
CREATE TYPE "ReminderStatus" AS ENUM ('SCHEDULED', 'SENDING', 'READY', 'SENT', 'FAILED', 'CANCELLED', 'PAUSED');
ALTER TABLE "reminders" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "reminders" ALTER COLUMN "status" TYPE "ReminderStatus" USING "status"::text::"ReminderStatus";
ALTER TABLE "reminders" ALTER COLUMN "status" SET DEFAULT 'SCHEDULED';
DROP TYPE "ReminderStatus_old";
CREATE INDEX "reminders_auto_status_idx" ON "reminders"("status") WHERE "source" = 'auto';

DELETE FROM "platform_settings" WHERE "key" = 'backfill_booking_reminders_v1';
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261218090000_booking_template_reminders';
