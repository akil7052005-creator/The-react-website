-- Reviews of Wedmanage now go on the home page by themselves (the admin's Show on Home switch and Hide still take one
-- down). New rows are set that way by the code; this switches on the ones that were waiting for the admin: studio reviews
-- the studio allowed (public_ok) and visitor reviews. Reviews the studio did not allow, and hidden ones, stay off.
UPDATE "app_reviews" SET "show_on_home" = true WHERE "show_on_home" = false AND "public_ok" = true AND "hidden" = false;
