-- Rollback of migrations/20261202090000_reviews. Run by hand:
--   npx prisma db execute --file prisma/rollbacks/20261202090000_reviews.down.sql --schema prisma/schema.prisma
-- Deletes all customer and app reviews and the popup state; nothing else is touched.

BEGIN;
DROP TABLE IF EXISTS "review_prompt_state";
DROP TABLE IF EXISTS "app_reviews";
DROP TABLE IF EXISTS "customer_reviews";
ALTER TABLE "studios" DROP COLUMN IF EXISTS "google_review_url";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261202090000_reviews';
COMMIT;
