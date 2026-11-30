-- Reviews (behind REVIEWS_ENABLED). Additive only: three new tables and one nullable studios column.
-- Rollback: prisma/rollbacks/20261202090000_reviews.down.sql

-- AlterTable
ALTER TABLE "studios" ADD COLUMN     "google_review_url" TEXT;

-- CreateTable
CREATE TABLE "customer_reviews" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "selection_code" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "event_name" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "text" TEXT,
    "show_on_website" BOOLEAN NOT NULL DEFAULT false,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_reviews" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "user_id" UUID,
    "rating" INTEGER NOT NULL,
    "text" TEXT,
    "public_ok" BOOLEAN NOT NULL DEFAULT false,
    "show_on_home" BOOLEAN NOT NULL DEFAULT false,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_prompt_state" (
    "id" UUID NOT NULL,
    "prompt_key" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "studio_id" UUID NOT NULL,
    "project_id" UUID,
    "dismiss_count" INTEGER NOT NULL DEFAULT 0,
    "last_dismissed_at" TIMESTAMP(3),
    "never_show" BOOLEAN NOT NULL DEFAULT false,
    "reviewed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_prompt_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_reviews_project_id_key" ON "customer_reviews"("project_id");

-- CreateIndex
CREATE INDEX "customer_reviews_studio_id_created_at_idx" ON "customer_reviews"("studio_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "app_reviews_studio_id_key" ON "app_reviews"("studio_id");

-- CreateIndex
CREATE INDEX "app_reviews_show_on_home_public_ok_hidden_idx" ON "app_reviews"("show_on_home", "public_ok", "hidden");

-- CreateIndex
CREATE UNIQUE INDEX "review_prompt_state_prompt_key_key" ON "review_prompt_state"("prompt_key");

-- AddForeignKey
ALTER TABLE "customer_reviews" ADD CONSTRAINT "customer_reviews_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_reviews" ADD CONSTRAINT "customer_reviews_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "selections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_reviews" ADD CONSTRAINT "app_reviews_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_prompt_state" ADD CONSTRAINT "review_prompt_state_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

