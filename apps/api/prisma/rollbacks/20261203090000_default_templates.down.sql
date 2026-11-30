-- Rollback of migrations/20261203090000_default_templates. Run by hand (turn DEFAULT_TEMPLATES_ENABLED off first):
--   npx prisma db execute --file prisma/rollbacks/20261203090000_default_templates.down.sql --schema prisma/schema.prisma
-- Reminders already made stay (as ordinary reminders); paused ones become Cancelled.

DROP INDEX IF EXISTS "reminders_auto_status_idx";
DROP INDEX IF EXISTS "reminders_auto_booking_template_key";
ALTER TABLE "reminders" DROP CONSTRAINT IF EXISTS "reminders_default_template_id_fkey";
DROP TABLE IF EXISTS "booking_auto_sync";
DROP TABLE IF EXISTS "studio_template_overrides";
DROP TABLE IF EXISTS "default_templates";
ALTER TABLE "reminders" DROP COLUMN IF EXISTS "source", DROP COLUMN IF EXISTS "default_template_id", DROP COLUMN IF EXISTS "ready_notified_at";
DELETE FROM "platform_settings" WHERE "key" = 'default_templates';

-- Remove the PAUSED status.
UPDATE "reminders" SET "status" = 'CANCELLED', "error" = 'Auto-sending was removed' WHERE "status" = 'PAUSED';
ALTER TYPE "ReminderStatus" RENAME TO "ReminderStatus_old";
CREATE TYPE "ReminderStatus" AS ENUM ('SCHEDULED', 'SENDING', 'READY', 'SENT', 'FAILED', 'CANCELLED');
ALTER TABLE "reminders" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "reminders" ALTER COLUMN "status" TYPE "ReminderStatus" USING "status"::text::"ReminderStatus";
ALTER TABLE "reminders" ALTER COLUMN "status" SET DEFAULT 'SCHEDULED';
DROP TYPE "ReminderStatus_old";

DELETE FROM "_prisma_migrations" WHERE migration_name = '20261203090000_default_templates';
