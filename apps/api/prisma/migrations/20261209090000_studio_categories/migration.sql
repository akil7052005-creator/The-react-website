-- Shared categories (SHARED_CATEGORIES_ENABLED). Additive only: one new table. Rollback: prisma/rollbacks/20261209090000_studio_categories.down.sql

-- CreateTable
CREATE TABLE "studio_categories" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "role" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "studio_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "studio_categories_studio_id_name_key_key" ON "studio_categories"("studio_id", "name_key");

-- AddForeignKey
ALTER TABLE "studio_categories" ADD CONSTRAINT "studio_categories_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

