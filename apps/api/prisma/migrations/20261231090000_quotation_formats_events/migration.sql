-- Customer quotation templates ("Customize format") and extra events in one quotation. Additive only: two new tables and two new
-- empty columns. Every quotation already made keeps format_id empty (the built-in Classic design) and has no extra events, so
-- nothing about it changes.

-- CreateTable
CREATE TABLE "quotation_formats" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quotation_formats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_quotation_events" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "event" TEXT NOT NULL,
    "event_date" DATE NOT NULL,
    "end_date" DATE,
    "location" TEXT NOT NULL,

    CONSTRAINT "customer_quotation_events_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "customer_quotations" ADD COLUMN "format_id" UUID;

-- AlterTable
ALTER TABLE "customer_quotation_items" ADD COLUMN "event_id" UUID;

-- CreateIndex
CREATE INDEX "quotation_formats_studio_id_idx" ON "quotation_formats"("studio_id");

-- CreateIndex
CREATE INDEX "customer_quotation_events_quotation_id_position_idx" ON "customer_quotation_events"("quotation_id", "position");

-- CreateIndex
CREATE INDEX "customer_quotations_format_id_idx" ON "customer_quotations"("format_id");

-- AddForeignKey
ALTER TABLE "quotation_formats" ADD CONSTRAINT "quotation_formats_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_quotation_events" ADD CONSTRAINT "customer_quotation_events_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "customer_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_quotations" ADD CONSTRAINT "customer_quotations_format_id_fkey" FOREIGN KEY ("format_id") REFERENCES "quotation_formats"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_quotation_items" ADD CONSTRAINT "customer_quotation_items_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "customer_quotation_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
