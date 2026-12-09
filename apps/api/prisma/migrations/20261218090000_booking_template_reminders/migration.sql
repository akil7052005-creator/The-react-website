-- Every Active Customer template makes a reminder on each booking (Update A). Additive only: one new
-- reminder status (OVERDUE: its time had already passed when it was made) and one partial unique index.
-- Rollback: prisma/rollbacks/20261218090000_booking_template_reminders.down.sql

-- AlterEnum
ALTER TYPE "ReminderStatus" ADD VALUE 'OVERDUE';

-- One reminder per booking and Manual default template, ever (a deleted one is not made again). The same
-- guarantee the Auto ones already have (source 'auto'), for source 'template'.
CREATE UNIQUE INDEX "reminders_template_booking_template_key" ON "reminders"("booking_id", "default_template_id") WHERE "source" = 'template';
