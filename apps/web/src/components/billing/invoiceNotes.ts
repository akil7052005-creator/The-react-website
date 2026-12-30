import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from '@weddyzone/shared'

/** The note as saved: a "Pay by: UPI, Bank transfer" line (when any method is ticked) above what was typed. Nothing ticked or typed = no note. */
export function composeNotes(payBy: PaymentMethod[], typed?: string) {
  const methods = PAYMENT_METHODS.filter((m) => payBy.includes(m)).map((m) => PAYMENT_METHOD_LABELS[m])
  const text = [methods.length ? `Pay by: ${methods.join(', ')}` : '', typed?.trim() ?? ''].filter(Boolean).join('\n')
  return text || undefined
}
