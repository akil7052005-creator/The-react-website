-- One-time correction, asked for by the admin on 23 Dec 2026. A plan the admin gave by hand (the studio never paid for
-- it) and then moved to a longer billing cycle with Change plan kept its old end date, so a yearly plan could end a month
-- after it started. Such a plan now runs its whole billing cycle from its start date, as Change plan does from now on.
-- Only plans where the last thing done to the dates was that plan change (nobody has set or extended the deadline
-- since): on a paid plan, never paid, not a trial, not cancelled, not removed, nothing renewing by itself, on a cycle
-- longer than a month, and ending at least a day before the cycle would. A plan that already runs its cycle, or whose
-- date the admin set by hand after the change, is left alone.
WITH last_change AS (
  SELECT DISTINCT ON (e."subscription_id") e."subscription_id", e."created_at"
  FROM "subscription_events" e
  WHERE e."type" = 'PLAN_CHANGED_BY_ADMIN'
  ORDER BY e."subscription_id", e."created_at" DESC
),
due AS (
  SELECT s."id", s."current_period_end" AS "old_end",
    ((s."current_period_start" + INTERVAL '5 hours 30 minutes'
      + CASE s."cycle" WHEN 'YEARLY' THEN INTERVAL '1 year' WHEN 'HALF_YEARLY' THEN INTERVAL '6 months' WHEN 'QUARTERLY' THEN INTERVAL '3 months' ELSE INTERVAL '1 month' END)
      - INTERVAL '5 hours 30 minutes') AS "new_end"
  FROM "subscriptions" s
  JOIN "plans" p ON p."id" = s."plan_id"
  JOIN "studios" st ON st."id" = s."studio_id"
  JOIN last_change lc ON lc."subscription_id" = s."id"
  WHERE s."is_trial" = false AND p."code" <> 'STARTER' AND s."amount_paid" = 0 AND s."status" <> 'CANCELLED'
    AND s."cycle" <> 'MONTHLY' AND s."auto_renew" = false AND s."gateway_subscription_id" IS NULL AND st."removed_at" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM "subscription_events" d
      WHERE d."subscription_id" = s."id" AND d."type" IN ('DEADLINE_CHANGED_BY_ADMIN', 'EXTENDED_BY_ADMIN') AND d."created_at" > lc."created_at"
    )
),
updated AS (
  UPDATE "subscriptions" s SET
    "current_period_end" = d."new_end",
    "grace_ends_at" = NULL,
    "status" = (CASE WHEN s."status" IN ('EXPIRING_SOON', 'GRACE', 'EXPIRED') THEN 'ACTIVE' ELSE s."status"::text END)::"SubscriptionStatus",
    "updated_at" = NOW() AT TIME ZONE 'UTC'
  FROM due d
  WHERE s."id" = d."id" AND d."new_end" >= d."old_end" + INTERVAL '1 day' AND d."new_end" > (NOW() AT TIME ZONE 'UTC')
  RETURNING s."id", d."old_end", s."current_period_end"
)
INSERT INTO "subscription_events" ("id", "subscription_id", "type", "note", "created_at")
SELECT gen_random_uuid(), u."id", 'DEADLINE_CHANGED_BY_ADMIN',
  to_char(u."old_end" + INTERVAL '5 hours 30 minutes', 'DD Mon YYYY') || ' → ' || to_char(u."current_period_end" + INTERVAL '5 hours 30 minutes', 'DD Mon YYYY') || ': the plan runs its whole billing cycle from its start',
  NOW() AT TIME ZONE 'UTC'
FROM updated u;
