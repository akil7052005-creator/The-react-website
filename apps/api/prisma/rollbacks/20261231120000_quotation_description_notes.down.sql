-- Rollback of migrations/20261231120000_quotation_description_notes. Run by hand (deploy the code from before first):
--   npx prisma db execute --file prisma/rollbacks/20261231120000_quotation_description_notes.down.sql --schema prisma/schema.prisma
-- The notes under descriptions are deleted; the descriptions, quotations and images already made stay.

ALTER TABLE "customer_quotation_items" DROP COLUMN IF EXISTS "notes";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261231120000_quotation_description_notes';
