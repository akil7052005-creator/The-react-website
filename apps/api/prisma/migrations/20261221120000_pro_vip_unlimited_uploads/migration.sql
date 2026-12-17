-- No monthly upload quota on Pro and VIP (it was 500 GB and 1 TB of original photos a month, and the
-- server really refused uploads past it). VIP also gets unlimited photos per event and per upload
-- (it was 7,000), the same as Pro. null = no limit. The Free plan, the retired Studio plan, every
-- price, every other limit (albums, team seats, credits, photo size, uploads at a time) and all
-- studio data stay as they are. VIP's fair-use cap on events a month (300) stays.
UPDATE "plans" SET
  "limits" = "limits" || '{"uploadGbPerMonth": null}'::jsonb,
  "features" = COALESCE((
    SELECT jsonb_agg(f."line" ORDER BY f."at")
    FROM jsonb_array_elements("plans"."features") WITH ORDINALITY AS f("line", "at")
    WHERE f."line" #>> '{}' !~* 'of uploads'
  ), '[]'::jsonb),
  "updated_at" = NOW()
WHERE "code" = 'PRO';

UPDATE "plans" SET
  "limits" = "limits" || '{"uploadGbPerMonth": null, "photosPerEvent": null, "maxFilesPerUpload": null}'::jsonb,
  -- "Up to 7,000 photos per event" becomes "Unlimited photos per event" in the same place; the
  -- monthly uploads line goes; every other line is kept.
  "features" = COALESCE((
    SELECT jsonb_agg(
      CASE WHEN f."line" #>> '{}' ~* 'photos per event' THEN to_jsonb('Unlimited photos per event'::text) ELSE f."line" END
      ORDER BY f."at"
    )
    FROM jsonb_array_elements("plans"."features") WITH ORDINALITY AS f("line", "at")
    WHERE f."line" #>> '{}' !~* 'of uploads'
  ), '[]'::jsonb),
  "updated_at" = NOW()
WHERE "code" = 'ALL_ACCESS';
