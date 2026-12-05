-- Face Recognition, People page: only registered guests are recognised. New columns only.
ALTER TABLE "face_guests" ADD COLUMN "selfie2_key" TEXT, ADD COLUMN "selfie2_mime" TEXT;
ALTER TABLE "face_matches" ADD COLUMN "doubtful" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "box" DOUBLE PRECISION[] DEFAULT ARRAY[]::DOUBLE PRECISION[];
ALTER TABLE "face_guest_faces" ADD COLUMN "descriptor2" BYTEA;
ALTER TABLE "face_people_photos" ADD COLUMN "seen" TEXT[] DEFAULT ARRAY[]::TEXT[];
