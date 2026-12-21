-- One-time correction, asked for by the admin on 21 Dec 2026. Studios moved off the free trial with Change plan (no
-- payment) kept the trial's end date (31 Dec 2026). Their period now counts from the day they were first changed, one
-- billing cycle long (IST calendar), as Change plan does from now on. A date that has already passed gets a fresh grace
-- period from today, so no studio turns read-only without warning. Only those studios: on a paid plan, never paid,
-- not cancelled, not removed, and still on exactly the trial's end date (a date the admin set by hand is left alone).
WITH grace AS (
  SELECT COALESCE((SELECT ("value"->>'graceDays')::int FROM "platform_settings" WHERE "key" = 'alerts'), 7) AS "days"
),
moved AS (
  SELECT s."id", s."cycle", MIN(e."created_at") AS "start"
  FROM "subscriptions" s
  JOIN "plans" p ON p."id" = s."plan_id"
  JOIN "studios" st ON st."id" = s."studio_id"
  JOIN "subscription_events" e ON e."subscription_id" = s."id" AND e."type" = 'PLAN_CHANGED_BY_ADMIN'
  WHERE s."is_trial" = false AND p."code" <> 'STARTER' AND s."amount_paid" = 0 AND s."status" <> 'CANCELLED'
    AND s."current_period_end" = TIMESTAMP '2026-12-31 18:29:59' AND st."removed_at" IS NULL
  GROUP BY s."id", s."cycle"
),
dated AS (
  SELECT m."id", m."start",
    (m."start" + INTERVAL '5 hours 30 minutes'
      + CASE m."cycle" WHEN 'YEARLY' THEN INTERVAL '1 year' WHEN 'HALF_YEARLY' THEN INTERVAL '6 months' WHEN 'QUARTERLY' THEN INTERVAL '3 months' ELSE INTERVAL '1 month' END)
      - INTERVAL '5 hours 30 minutes' AS "end"
  FROM moved m
),
updated AS (
  UPDATE "subscriptions" s SET
    "current_period_start" = d."start",
    "current_period_end" = d."end",
    "usage_anchor" = d."start",
    "anchor_day" = EXTRACT(DAY FROM d."start" + INTERVAL '5 hours 30 minutes')::int,
    "grace_ends_at" = CASE WHEN d."end" <= (NOW() AT TIME ZONE 'UTC') THEN (NOW() AT TIME ZONE 'UTC') + make_interval(days => g."days") ELSE NULL END,
    "status" = (CASE WHEN d."end" <= (NOW() AT TIME ZONE 'UTC') THEN 'GRACE' ELSE 'ACTIVE' END)::"SubscriptionStatus",
    "updated_at" = NOW() AT TIME ZONE 'UTC'
  FROM dated d, grace g
  WHERE s."id" = d."id"
  RETURNING s."id", s."current_period_end"
)
INSERT INTO "subscription_events" ("id", "subscription_id", "type", "note", "created_at")
SELECT gen_random_uuid(), u."id", 'DEADLINE_CHANGED_BY_ADMIN',
  '31 Dec 2026 → ' || to_char(u."current_period_end" + INTERVAL '5 hours 30 minutes', 'DD Mon YYYY') || ': counted from the day the plan was changed',
  NOW() AT TIME ZONE 'UTC'
FROM updated u;
