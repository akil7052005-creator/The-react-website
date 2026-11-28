-- Settings page: two optional studio settings (null keeps today's behaviour).
ALTER TABLE "studios" ADD COLUMN "reminder_default_time" TEXT;
ALTER TABLE "studios" ADD COLUMN "notification_prefs" JSONB;
