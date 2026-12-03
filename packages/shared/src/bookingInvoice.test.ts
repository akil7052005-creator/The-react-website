import { describe, expect, it } from 'vitest'
import { bookingInvoiceDescription, bookingInvoiceRatePaise, bookingInvoiceSchema } from './bookingInvoice'
import { computeLine } from './gst'

const total = (rate: number, gstRate: number, supply: 'INTRA' | 'INTER') => computeLine({ qty: 1, ratePaise: rate, gstRate }, supply).totalPaise

describe('invoice from a booking', () => {
  it('a price that includes GST: the invoice total is the price (CGST + SGST and IGST)', () => {
    expect(bookingInvoiceRatePaise(10_000_000, 18, true, 'INTRA')).toBe(8_474_576)
    expect(total(8_474_576, 18, 'INTRA')).toBe(10_000_000)
    expect(total(bookingInvoiceRatePaise(10_000_000, 18, true, 'INTER'), 18, 'INTER')).toBe(10_000_000)
  })

  it('for any price and GST rate the total is the price, or 1 paisa from it', () => {
    for (const supply of ['INTRA', 'INTER'] as const) {
      for (const gst of [5, 12, 18, 28]) {
        for (let price = 100; price <= 20_000_000; price += 99_999) {
          const t = total(bookingInvoiceRatePaise(price, gst, true, supply), gst, supply)
          expect(Math.abs(t - price), `${price} at ${gst}% ${supply}`).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  it('GST added on top, or no GST: the rate is the price', () => {
    expect(bookingInvoiceRatePaise(10_000_000, 18, false, 'INTRA')).toBe(10_000_000)
    expect(bookingInvoiceRatePaise(10_000_000, 0, true, 'INTRA')).toBe(10_000_000)
  })

  it('describes the booking, with its dates', () => {
    expect(bookingInvoiceDescription({ eventName: 'Wedding', eventDate: '2027-01-02', endDate: '2027-01-04' })).toBe('Photography services – Wedding (2 – 4 Jan 2027)')
    expect(bookingInvoiceDescription({ eventName: 'Reception', eventDate: '2027-01-02' })).toBe('Photography services – Reception (2 Jan 2027)')
    expect(bookingInvoiceDescription({ eventName: 'x'.repeat(300), eventDate: '2027-01-02' }).length).toBe(200)
  })

  it('validates the form: price, GST rate, due date; nothing received is the same as empty', () => {
    const body = { bookingId: '11111111-1111-4111-8111-111111111111', issueDate: '2026-12-03', dueDate: '2026-12-18', placeOfSupply: '33', description: 'Wedding', amount: '100000', gstRate: '18' }
    expect(bookingInvoiceSchema.parse(body)).toMatchObject({ amount: 100000, gstRate: 18, priceIncludesGst: true, sac: '998386' })
    expect(bookingInvoiceSchema.parse(body).received).toBeUndefined()
    expect(bookingInvoiceSchema.parse({ ...body, received: 0 }).received).toBeUndefined()
    expect(bookingInvoiceSchema.parse({ ...body, received: '10000' }).received).toBe(10000)
    expect(bookingInvoiceSchema.safeParse({ ...body, dueDate: '2026-12-01' }).success).toBe(false)
    expect(bookingInvoiceSchema.safeParse({ ...body, gstRate: 7 }).success).toBe(false)
    expect(bookingInvoiceSchema.safeParse({ ...body, amount: 0 }).success).toBe(false)
  })
})
