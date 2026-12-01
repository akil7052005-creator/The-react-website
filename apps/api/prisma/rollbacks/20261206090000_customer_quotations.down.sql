-- Rollback of migrations/20261206090000_customer_quotations. Run by hand (turn CUSTOMER_QUOTATIONS_ENABLED off first):
--   npx prisma db execute --file prisma/rollbacks/20261206090000_customer_quotations.down.sql --schema prisma/schema.prisma
-- Generated images/PDFs stay in storage under quotes/ (delete that folder by hand if wanted).
-- Bookings made from a customer quotation stay.

DROP TABLE IF EXISTS "customer_quotation_versions";
DROP TABLE IF EXISTS "customer_quotation_items";
DROP TABLE IF EXISTS "customer_quotations";
DROP TABLE IF EXISTS "studio_quote_settings";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206090000_customer_quotations';
