-- Rollback of migrations/20261212090000_category_service_role. Run by hand, after SHARED_CATEGORIES_ENABLED is off
-- and the earlier app version is deployed:
--   npx prisma db execute --file prisma/rollbacks/20261212090000_category_service_role.down.sql --schema prisma/schema.prisma
-- Categories keep their role names (the "name" column). Service names are lost. Saved quotations and teams are untouched.

DROP INDEX IF EXISTS "studio_categories_studio_id_service_key_key";
ALTER TABLE "studio_categories" DROP COLUMN IF EXISTS "service_name", DROP COLUMN IF EXISTS "service_key", DROP COLUMN IF EXISTS "role_name", DROP COLUMN IF EXISTS "is_role_only";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261212090000_category_service_role';
