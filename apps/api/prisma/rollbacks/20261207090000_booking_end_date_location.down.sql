-- Rollback for 20261207090000_booking_end_date_location: drops the two optional booking columns
-- (their values are lost; everything else is untouched). Then delete the migration row:
--   DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207090000_booking_end_date_location';
ALTER TABLE "bookings" DROP COLUMN IF EXISTS "end_date",
DROP COLUMN IF EXISTS "location";
