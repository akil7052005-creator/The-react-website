-- Rollback of migrations/20261210090000_booking_invoices. Run by hand, after removing the Invoice column from the app:
--   npx prisma db execute --file prisma/rollbacks/20261210090000_booking_invoices.down.sql --schema prisma/schema.prisma
-- Invoices made from bookings stay in Billing (they are ordinary invoices); only the link to the booking is lost.

DROP TABLE IF EXISTS "booking_invoices";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261210090000_booking_invoices';
