-- Face Recognition (VIP; behind FACE_RECOGNITION_ENABLED). Additive only: six new tables.
-- Rollback: prisma/rollbacks/20261201090000_face_recognition.down.sql

-- CreateTable
CREATE TABLE "face_events" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "code" TEXT NOT NULL,
    "open_from" TIMESTAMP(3),
    "open_till" TIMESTAMP(3),
    "cover_key" TEXT,
    "cover_mime" TEXT,
    "welcome_message" TEXT NOT NULL DEFAULT '',
    "scan_folder_ids" JSONB NOT NULL DEFAULT '[]',
    "auto_scan" BOOLEAN NOT NULL DEFAULT false,
    "threshold" INTEGER NOT NULL DEFAULT 90,
    "watermark" BOOLEAN NOT NULL DEFAULT true,
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "message_template" TEXT NOT NULL,
    "collection_id" TEXT NOT NULL,
    "purged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_guests" (
    "id" UUID NOT NULL,
    "face_event_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "side" TEXT,
    "selfie_key" TEXT NOT NULL,
    "selfie_mime" TEXT NOT NULL,
    "consent_text" TEXT NOT NULL,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "consent_ip" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "gallery_token" TEXT NOT NULL,
    "delete_token_hash" TEXT NOT NULL,
    "searched_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_guests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_photos" (
    "id" UUID NOT NULL,
    "face_event_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "scanned_at" TIMESTAMP(3),
    "face_ids" JSONB NOT NULL DEFAULT '[]',
    "face_count" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_matches" (
    "id" UUID NOT NULL,
    "face_guest_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "similarity" DOUBLE PRECISION,
    "source" TEXT NOT NULL DEFAULT 'ai',
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_scan_jobs" (
    "id" UUID NOT NULL,
    "face_event_id" UUID NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "done" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_scan_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_studio_settings" (
    "studio_id" UUID NOT NULL,
    "disabled" BOOLEAN NOT NULL DEFAULT false,
    "max_per_event" INTEGER NOT NULL DEFAULT 10000,
    "max_per_month" INTEGER NOT NULL DEFAULT 50000,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_studio_settings_pkey" PRIMARY KEY ("studio_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "face_events_project_id_key" ON "face_events"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "face_events_code_key" ON "face_events"("code");

-- CreateIndex
CREATE UNIQUE INDEX "face_events_collection_id_key" ON "face_events"("collection_id");

-- CreateIndex
CREATE INDEX "face_events_studio_id_created_at_idx" ON "face_events"("studio_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "face_guests_gallery_token_key" ON "face_guests"("gallery_token");

-- CreateIndex
CREATE INDEX "face_guests_face_event_id_status_idx" ON "face_guests"("face_event_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "face_guests_face_event_id_phone_key" ON "face_guests"("face_event_id", "phone");

-- CreateIndex
CREATE INDEX "face_photos_face_event_id_scanned_at_idx" ON "face_photos"("face_event_id", "scanned_at");

-- CreateIndex
CREATE UNIQUE INDEX "face_photos_face_event_id_photo_id_key" ON "face_photos"("face_event_id", "photo_id");

-- CreateIndex
CREATE INDEX "face_matches_photo_id_idx" ON "face_matches"("photo_id");

-- CreateIndex
CREATE UNIQUE INDEX "face_matches_face_guest_id_photo_id_key" ON "face_matches"("face_guest_id", "photo_id");

-- CreateIndex
CREATE INDEX "face_scan_jobs_status_created_at_idx" ON "face_scan_jobs"("status", "created_at");

-- AddForeignKey
ALTER TABLE "face_events" ADD CONSTRAINT "face_events_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_events" ADD CONSTRAINT "face_events_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "selections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_guests" ADD CONSTRAINT "face_guests_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_photos" ADD CONSTRAINT "face_photos_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_matches" ADD CONSTRAINT "face_matches_face_guest_id_fkey" FOREIGN KEY ("face_guest_id") REFERENCES "face_guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_scan_jobs" ADD CONSTRAINT "face_scan_jobs_face_event_id_fkey" FOREIGN KEY ("face_event_id") REFERENCES "face_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_studio_settings" ADD CONSTRAINT "face_studio_settings_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

