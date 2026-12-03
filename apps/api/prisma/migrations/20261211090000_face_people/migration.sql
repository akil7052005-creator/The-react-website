-- CreateTable
CREATE TABLE "face_people" (
    "id" UUID NOT NULL,
    "face_event_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "face_guest_id" UUID,
    "no_auto" BOOLEAN NOT NULL DEFAULT false,
    "centroid" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_person_faces" (
    "id" UUID NOT NULL,
    "face_person_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "box" DOUBLE PRECISION[],
    "descriptor" BYTEA NOT NULL,

    CONSTRAINT "face_person_faces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_people_photos" (
    "face_event_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "face_count" INTEGER NOT NULL,
    "scanned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_people_photos_pkey" PRIMARY KEY ("face_event_id","photo_id")
);

-- CreateTable
CREATE TABLE "face_guest_faces" (
    "face_guest_id" UUID NOT NULL,
    "selfie_key" TEXT NOT NULL,
    "descriptor" BYTEA,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_guest_faces_pkey" PRIMARY KEY ("face_guest_id")
);

-- CreateIndex
CREATE INDEX "face_people_face_guest_id_idx" ON "face_people"("face_guest_id");

-- CreateIndex
CREATE UNIQUE INDEX "face_people_face_event_id_number_key" ON "face_people"("face_event_id", "number");

-- CreateIndex
CREATE INDEX "face_person_faces_face_person_id_idx" ON "face_person_faces"("face_person_id");

-- CreateIndex
CREATE INDEX "face_person_faces_photo_id_idx" ON "face_person_faces"("photo_id");

-- AddForeignKey
ALTER TABLE "face_people" ADD CONSTRAINT "face_people_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_people" ADD CONSTRAINT "face_people_face_guest_id_fkey" FOREIGN KEY ("face_guest_id") REFERENCES "face_guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_person_faces" ADD CONSTRAINT "face_person_faces_face_person_id_fkey" FOREIGN KEY ("face_person_id") REFERENCES "face_people"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_people_photos" ADD CONSTRAINT "face_people_photos_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_guest_faces" ADD CONSTRAINT "face_guest_faces_face_guest_id_fkey" FOREIGN KEY ("face_guest_id") REFERENCES "face_guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

