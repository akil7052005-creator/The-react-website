-- Free plan: the "free until 31 Dec 2026" offer is closed. Every studio that signs up from now on gets a flat 5-day
-- trial counted from its sign-up day, with 1 customer event and 200 photos for that event. Photo Selection and Face
-- Recognition share that one event and its 200 photos (a Face Recognition event is set up on a customer event).
-- Pro and VIP are not touched.

-- Terms a subscription keeps from when it was bought: { tagline, limits, features }, null = the plan's current terms.
ALTER TABLE "subscriptions" ADD COLUMN "kept_terms" JSONB;

-- Studios that already hold the Free plan signed up under the old offer and keep exactly those terms: a copy of the
-- plan's terms as they are right now (any edit an admin made included), marked "launchOffer" so the trial's events and
-- uploads keep counting per calendar month. Their end dates are not touched (31 Dec 2026, 23:59:59 IST as promised).
UPDATE "subscriptions" s
SET "kept_terms" = jsonb_build_object(
  'tagline', p."tagline",
  'limits', p."limits" || '{"launchOffer": true}'::jsonb,
  'features', p."features"
)
FROM "plans" p
WHERE p."id" = s."plan_id" AND p."code" = 'STARTER';

-- The Free plan for everyone who signs up from now on. Only the keys below change: any other limit an admin set stays.
UPDATE "plans" SET
  "tagline" = 'Free · 5-day trial',
  "limits" = "limits" || '{"eventsTotal": 1, "photosPerEvent": 200, "uploadGbTotal": null, "trialDays": 5}'::jsonb,
  "features" = '["1 customer event", "Up to 200 photos per event", "Customer gallery open 7 days", "No card needed", "Customers pick with a heart", "Face Recognition (1 event, up to 200 photos)", "QR & Setup"]'::jsonb,
  "updated_at" = NOW()
WHERE "code" = 'STARTER';
