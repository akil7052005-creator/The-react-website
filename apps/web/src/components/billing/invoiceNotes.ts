import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@weddyzone/shared'

/** The note as saved: a "Pay by: UPI" line (when a payment method is picked) above what was typed. Nothing picked or typed = no note. */
export function composeNotes(payBy: PaymentMethod | null, typed?: string) {
  const text = [payBy ? `Pay by: ${PAYMENT_METHOD_LABELS[payBy]}` : '', typed?.trim() ?? ''].filter(Boolean).join('\n')
  return text || undefined
}
