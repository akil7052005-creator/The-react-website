-- Face Recognition and QR & Setup are VIP only. Studios not on VIP that already have events set up
-- keep those events (and only those). This adds a mark; nothing is deleted or changed otherwise.
ALTER TABLE "face_events" ADD COLUMN "kept_access" BOOLEAN NOT NULL DEFAULT false;

UPDATE "face_events" e SET "kept_access" = true
WHERE e."purged_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "subscriptions" s
    JOIN "plans" p ON p."id" = s."plan_id"
    WHERE s."studio_id" = e."studio_id" AND p."code" = 'ALL_ACCESS'
  );
