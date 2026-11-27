-- CreateEnum
CREATE TYPE "ExpensePaymentMode" AS ENUM ('UPI', 'CASH', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('PAID', 'PENDING');

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_entries" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "event_id" UUID,
    "date" DATE NOT NULL,
    "payment_mode" "ExpensePaymentMode" NOT NULL,
    "status" "ExpenseStatus" NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "expense_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_items" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "note" TEXT,
    "position" INTEGER NOT NULL,

    CONSTRAINT "expense_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_attachments" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_studio_id_name_key_key" ON "expense_categories"("studio_id", "name_key");

-- CreateIndex
CREATE INDEX "expense_entries_studio_id_customer_id_deleted_at_idx" ON "expense_entries"("studio_id", "customer_id", "deleted_at");

-- CreateIndex
CREATE INDEX "expense_entries_studio_id_date_idx" ON "expense_entries"("studio_id", "date");

-- CreateIndex
CREATE INDEX "expense_items_category_id_idx" ON "expense_items"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_items_entry_id_position_key" ON "expense_items"("entry_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "expense_attachments_file_id_key" ON "expense_attachments"("file_id");

-- CreateIndex
CREATE INDEX "expense_attachments_entry_id_idx" ON "expense_attachments"("entry_id");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "expense_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_attachments" ADD CONSTRAINT "expense_attachments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "expense_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_attachments" ADD CONSTRAINT "expense_attachments_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Default categories for every existing studio (new studios get them on first use of Expenses).
INSERT INTO "expense_categories" ("id", "studio_id", "name", "name_key", "is_default")
SELECT gen_random_uuid(), s."id", c."name", lower(c."name"), true
FROM "studios" s
CROSS JOIN (VALUES ('Photographer salary', 1), ('Travel', 2), ('Food', 3), ('Stay', 4), ('Equipment rental', 5), ('Album printing', 6), ('Other', 7)) AS c("name", "ord")
ON CONFLICT ("studio_id", "name_key") DO NOTHING;
