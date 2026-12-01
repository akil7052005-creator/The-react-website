-- Rollback of migrations/20261205090000_quotations. Run by hand (turn QUOTATIONS_ENABLED off first):
--   npx prisma db execute --file prisma/rollbacks/20261205090000_quotations.down.sql --schema prisma/schema.prisma
-- Bookings made from a response stay; only their link to the response is removed.

ALTER TABLE "bookings" DROP COLUMN IF EXISTS "quotation_response_id";
DROP TABLE IF EXISTS "quotation_responses";
DROP TABLE IF EXISTS "quotation_items";
DROP TABLE IF EXISTS "quotations";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261205090000_quotations';
