-- Undo 20261216090000_face_look_again. Photos matched only by what a guest wears ("possible match") are
-- removed first: without the basis column they would look like face matches.
DELETE FROM "face_matches" WHERE "basis" = 'look';
ALTER TABLE "face_matches" DROP COLUMN "look", DROP COLUMN "basis", DROP COLUMN "again";
