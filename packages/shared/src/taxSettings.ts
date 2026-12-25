// Settings → Billing & tax → "Enable tax on invoices". Tax lines (Taxable value and CGST + SGST, or IGST) go on a
// studio's new invoices only when the toggle is on AND a GSTIN is saved. Studios that never touch the toggle keep
// today's invoice (no tax lines).

import { z } from 'zod'
import { gstinSchema } from './gstin'

/**
 * Whether the toggle shows ON. `taxEnabled` is null until the studio chooses: then it follows the GSTIN (a studio
 * with a GSTIN starts ON, one without starts OFF). Without a GSTIN it can never be ON.
 */
export function taxIsOn(studio: { gstin: string | null; taxEnabled: boolean | null }): boolean {
  return Boolean(studio.gstin) && studio.taxEnabled !== false
}

export interface TaxSettingsDto {
  /** What the toggle shows. */
  enabled: boolean
  /** The studio's saved GSTIN, or null when none is on file. */
  gstin: string | null
}

/**
 * What the page sends. `enabled`: the toggle. `gstin`: a GSTIN to save (the inline form that opens when a studio with
 * none turns tax on sends both, so the GSTIN is saved and the toggle turns on in one step).
 */
export const taxSettingsSchema = z
  .object({
    enabled: z.boolean({ error: 'Choose on or off' }).optional(),
    gstin: gstinSchema.optional(),
  })
  .refine((v) => v.enabled !== undefined || v.gstin !== undefined, { message: 'Nothing to save' })
export type TaxSettingsInput = z.input<typeof taxSettingsSchema>
export type TaxSettingsOutput = z.output<typeof taxSettingsSchema>

/**
 * The GSTIN to print on an invoice made now, or null when tax is off for the studio: the invoice then shows no
 * tax lines. It is saved on the invoice, so later changes to the toggle or the GSTIN never alter invoices already made.
 */
export function supplierGstinFor(studio: { gstin: string | null; taxEnabled: boolean | null }): string | null {
  return taxIsOn(studio) ? studio.gstin : null
}

export interface InvoiceTaxRow {
  label: string
  amountPaise: number
}

/**
 * The tax lines an invoice shows above its total: Taxable value, then CGST and SGST (the customer is in the studio's
 * state) or IGST alone (another state), never both. Nothing when tax was off as the invoice was made.
 */
export function invoiceTaxRows(inv: {
  supplierGstin?: string | null
  supplyType: 'INTRA' | 'INTER'
  subtotalPaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  items?: { gstRate: number }[]
}): InvoiceTaxRow[] {
  if (!inv.supplierGstin) return []
  // One GST rate on the whole invoice is named on the line ("CGST (9%)"); mixed rates are left out.
  const rates = [...new Set((inv.items ?? []).map((i) => i.gstRate))]
  const at = (divisor: number) => (rates.length === 1 ? ` (${rates[0] / divisor}%)` : '')
  const taxable = { label: 'Taxable value', amountPaise: inv.subtotalPaise }
  if (inv.supplyType === 'INTRA') {
    return [taxable, { label: `CGST${at(2)}`, amountPaise: inv.cgstPaise }, { label: `SGST${at(2)}`, amountPaise: inv.sgstPaise }]
  }
  return [taxable, { label: `IGST${at(1)}`, amountPaise: inv.igstPaise }]
}
