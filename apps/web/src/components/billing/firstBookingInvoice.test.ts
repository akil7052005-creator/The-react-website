import { bookingInvoiceSchema, type BookingDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
import { firstInvoiceBody } from './firstBookingInvoice'

const booking = (extra: Partial<BookingDto> = {}) =>
  ({ id: '3b241101-e2bb-4255-8caf-4136c566a962', eventName: 'Wedding', eventDate: '2027-01-02', endDate: '2027-01-04', orderPricePaise: 10_000_000, paidPaise: 1_000_000, ...extra }) as BookingDto

describe('a new booking’s first invoice', () => {
  it('is the Create form as it opens: the booking’s price with GST inside, the advance received, due in 15 days', () => {
    const body = firstInvoiceBody(booking(), '33', '2026-12-08')!
    expect(body).toMatchObject({ amount: 100000, gstRate: 18, priceIncludesGst: true, placeOfSupply: '33', issueDate: '2026-12-08', dueDate: '2026-12-23', received: 10000, receivedMethod: 'UPI' })
    expect(body.description).toBe('Photography services – Wedding (2 – 4 Jan 2027)')
    // It passes the same checks as the form.
    expect(bookingInvoiceSchema.safeParse(body).success).toBe(true)
  })

  it('records nothing received when there was no advance', () => {
    const body = firstInvoiceBody(booking({ paidPaise: 0 }), '33', '2026-12-08')!
    expect(body).not.toHaveProperty('received')
    expect(bookingInvoiceSchema.safeParse(body).success).toBe(true)
  })

  it('a fully paid booking records no more than the invoice total (₹1,050 with GST inside is ₹1,049.99)', () => {
    const body = firstInvoiceBody(booking({ orderPricePaise: 105_000, paidPaise: 105_000 }), '33', '2026-12-08')!
    expect(body.received).toBe(1049.99)
    expect(firstInvoiceBody(booking({ orderPricePaise: 10_000_000, paidPaise: 10_000_000 }), '33', '2026-12-08')!.received).toBe(100000)
  })

  it('is not made without the studio’s state (it decides the GST) or without a price', () => {
    expect(firstInvoiceBody(booking(), null)).toBeNull()
    expect(firstInvoiceBody(booking(), '')).toBeNull()
    expect(firstInvoiceBody(booking({ orderPricePaise: 0 }), '33')).toBeNull()
  })
})
