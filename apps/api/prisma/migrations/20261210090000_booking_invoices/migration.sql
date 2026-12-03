-- Invoice from a booking (bookings table, Invoice column). Additive only: one new table. Rollback: prisma/rollbacks/20261210090000_booking_invoices.down.sql

-- CreateTable
CREATE TABLE "booking_invoices" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_invoices_invoice_id_key" ON "booking_invoices"("invoice_id");

-- CreateIndex
CREATE INDEX "booking_invoices_studio_id_booking_id_idx" ON "booking_invoices"("studio_id", "booking_id");

-- AddForeignKey
ALTER TABLE "booking_invoices" ADD CONSTRAINT "booking_invoices_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_invoices" ADD CONSTRAINT "booking_invoices_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

