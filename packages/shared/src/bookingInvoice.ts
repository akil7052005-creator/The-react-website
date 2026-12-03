// Invoice from a booking (the bookings table's Invoice column): one line for the booking's price, with the
// GST either already inside that price or added on top. The result is an ordinary GST invoice in Billing.

import { z } from 'zod'
import { cqDateRange } from './customerQuotations'
import { DEFAULT_SAC, GST_RATES, PAYMENT_METHODS, type InvoiceEffectiveStatus } from './enums'
import { computeLine, type SupplyType } from './gst'
import { uuidSchema } from './schemas/common'
import { stateCodeSchema } from './schemas/studio'
import { amountSchema, dateSchema, optionalText, requiredText } from './validators'

export const bookingInvoiceSchema = z
  .object({
    bookingId: uuidSchema,
    issueDate: dateSchema,
    dueDate: dateSchema,
    placeOfSupply: stateCodeSchema,
    description: requiredText('Description', 200, 2),
    sac: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, 'SAC must be 4–8 digits')
      .default(DEFAULT_SAC),
    /** Rupees: the booking's price as the studio agreed it. */
    amount: amountSchema,
    gstRate: z.coerce.number().refine((n) => (GST_RATES as readonly number[]).includes(n), 'Select a GST rate'),
    priceIncludesGst: z.boolean().default(true),
    /** Rupees already received (advance and payments), recorded on the invoice. Empty or 0 = none. */
    received: z.preprocess((v) => (v === '' || v === null || v === undefined || Number(v) === 0 ? undefined : v), amountSchema.optional()),
    receivedMethod: z.enum(PAYMENT_METHODS, { error: 'Select how it was received' }).default('UPI'),
    notes: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (v.dueDate < v.issueDate) ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'Due date must be on or after the issue date' })
  })
export type BookingInvoiceInput = z.input<typeof bookingInvoiceSchema>
export type BookingInvoiceOutput = z.output<typeof bookingInvoiceSchema>

/** A booking's current invoice (cancelled invoices don't count). */
export interface BookingInvoiceDto {
  bookingId: string
  invoiceId: string
  number: string
  status: InvoiceEffectiveStatus
}

/**
 * The rate before GST (paise) for a line priced `amountPaise`. When the price already includes GST this is the
 * rate whose invoice total is that price again; CGST and SGST are rounded to the paisa, so for a few prices the
 * total can differ by 1 paisa.
 */
export function bookingInvoiceRatePaise(amountPaise: number, gstRate: number, includesGst: boolean, supplyType: SupplyType): number {
  if (!includesGst || gstRate === 0) return amountPaise
  const off = (rate: number) => Math.abs(computeLine({ qty: 1, ratePaise: rate, gstRate }, supplyType).totalPaise - amountPaise)
  const guess = Math.round((amountPaise * 100) / (100 + gstRate))
  let best = guess
  for (let rate = guess - 3; rate <= guess + 3; rate++) if (off(rate) < off(best)) best = rate
  return best
}

/** "Photography services – Wedding (2 – 4 Jan 2027)". */
export function bookingInvoiceDescription(b: { eventName: string; eventDate: string; endDate?: string | null }): string {
  return `Photography services – ${b.eventName} (${cqDateRange(b.eventDate, b.endDate)})`.slice(0, 200)
}
