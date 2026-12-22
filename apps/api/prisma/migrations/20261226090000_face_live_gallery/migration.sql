-- Face Recognition live gallery: an event can show a guest their very sure photos during the event, before the studio reviews them. Off for every event until the studio turns it on.
ALTER TABLE "face_events" ADD COLUMN "live_gallery" BOOLEAN NOT NULL DEFAULT false;
