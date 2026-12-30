-- Rollback of migrations/20261231090000_quotation_formats_events. Run by hand (deploy the code from before first):
--   npx prisma db execute --file prisma/rollbacks/20261231090000_quotation_formats_events.down.sql --schema prisma/schema.prisma
-- Templates are deleted, and quotations go back to the built-in Classic design. Extra events of a quotation are deleted with
-- their descriptions (the first event of every quotation stays). Images already made stay as they are.

ALTER TABLE "customer_quotation_items" DROP CONSTRAINT IF EXISTS "customer_quotation_items_event_id_fkey";
ALTER TABLE "customer_quotations" DROP CONSTRAINT IF EXISTS "customer_quotations_format_id_fkey";
DELETE FROM "customer_quotation_items" WHERE "event_id" IS NOT NULL;
ALTER TABLE "customer_quotation_items" DROP COLUMN IF EXISTS "event_id";
ALTER TABLE "customer_quotations" DROP COLUMN IF EXISTS "format_id";
DROP TABLE IF EXISTS "customer_quotation_events";
DROP TABLE IF EXISTS "quotation_formats";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261231090000_quotation_formats_events';
