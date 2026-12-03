-- Rollback of migrations/20261209090000_studio_categories. Run by hand (turn SHARED_CATEGORIES_ENABLED off first):
--   npx prisma db execute --file prisma/rollbacks/20261209090000_studio_categories.down.sql --schema prisma/schema.prisma
-- Saved quotations and teams keep their category names (they are stored as text). Assign team goes back to its own
-- list (team_categories), which this feature never changes.

DROP TABLE IF EXISTS "studio_categories";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261209090000_studio_categories';
