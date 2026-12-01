-- Assign team (ASSIGN_TEAM_ENABLED). Additive only: new tables. Rollback: prisma/rollbacks/20261204090000_assign_team.down.sql

-- CreateTable
CREATE TABLE "team_categories" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_teams" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "booking_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_team_members" (
    "id" UUID NOT NULL,
    "booking_team_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "category_id" UUID,
    "category_name" TEXT,
    "staff_id" UUID,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_team_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_team_messages" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "booking_team_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "to_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "error" TEXT,
    "message_id" UUID,
    "sent_at" TIMESTAMP(3),
    "sent_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_team_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_message_templates" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "team_categories_studio_id_name_key_key" ON "team_categories"("studio_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "booking_teams_booking_id_key" ON "booking_teams"("booking_id");

-- CreateIndex
CREATE INDEX "booking_teams_studio_id_deleted_at_idx" ON "booking_teams"("studio_id", "deleted_at");

-- CreateIndex
CREATE INDEX "booking_team_members_booking_team_id_idx" ON "booking_team_members"("booking_team_id");

-- CreateIndex
CREATE INDEX "booking_team_members_staff_id_idx" ON "booking_team_members"("staff_id");

-- CreateIndex
CREATE INDEX "booking_team_messages_booking_team_id_created_at_idx" ON "booking_team_messages"("booking_team_id", "created_at");

-- CreateIndex
CREATE INDEX "booking_team_messages_studio_id_status_idx" ON "booking_team_messages"("studio_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "team_message_templates_studio_id_kind_key" ON "team_message_templates"("studio_id", "kind");

-- AddForeignKey
ALTER TABLE "team_categories" ADD CONSTRAINT "team_categories_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_teams" ADD CONSTRAINT "booking_teams_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_team_members" ADD CONSTRAINT "booking_team_members_booking_team_id_fkey" FOREIGN KEY ("booking_team_id") REFERENCES "booking_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_team_messages" ADD CONSTRAINT "booking_team_messages_booking_team_id_fkey" FOREIGN KEY ("booking_team_id") REFERENCES "booking_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_message_templates" ADD CONSTRAINT "team_message_templates_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

