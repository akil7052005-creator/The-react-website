-- Invoices remember the GSTIN printed on them when tax was on as they were made (empty = no tax lines, as before). Additive: every invoice already made stays as it is, with no tax lines.
ALTER TABLE "invoices" ADD COLUMN "supplier_gstin" TEXT;
