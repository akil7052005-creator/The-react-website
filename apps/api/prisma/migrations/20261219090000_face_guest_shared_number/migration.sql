-- A number can be shared (a family): one guest per number AND name, instead of one per number.
-- Only the rule changes; no guest data is touched.
DROP INDEX "face_guests_face_event_id_phone_key";
CREATE UNIQUE INDEX "face_guests_face_event_id_phone_name_key" ON "face_guests"("face_event_id", "phone", "name");
