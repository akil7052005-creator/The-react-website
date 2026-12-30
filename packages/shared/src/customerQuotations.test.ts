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
    expect(r.descriptions[0]).toEqual({ id: undefined, label: 'Drone', quantity: 1, icon: undefined, notes: [] })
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

describe('more than one event', () => {
  const extra = { event: 'Reception', eventDate: '2027-02-02', location: 'Madurai', descriptions: [{ label: 'Drone', quantity: 1 }] }
  const parse = (over: object) => customerQuotationSchema.safeParse({ ...base, ...over })
  const issues = (r: ReturnType<typeof parse>) => Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]))

  it('a quotation with no extra events is as it always was', () => {
    const r = parse({})
    expect(r.success).toBe(true)
    expect(r.data?.extraEvents).toEqual([])
    expect(r.data?.formatId).toBeUndefined()
  })

  it('an extra event needs its own event name, date, location and at least one description', () => {
    expect(parse({ extraEvents: [extra] }).success).toBe(true)
    const e = issues(parse({ extraEvents: [{ event: '', eventDate: '', location: '', descriptions: [] }] }))
    expect(e['extraEvents.0.event']).toMatch(/required/i)
    expect(e['extraEvents.0.location']).toMatch(/required/i)
    expect(e['extraEvents.0.descriptions']).toMatch(/at least one description/i)
    expect(Object.keys(e).some((k) => k.startsWith('extraEvents.0.eventDate'))).toBe(true)
  })

  it('an extra event’s end date cannot be before its date', () => {
    expect(issues(parse({ extraEvents: [{ ...extra, endDate: '2027-02-01' }] }))['extraEvents.0.endDate']).toMatch(/on or after/i)
    expect(parse({ extraEvents: [{ ...extra, endDate: '2027-02-02' }] }).success).toBe(true)
  })

  it('at most 6 events in all (5 extra) and 60 descriptions across them', () => {
    expect(parse({ extraEvents: Array.from({ length: 5 }, () => extra) }).success).toBe(true)
    expect(parse({ extraEvents: Array.from({ length: 6 }, () => extra) }).success).toBe(false)
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Item ${i}`, quantity: 1 }))
    expect(parse({ descriptions: many(30), extraEvents: [{ ...extra, descriptions: many(30) }] }).success).toBe(true)
    expect(issues(parse({ descriptions: many(31), extraEvents: [{ ...extra, descriptions: many(30) }] })).descriptions).toMatch(/at most 60/i)
  })

  it('the template is an optional id; empty means the built-in design', () => {
    expect(parse({ formatId: '' }).data?.formatId).toBeUndefined()
    expect(parse({ formatId: '8c1e0c2e-5a53-4a52-9a0e-3a3a3a3a3a3a' }).success).toBe(true)
    expect(parse({ formatId: 'not-an-id' }).success).toBe(false)
  })
})

describe('notes under a description', () => {
  const parse = (over: object) => customerQuotationSchema.safeParse({ ...base, ...over })

  it('a description without notes is as it always was', () => {
    expect(parse({}).data?.descriptions[0].notes).toEqual([])
  })

  it('the box text becomes one point per line; blank lines go and each point is tidied', () => {
    const r = parse({ descriptions: [{ label: 'Candid photography', quantity: 1, notes: '  Both days \n\n2   photographers\r\n   ' }] })
    expect(r.data?.descriptions[0].notes).toEqual(['Both days', '2 photographers'])
  })

  it('a list of points is accepted as it is (the saved form)', () => {
    expect(parse({ descriptions: [{ label: 'Drone', quantity: 1, notes: ['One drone', ''] }] }).data?.descriptions[0].notes).toEqual(['One drone'])
  })

  it('at most 8 points of 120 characters each', () => {
    const many = Array.from({ length: 9 }, (_, i) => `Point ${i}`).join('\n')
    expect(parse({ descriptions: [{ label: 'Drone', quantity: 1, notes: many }] }).success).toBe(false)
    expect(parse({ descriptions: [{ label: 'Drone', quantity: 1, notes: 'x'.repeat(121) }] }).success).toBe(false)
    expect(parse({ descriptions: [{ label: 'Drone', quantity: 1, notes: Array.from({ length: 8 }, () => 'x'.repeat(120)).join('\n') }] }).success).toBe(true)
  })

  it('an extra event’s descriptions have notes too', () => {
    const r = parse({ extraEvents: [{ event: 'Reception', eventDate: '2027-02-02', location: 'Madurai', descriptions: [{ label: 'Drone', quantity: 1, notes: 'Evening only' }] }] })
    expect(r.data?.extraEvents[0].descriptions[0].notes).toEqual(['Evening only'])
  })
})
