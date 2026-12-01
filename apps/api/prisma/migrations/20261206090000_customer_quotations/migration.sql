-- CreateTable
CREATE TABLE "customer_quotations" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "event_date" DATE NOT NULL,
    "end_date" DATE,
    "location" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "offer_text" TEXT,
    "discount_type" TEXT NOT NULL DEFAULT 'NONE',
    "discount_value" INTEGER NOT NULL DEFAULT 0,
    "offer_valid_till" DATE,
    "contact_name" TEXT,
    "contact_role" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "contact_website" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "booking_id" UUID,
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "customer_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_quotation_items" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "quantity" INTEGER,
    "icon" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "customer_quotation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_quotation_versions" (
    "id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "data_snapshot" JSONB NOT NULL,
    "image_key" TEXT NOT NULL,
    "pdf_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_quotation_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_quote_settings" (
    "studio_id" UUID NOT NULL,
    "tagline" TEXT,
    "brand_colour" TEXT,
    "contact_name" TEXT,
    "contact_role" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "studio_quote_settings_pkey" PRIMARY KEY ("studio_id")
);

-- CreateIndex
CREATE INDEX "customer_quotations_studio_id_deleted_at_created_at_idx" ON "customer_quotations"("studio_id", "deleted_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_quotations_studio_id_seq_key" ON "customer_quotations"("studio_id", "seq");

-- CreateIndex
CREATE INDEX "customer_quotation_items_quotation_id_kind_position_idx" ON "customer_quotation_items"("quotation_id", "kind", "position");

-- CreateIndex
CREATE UNIQUE INDEX "customer_quotation_versions_quotation_id_version_key" ON "customer_quotation_versions"("quotation_id", "version");

-- AddForeignKey
ALTER TABLE "customer_quotations" ADD CONSTRAINT "customer_quotations_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_quotation_items" ADD CONSTRAINT "customer_quotation_items_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "customer_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_quotation_versions" ADD CONSTRAINT "customer_quotation_versions_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "customer_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_quote_settings" ADD CONSTRAINT "studio_quote_settings_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

