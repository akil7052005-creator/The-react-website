-- The admin can show a couple's review on the home page. Adds one column; nothing existing changes.
-- Undo: ALTER TABLE "customer_reviews" DROP COLUMN "show_on_home";
ALTER TABLE "customer_reviews" ADD COLUMN "show_on_home" BOOLEAN NOT NULL DEFAULT false;
