import { describe, expect, it } from 'vitest'
import {
  cleanCqText,
  cqDate,
  cqDateRange,
  cqFinalPaise,
  cqIconFor,
  cqNumber,
  cqOfferActive,
  cqOfferLines,
  cqTotalBox,
  cqRupees,
  cqStoredDiscount,
  customerQuotationSchema,
  studioInitials,
  type CqOffer,
} from './customerQuotations'

const base = {
  customerName: 'Divya Raman',
  phone: '98402 55555',
  event: 'Wedding',
  eventDate: '2027-02-01',
  location: 'Chennai',
  title: 'Photography and videography',
  descriptions: [{ label: 'Candid photography', quantity: 2 }],
  price: 60000,
}
const offer = (o: Partial<CqOffer>): CqOffer => ({ offerText: null, discountType: 'NONE', discountValue: 0, offerValidTill: null, ...o })

describe('offer: calculation and expiry', () => {
  it('10% off ₹60,000 is ₹54,000; ₹ off; never below zero', () => {
    expect(cqFinalPaise(6_000_000, offer({ discountType: 'PERCENT', discountValue: 10 }), '2026-12-01')).toBe(5_400_000)
    expect(cqFinalPaise(6_000_000, offer({ discountType: 'AMOUNT', discountValue: 500_000 }), '2026-12-01')).toBe(5_500_000)
    expect(cqFinalPaise(6_000_000, offer({ discountType: 'PERCENT', discountValue: 100 }), '2026-12-01')).toBe(0)
    expect(cqFinalPaise(100, offer({ discountType: 'AMOUNT', discountValue: 500 }), '2026-12-01')).toBe(0)
  })

  it('an offer counts until the end of its valid-till day, then the full price is used', () => {
    const o = offer({ discountType: 'PERCENT', discountValue: 10, offerValidTill: '2026-12-31' })
    expect(cqOfferActive(o, '2026-12-31')).toBe(true)
    expect(cqOfferActive(o, '2027-01-01')).toBe(false)
    expect(cqFinalPaise(6_000_000, o, '2027-01-01')).toBe(6_000_000)
    expect(cqOfferLines(6_000_000, o, '2027-01-01')).toBeNull()
  })

  it('the offer box lines: "15% off → ₹85,000", then the offer text once (no "if booked before…")', () => {
    const o = offer({ discountType: 'PERCENT', discountValue: 15, offerValidTill: '2026-12-31', offerText: 'Book before 31st December' })
    expect(cqOfferLines(10_000_000, o, '2026-12-01')).toEqual({ headline: '15% off → ₹85,000', detail: 'Book before 31st December' })
    expect(cqOfferLines(10_000_000, offer({ discountType: 'AMOUNT', discountValue: 500_000 }), '2026-12-01')).toEqual({ headline: '₹5,000 off → ₹95,000', detail: null })
    expect(cqOfferLines(6_000_000, offer({ offerText: 'Free pre-wedding shoot' }), '2026-12-01')).toEqual({ headline: 'Free pre-wedding shoot', detail: null })
    expect(cqOfferLines(6_000_000, offer({}), '2026-12-01')).toBeNull()
  })

  it('the TOTAL boxes: with a discount the big TOTAL is what is paid, the small box what it was', () => {
    const o = offer({ discountType: 'PERCENT', discountValue: 10, offerText: 'Early booking', offerValidTill: '2026-12-31' })
    expect(cqTotalBox(20_000_000, o, '2026-12-01')).toEqual({ totalPaise: 18_000_000, offer: { headline: 'Original amount: ₹2,00,000', applied: '10% off applied', detail: 'Early booking' } })
    expect(cqTotalBox(10_000_000, offer({ discountType: 'AMOUNT', discountValue: 500_000 }), '2026-12-01')).toEqual({ totalPaise: 9_500_000, offer: { headline: 'Original amount: ₹1,00,000', applied: '₹5,000 off applied', detail: null } })
    expect(cqTotalBox(6_000_000, offer({ discountType: 'PERCENT', discountValue: 100 }), '2026-12-01').totalPaise).toBe(0)
  })

  it('no discount: the TOTAL is the price and nothing says "reduced from" (an offer text alone stays as it was)', () => {
    expect(cqTotalBox(6_000_000, offer({}), '2026-12-01')).toEqual({ totalPaise: 6_000_000, offer: null })
    expect(cqTotalBox(6_000_000, offer({ offerText: 'Free pre-wedding shoot' }), '2026-12-01')).toEqual({ totalPaise: 6_000_000, offer: { headline: 'Free pre-wedding shoot', detail: null } })
    const expired = offer({ discountType: 'PERCENT', discountValue: 10, offerValidTill: '2026-12-31' })
    expect(cqTotalBox(6_000_000, expired, '2027-01-01')).toEqual({ totalPaise: 6_000_000, offer: null })
  })

  it('the amount the customer pays is the same as before: only which figure is shown where changed', () => {
    const o = offer({ discountType: 'PERCENT', discountValue: 15, offerText: 'Book before 31st December' })
    expect(cqTotalBox(10_000_000, o, '2026-12-01').totalPaise).toBe(cqFinalPaise(10_000_000, o, '2026-12-01'))
    expect(cqOfferLines(10_000_000, o, '2026-12-01')).toEqual({ headline: '15% off → ₹85,000', detail: 'Book before 31st December' })
  })
})

describe('formats', () => {
  it('Indian rupees with /-; dates; date ranges', () => {
    expect(cqRupees(12_000_000)).toBe('₹1,20,000/-')
    expect(cqRupees(6_000_050)).toBe('₹60,000.50/-')
    expect(cqDate('2027-02-01')).toBe('1 Feb 2027')
    expect(cqDateRange('2027-02-01')).toBe('1 Feb 2027')
    expect(cqDateRange('2027-02-01', '2027-02-02')).toBe('1 – 2 Feb 2027')
    expect(cqDateRange('2027-01-30', '2027-02-02')).toBe('30 Jan – 2 Feb 2027')
    expect(cqDateRange('2026-12-31', '2027-01-01')).toBe('31 Dec 2026 – 1 Jan 2027')
  })

  it('numbering: studio initials and four digits', () => {
    expect(studioInitials('Nakshathra Studio')).toBe('NS')
    expect(studioInitials('Golden Hour Studio')).toBe('GHS')
    expect(studioInitials('Pixels')).toBe('PI')
    expect(studioInitials('ஒளி')).toBe('QT')
    expect(cqNumber('NS', 1)).toBe('NS-0001')
    expect(cqNumber('NS', 12345)).toBe('NS-12345')
  })

  it('icons by keyword', () => {
    expect(cqIconFor('Traditional photography')).toBe('camera')
    expect(cqIconFor('Traditional videography')).toBe('video')
    expect(cqIconFor('Candid photography')).toBe('aperture')
    expect(cqIconFor('Drone coverage')).toBe('drone')
    expect(cqIconFor('LED wall')).toBe('sparkles')
  })

  it('trims and collapses spaces', () => {
    expect(cleanCqText('  Divya   Raman \n ')).toBe('Divya Raman')
    expect(cleanCqText('1 album  ( 40 sheets )')).toBe('1 album (40 sheets)')
    expect(cleanCqText('Photos [ 2 sets ] and { video }')).toBe('Photos [2 sets] and {video}')
  })
})

describe('validation', () => {
  it('accepts a valid quotation; phone stored with +91; quantity defaults to 1; empty icon = auto', () => {
    const r = customerQuotationSchema.parse({ ...base, descriptions: [{ label: '  Drone ', icon: '' }] })
    expect(r).toMatchObject({ phone: '+919840255555', items: [], discountType: 'NONE' })
    expect(r.descriptions[0]).toEqual({ id: undefined, label: 'Drone', quantity: 1, icon: undefined })
  })

  it('requires the customer fields, a title, a description and a price', () => {
    const r = customerQuotationSchema.safeParse({ customerName: '', phone: '123', event: '', eventDate: '', location: '', title: '', descriptions: [], price: 0 })
    const paths = r.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['customerName', 'phone', 'event', 'eventDate', 'location', 'title', 'descriptions', 'price']))
  })

  it('quantity 1–99; end date on/after the event date', () => {
    expect(customerQuotationSchema.safeParse({ ...base, descriptions: [{ label: 'A', quantity: 0 }] }).success).toBe(false)
    expect(customerQuotationSchema.safeParse({ ...base, descriptions: [{ label: 'A', quantity: 100 }] }).success).toBe(false)
    expect(customerQuotationSchema.safeParse({ ...base, descriptions: [{ label: 'A', quantity: 99 }] }).success).toBe(true)
    expect(customerQuotationSchema.safeParse({ ...base, endDate: '2027-01-31' }).error?.issues[0].path).toEqual(['endDate'])
    expect(customerQuotationSchema.safeParse({ ...base, endDate: '2027-02-01' }).success).toBe(true)
  })

  it('discount: % 1–100, ₹ less than the price', () => {
    expect(customerQuotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 100 }).success).toBe(true)
    expect(customerQuotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 101 }).success).toBe(false)
    expect(customerQuotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 0 }).success).toBe(false)
    expect(customerQuotationSchema.safeParse({ ...base, discountType: 'AMOUNT', discountValue: 60000 }).success).toBe(false)
    const ok = customerQuotationSchema.parse({ ...base, discountType: 'AMOUNT', discountValue: 5000.5 })
    expect(cqStoredDiscount(ok)).toBe(500_050)
  })
})
