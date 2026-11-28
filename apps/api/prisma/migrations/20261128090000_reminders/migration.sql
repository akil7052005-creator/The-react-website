-- CreateEnum
CREATE TYPE "ReminderAudience" AS ENUM ('CUSTOMER', 'STAFF', 'PHOTO_SELECTION');

-- CreateEnum
CREATE TYPE "TemplateApprovalStatus" AS ENUM ('READY', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('SCHEDULED', 'SENDING', 'READY', 'SENT', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StaffRole" AS ENUM ('PHOTOGRAPHER', 'VIDEOGRAPHER', 'ASSISTANT', 'EDITOR', 'OTHER');

-- AlterTable
ALTER TABLE "studios" ADD COLUMN     "selection_auto_reminder_days" INTEGER;

-- CreateTable
CREATE TABLE "reminder_templates" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "audience" "ReminderAudience" NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "default_key" TEXT,
    "approval_status" "TemplateApprovalStatus" NOT NULL DEFAULT 'READY',
    "rejection_reason" TEXT,
    "provider_template_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reminder_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "customer_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "event_name" TEXT NOT NULL,
    "event_date" DATE NOT NULL,
    "order_price_paise" INTEGER NOT NULL,
    "paid_paise" INTEGER NOT NULL DEFAULT 0,
    "booking_date" DATE NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_payments" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "paid_on" DATE NOT NULL,
    "is_advance" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" "StaffRole" NOT NULL,
    "day_rate_paise" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminders" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "type" "ReminderAudience" NOT NULL,
    "ref_id" UUID NOT NULL,
    "booking_id" UUID,
    "staff_id" UUID,
    "selection_id" UUID,
    "event_booking_id" UUID,
    "template_id" UUID,
    "body" TEXT NOT NULL,
    "vars" JSONB,
    "rendered_message" TEXT,
    "to_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "send_at" TIMESTAMP(3) NOT NULL,
    "next_attempt_at" TIMESTAMP(3) NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'SCHEDULED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "provider_message_id" TEXT,
    "message_id" UUID,
    "error" TEXT,
    "sent_at" TIMESTAMP(3),
    "sent_by_id" UUID,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "repeat_group_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reminder_templates_studio_id_audience_name_key_key" ON "reminder_templates"("studio_id", "audience", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_templates_studio_id_default_key_key" ON "reminder_templates"("studio_id", "default_key");

-- CreateIndex
CREATE INDEX "bookings_studio_id_deleted_at_created_at_idx" ON "bookings"("studio_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "bookings_studio_id_phone_idx" ON "bookings"("studio_id", "phone");

-- CreateIndex
CREATE INDEX "booking_payments_booking_id_idx" ON "booking_payments"("booking_id");

-- CreateIndex
CREATE INDEX "staff_studio_id_deleted_at_name_idx" ON "staff"("studio_id", "deleted_at", "name");

-- CreateIndex
CREATE INDEX "reminders_status_next_attempt_at_idx" ON "reminders"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "reminders_studio_id_type_ref_id_idx" ON "reminders"("studio_id", "type", "ref_id");

-- CreateIndex
CREATE INDEX "reminders_studio_id_status_idx" ON "reminders"("studio_id", "status");

-- AddForeignKey
ALTER TABLE "reminder_templates" ADD CONSTRAINT "reminder_templates_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff" ADD CONSTRAINT "staff_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "reminder_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_event_booking_id_fkey" FOREIGN KEY ("event_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_selection_id_fkey" FOREIGN KEY ("selection_id") REFERENCES "selections"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Default message templates for every existing studio (new studios get them the first time they open Reminders).
INSERT INTO "reminder_templates" ("id", "studio_id", "audience", "name", "name_key", "body", "default_key", "updated_at")
SELECT gen_random_uuid(), s."id", t."audience"::"ReminderAudience", t."name", lower(t."name"), t."body", t."key", CURRENT_TIMESTAMP
FROM "studios" s
CROSS JOIN (VALUES
  ('PAYMENT_DUE', 'CUSTOMER', 'Payment due', 'Hi {name}, your balance of {due} for your {event} on {event_date} is due. Thank you! – {studio}'),
  ('EVENT_REMINDER', 'CUSTOMER', 'Event reminder', 'Hi {name}, your {event} is on {event_date}. We''re excited to capture it! – {studio}'),
  ('DUTY_REMINDER', 'STAFF', 'Duty reminder', 'Hi {staff_name}, you have {event} duty on {event_date} at {venue}. Please report by {report_time}. – {studio}'),
  ('SELECTION_PENDING', 'PHOTO_SELECTION', 'Selection pending', 'Hi {name}, your {event} photos are waiting! Kindly select your favourites here: {gallery_link} (Code: {code}). Gallery open till {gallery_expiry}. – {studio}')
) AS t("key", "audience", "name", "body")
ON CONFLICT DO NOTHING;
