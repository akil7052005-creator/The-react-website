-- Rollback of migrations/20261228090100_invoice_supplier_gstin. Run by hand (deploy the code from before first):
--   npx prisma db execute --file prisma/rollbacks/20261228090100_invoice_supplier_gstin.down.sql --schema prisma/schema.prisma
-- Invoices go back to showing no tax lines.

ALTER TABLE "invoices" DROP COLUMN IF EXISTS "supplier_gstin";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261228090100_invoice_supplier_gstin';
