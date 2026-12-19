-- Visitor reviews: someone on the public home page can rate Wedmanage. They go in the same table as the studios'
-- reviews, tagged source = 'VISITOR', with no studio; they appear on the home page only after the admin turns on
-- Show on Home (same approval step as studio reviews). Studio reviews are untouched (source defaults to 'STUDIO').

ALTER TABLE "app_reviews" ALTER COLUMN "studio_id" DROP NOT NULL;
ALTER TABLE "app_reviews" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'STUDIO';
ALTER TABLE "app_reviews" ADD COLUMN "visitor_name" TEXT;

-- A studio review always has its studio; a visitor review never does and always has a name.
ALTER TABLE "app_reviews" ADD CONSTRAINT "app_reviews_source_check" CHECK (
  ("source" = 'STUDIO' AND "studio_id" IS NOT NULL) OR ("source" = 'VISITOR' AND "studio_id" IS NULL AND "visitor_name" IS NOT NULL)
);
