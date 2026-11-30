-- Rollback of migrations/20261201090000_face_recognition. Run by hand:
--   npx prisma db execute --file prisma/rollbacks/20261201090000_face_recognition.down.sql --schema prisma/schema.prisma
-- Deletes all face-recognition setups, guests, matches and scan records. Wedding photos are untouched.
-- Delete the provider collections first (each event's "Delete setup" does that) to avoid orphaned faces.

BEGIN;
DROP TABLE IF EXISTS "face_matches";
DROP TABLE IF EXISTS "face_guests";
DROP TABLE IF EXISTS "face_photos";
DROP TABLE IF EXISTS "face_scan_jobs";
DROP TABLE IF EXISTS "face_events";
DROP TABLE IF EXISTS "face_studio_settings";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261201090000_face_recognition';
COMMIT;
