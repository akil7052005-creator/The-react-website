-- Default reminder templates (DEFAULT_TEMPLATES_ENABLED). Additive only: new tables, nullable reminder
-- columns and one new reminder status (PAUSED). Rollback: prisma/rollbacks/20261203090000_default_templates.down.sql

-- AlterEnum
ALTER TYPE "ReminderStatus" ADD VALUE 'PAUSED';

-- AlterTable
ALTER TABLE "reminders" ADD COLUMN     "default_template_id" UUID,
ADD COLUMN     "ready_notified_at" TIMESTAMP(3),
ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "default_templates" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "timing_type" TEXT NOT NULL,
    "days" INTEGER NOT NULL DEFAULT 0,
    "default_time" TEXT NOT NULL,
    "sending_mode" TEXT NOT NULL DEFAULT 'MANUAL',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "seed_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "default_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_template_overrides" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "default_template_id" UUID NOT NULL,
    "message" TEXT,
    "timing_type" TEXT,
    "days" INTEGER,
    "default_time" TEXT,
    "sending_mode" TEXT,
    "active" BOOLEAN,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "studio_template_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_auto_sync" (
    "booking_id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "event_date" DATE NOT NULL,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_auto_sync_pkey" PRIMARY KEY ("booking_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "default_templates_seed_key_key" ON "default_templates"("seed_key");

-- CreateIndex
CREATE UNIQUE INDEX "default_templates_type_name_key_key" ON "default_templates"("type", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "studio_template_overrides_studio_id_default_template_id_key" ON "studio_template_overrides"("studio_id", "default_template_id");

-- CreateIndex
CREATE INDEX "booking_auto_sync_studio_id_idx" ON "booking_auto_sync"("studio_id");

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_default_template_id_fkey" FOREIGN KEY ("default_template_id") REFERENCES "default_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_template_overrides" ADD CONSTRAINT "studio_template_overrides_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_template_overrides" ADD CONSTRAINT "studio_template_overrides_default_template_id_fkey" FOREIGN KEY ("default_template_id") REFERENCES "default_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_auto_sync" ADD CONSTRAINT "booking_auto_sync_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One automatic reminder per booking and default template, ever (a deleted one is not made again).
CREATE UNIQUE INDEX "reminders_auto_booking_template_key" ON "reminders"("booking_id", "default_template_id") WHERE "source" = 'auto';

-- The job's lookups of automatic reminders by status.
CREATE INDEX "reminders_auto_status_idx" ON "reminders"("status") WHERE "source" = 'auto';
