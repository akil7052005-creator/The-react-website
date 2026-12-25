import { useQuery } from '@tanstack/react-query'
import type { TaxSettingsDto } from '@weddyzone/shared'
import { api } from '../../lib/api'

/** Cache key of Settings → Billing & tax. The Settings card and the invoice forms share it. */
export const TAX_SETTINGS_KEY = ['settings', 'tax'] as const

/** Loads the studio's "Enable tax on invoices" setting. Only fetched while `enabled` (a form that is open). */
export function useTaxSettings(enabled = true) {
  return useQuery({ queryKey: TAX_SETTINGS_KEY, queryFn: () => api.get<TaxSettingsDto>('/settings/tax'), enabled })
}

/**
 * Whether an invoice form shows the Taxable value + CGST/SGST (or IGST) box: only when "Enable tax on invoices" is ON,
 * the same rule the server uses to decide if the new invoice carries tax lines. Until the setting has loaded (or if it
 * cannot be loaded) the box stays hidden, so a studio with tax off never sees lines its invoice will not have.
 * The form's maths and the invoice it creates are not affected: this only decides what the form shows.
 */
export function useShowTaxLines(enabled = true): boolean {
  const q = useTaxSettings(enabled)
  return q.data?.enabled === true
}
