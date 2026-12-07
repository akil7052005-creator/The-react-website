-- Face Recognition People page: a guest's matched faces are kept (guest photos only), so that the rest of
-- their photos can be found by what they look like at this event. Columns only; nothing is rewritten.
ALTER TABLE "face_matches"
  ADD COLUMN "descriptor" BYTEA,
  ADD COLUMN "distance" DOUBLE PRECISION,
  ADD COLUMN "confirmed" BOOLEAN NOT NULL DEFAULT false;
