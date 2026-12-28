-- Customers now pick with a heart on every plan (VIP no longer has a separate tick + heart favourites control), so the
-- VIP plan's text stops promising favourites. Text only: no limit, price or setting changes. A tagline or feature list an
-- admin already edited by hand is left exactly as it is: only the original wording is replaced.
UPDATE "plans"
SET "tagline" = 'Unlimited events, every feature included', "updated_at" = NOW()
WHERE "code" = 'ALL_ACCESS' AND "tagline" = 'Unlimited events, favourites included';

UPDATE "plans"
SET "features" = "features" - 'Customer favourites', "updated_at" = NOW()
WHERE "code" = 'ALL_ACCESS' AND "features" @> '["Customer favourites"]'::jsonb;
