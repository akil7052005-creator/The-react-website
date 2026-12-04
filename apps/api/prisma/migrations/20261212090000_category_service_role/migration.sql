-- Shared categories: a service name beside the role name. Additive only: nullable columns on studio_categories.
-- Rows are brought up to date by the app on first use. Rollback: prisma/rollbacks/20261212090000_category_service_role.down.sql

-- AlterTable
ALTER TABLE "studio_categories" ADD COLUMN     "is_role_only" BOOLEAN,
ADD COLUMN     "role_name" TEXT,
ADD COLUMN     "service_key" TEXT,
ADD COLUMN     "service_name" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "studio_categories_studio_id_service_key_key" ON "studio_categories"("studio_id", "service_key");

