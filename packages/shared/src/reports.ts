// The Reports page: the money of a period, and of each booking or event. It only reads what Billing,
// Expenses and Bookings already store. All amounts are in paise.
import { z } from 'zod'
import type { InvoiceEffectiveStatus } from './enums'
import { dateSchema } from './validators'

const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v)

/** The dates asked for; either end may be left open. */
export const reportQuerySchema = z.object({
  from: z.preprocess(blankToUndefined, dateSchema.optional()),
  to: z.preprocess(blankToUndefined, dateSchema.optional()),
})
export type ReportRange = z.output<typeof reportQuerySchema>

// ---------------------------------------------------------------- the chart's slots

export type ReportStep = 'day' | 'week' | 'month' | 'year'
export interface ReportSlot {
  from: string
  to: string
}

const DAY = 86_400_000
const at = (date: string) => Date.parse(`${date}T00:00:00Z`)
const iso = (time: number) => new Date(time).toISOString().slice(0, 10)

/** From `from` to `to`: days up to a month, weeks up to three months, then months (years past five years). */
export function reportSlots(from: string, to: string): { step: ReportStep; slots: ReportSlot[] } {
  const start = at(from)
  const end = at(to)
  const days = Math.round((end - start) / DAY) + 1
  const step: ReportStep = days <= 31 ? 'day' : days <= 92 ? 'week' : days <= 1830 ? 'month' : 'year'
  const slots: ReportSlot[] = []
  for (let t = start; t <= end; ) {
    const d = new Date(t)
    const next =
      step === 'day'
        ? t + DAY
        : step === 'week'
          ? t + 7 * DAY
          : step === 'month'
            ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
            : Date.UTC(d.getUTCFullYear() + 1, 0, 1)
    slots.push({ from: iso(t), to: iso(Math.min(next - DAY, end)) })
    t = next
  }
  return { step, slots }
}

// ---------------------------------------------------------------- which booking or event money belongs to

export interface ReportBookingRef {
  id: string
  phone: string
  from: string
  to: string
}
export interface ReportEventRef {
  id: string
  phone: string
  date: string
}

const key = (phone: string) => phone.replace(/\D/g, '').slice(-10)

/**
 * Tells which booking or event an invoice or expense belongs to: 'booking:<id>', 'event:<id>', or null.
 * An invoice made from a booking belongs to it. One linked to an event belongs to the same customer's booking
 * on that date, else to the event. With neither, it belongs to the customer's booking only when they have
 * exactly one (never a guess between two).
 */
export function reportJobs(bookings: ReportBookingRef[], events: ReportEventRef[]) {
  const booking = new Map(bookings.map((b) => [b.id, b]))
  const event = new Map(events.map((e) => [e.id, e]))
  const ofCustomer = new Map<string, ReportBookingRef[]>()
  for (const b of bookings) ofCustomer.set(key(b.phone), [...(ofCustomer.get(key(b.phone)) ?? []), b])

  return (item: { phone: string; bookingId?: string | null; eventId?: string | null }): string | null => {
    // An invoice of a deleted booking is not moved to another one.
    if (item.bookingId) return booking.has(item.bookingId) ? `booking:${item.bookingId}` : null
    const e = item.eventId ? event.get(item.eventId) : undefined
    if (e) {
      const same = ofCustomer.get(key(e.phone))?.find((b) => b.from <= e.date && e.date <= b.to)
      return same ? `booking:${same.id}` : `event:${e.id}`
    }
    const only = ofCustomer.get(key(item.phone))
    return only?.length === 1 ? `booking:${only[0].id}` : null
  }
}

// ---------------------------------------------------------------- what the page is given

export interface ReportRevenueDto {
  collectedPaise: number
  /** Billing's "Outstanding": unpaid and not yet due. */
  outstandingPaise: number
  overduePaise: number
}
export interface ReportSpendDto {
  totalPaise: number
  paidPaise: number
  pendingPaise: number
}
export interface ReportSlotDto extends ReportSlot {
  revenuePaise: number
  expensePaise: number
}
export interface ReportJobDto {
  kind: 'booking' | 'event'
  id: string
  name: string
  customer: string
  date: string
  /** All the money of this booking or event, whenever it was paid. */
  collectedPaise: number
  outstandingPaise: number
  overduePaise: number
  expensePaise: number
  profitPaise: number
  invoiceCount: number
}
export interface ReportInvoiceDto {
  id: string
  number: string
  issueDate: string
  dueDate: string
  amountPaise: number
  paidPaise: number
  status: InvoiceEffectiveStatus
  /** The newer invoice that replaced this one (it is then not counted), as on the Billing page. */
  replacedBy: string | null
}
export interface ReportJobDetailDto extends ReportJobDto {
  expensePaidPaise: number
  expensePendingPaise: number
  invoices: ReportInvoiceDto[]
}
export interface ReportOverviewDto {
  revenue: ReportRevenueDto
  expenses: ReportSpendDto
  /** Revenue collected − expenses (paid and pending). */
  profitPaise: number
  /** Bookings whose event date is in the period. */
  bookings: number
  /** Quotations sent or received in the period, and how many of them became a booking. */
  quotations: { total: number; booked: number }
  step: ReportStep
  trend: ReportSlotDto[]
  byCategory: (ReportSpendDto & { name: string })[]
  byCustomer: (ReportSpendDto & { customerId: string; name: string; phone: string })[]
  jobs: ReportJobDto[]
}
