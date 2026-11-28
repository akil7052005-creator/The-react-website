-- CreateEnum
CREATE TYPE "FestivalGreetingStatus" AS ENUM ('SCHEDULED', 'SENDING', 'SENT', 'CANCELLED');

-- CreateTable
CREATE TABLE "festival_greetings" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT 'stars',
    "send_at" TIMESTAMP(3) NOT NULL,
    "status" "FestivalGreetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "sent_at" TIMESTAMP(3),
    "recipient_count" INTEGER,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "festival_greetings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "festival_greetings_status_send_at_idx" ON "festival_greetings"("status", "send_at");

