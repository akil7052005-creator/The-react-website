-- Face Recognition "Look again": how a guest's photo was matched (by face, or only by what they wear), whether
-- Look again found it, and the colours of hair and clothes ("look") measured in the browser for a matched face.
-- Columns only; nothing is rewritten and every existing row stays a face match.
ALTER TABLE "face_matches"
  ADD COLUMN "look" BYTEA,
  ADD COLUMN "basis" TEXT NOT NULL DEFAULT 'face',
  ADD COLUMN "again" BOOLEAN NOT NULL DEFAULT false;
