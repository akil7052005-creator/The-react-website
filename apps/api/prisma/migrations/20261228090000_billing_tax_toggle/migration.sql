-- Settings → Billing & tax → "Enable tax on invoices". The studio's own choice; empty = it never chose, so it follows whether a GSTIN is saved. Additive: no data is changed.
ALTER TABLE "studios" ADD COLUMN "tax_enabled" BOOLEAN;
