-- VIP's feature list names what only VIP has. Text only: no limit or price changes.
UPDATE "plans" SET
  "features" = "features"
    || CASE WHEN "features" ? 'QR & Setup' THEN '[]'::jsonb ELSE '["QR & Setup"]'::jsonb END
    || CASE WHEN "features" ? 'Face Recognition' THEN '[]'::jsonb ELSE '["Face Recognition"]'::jsonb END,
  "updated_at" = NOW()
WHERE "code" = 'ALL_ACCESS';
