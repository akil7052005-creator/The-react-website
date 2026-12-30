-- Short points (notes) under a description of a customer quotation. Additive: every existing row gets an empty list.
-- AlterTable
ALTER TABLE "customer_quotation_items" ADD COLUMN "notes" TEXT[] DEFAULT ARRAY[]::TEXT[];
