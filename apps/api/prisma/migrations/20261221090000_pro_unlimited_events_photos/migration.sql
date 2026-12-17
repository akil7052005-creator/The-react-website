-- Pro: unlimited customer events, and unlimited photos per event and per upload (null = no limit).
-- Albums, storage, team seats, credits, photo size and uploads at a time stay as they are (the
-- monthly upload quota goes in the next migration), and no price changes. The "+5 events" add-on is no longer sold (an unlimited plan has
-- nothing to add to); its price stays on record.
UPDATE "plans" SET
  "limits" = "limits" || '{"eventsPerMonth": null, "fairUseEventsPerMonth": null, "photosPerEvent": null, "maxFilesPerUpload": null, "addonEvents": null}'::jsonb,
  -- The two new lines replace the old ones about events and photos; any other line is kept.
  "features" = '["Unlimited customer events", "Unlimited photos per event"]'::jsonb || COALESCE((
    SELECT jsonb_agg(f."line" ORDER BY f."at")
    FROM jsonb_array_elements("plans"."features") WITH ORDINALITY AS f("line", "at")
    WHERE f."line" #>> '{}' !~* '(new customer events|unlimited customer events|events? (a|per|/) ?month|photos (per|a|each) |events add-on)'
  ), '[]'::jsonb),
  "updated_at" = NOW()
WHERE "code" = 'PRO';
