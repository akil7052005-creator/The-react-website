-- Selfie booth: the tablet's link and frame title per event, and each booth photo's download link.
ALTER TABLE "face_events" ADD COLUMN "booth_code" TEXT,
ADD COLUMN "booth_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "booth_title" TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX "face_events_booth_code_key" ON "face_events"("booth_code");

CREATE TABLE "booth_photos" (
    "id" UUID NOT NULL,
    "face_event_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booth_photos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "booth_photos_token_key" ON "booth_photos"("token");
CREATE INDEX "booth_photos_face_event_id_created_at_idx" ON "booth_photos"("face_event_id", "created_at");

ALTER TABLE "booth_photos" ADD CONSTRAINT "booth_photos_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
