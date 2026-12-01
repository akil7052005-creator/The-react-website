-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "quotation_response_id" UUID;

-- CreateTable
CREATE TABLE "quotations" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "offer_text" TEXT,
    "discount_type" TEXT NOT NULL DEFAULT 'NONE',
    "discount_value" INTEGER NOT NULL DEFAULT 0,
    "contact_name" TEXT,
    "contact_role" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "contact_website" TEXT,
    "token" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotation_items" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "quotation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotation_responses" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "event_date" DATE NOT NULL,
    "end_date" DATE,
    "location" TEXT NOT NULL,
    "chosen_service_ids" JSONB NOT NULL DEFAULT '[]',
    "chosen_services" JSONB NOT NULL DEFAULT '[]',
    "final_price_paise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "booking_id" UUID,
    "submit_ip" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "quotation_responses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quotations_token_key" ON "quotations"("token");

-- CreateIndex
CREATE INDEX "quotations_studio_id_deleted_at_created_at_idx" ON "quotations"("studio_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "quotation_items_quotation_id_kind_position_idx" ON "quotation_items"("quotation_id", "kind", "position");

-- CreateIndex
CREATE INDEX "quotation_responses_studio_id_deleted_at_created_at_idx" ON "quotation_responses"("studio_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "quotation_responses_studio_id_phone_idx" ON "quotation_responses"("studio_id", "phone");

-- CreateIndex
CREATE INDEX "quotation_responses_submit_ip_created_at_idx" ON "quotation_responses"("submit_ip", "created_at");

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_responses" ADD CONSTRAINT "quotation_responses_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_responses" ADD CONSTRAINT "quotation_responses_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

