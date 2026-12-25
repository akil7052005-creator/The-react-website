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
