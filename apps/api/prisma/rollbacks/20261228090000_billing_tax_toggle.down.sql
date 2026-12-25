-- Rollback of migrations/20261228090000_billing_tax_toggle. Run by hand (deploy the code from before first):
--   npx prisma db execute --file prisma/rollbacks/20261228090000_billing_tax_toggle.down.sql --schema prisma/schema.prisma
-- Only the studio's toggle choice is lost; the saved GSTIN stays.

ALTER TABLE "studios" DROP COLUMN IF EXISTS "tax_enabled";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261228090000_billing_tax_toggle';
