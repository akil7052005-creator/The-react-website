import { describe, expect, it } from 'vitest'
import {
  quotationDiscountLabel,
  quotationFinalPaise,
  quotationPrefill,
  quotationResponseSchema,
  quotationSchema,
  storedDiscountValue,
} from './quotations'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const base = { title: 'Photography and videography', services: [{ label: 'Candid photography' }], price: 90000 }

describe('offer calculation', () => {
  it('percent off, rounded to the paisa; amount off; never below zero; none is the price', () => {
    expect(quotationFinalPaise(9_000_000, 'PERCENT', 10)).toBe(8_100_000)
    expect(quotationFinalPaise(99_999, 'PERCENT', 15)).toBe(84_999)
    expect(quotationFinalPaise(9_000_000, 'AMOUNT', 500_000)).toBe(8_500_000)
    expect(quotationFinalPaise(100, 'AMOUNT', 500)).toBe(0)
    expect(quotationFinalPaise(9_000_000, 'NONE', 10)).toBe(9_000_000)
    expect(quotationFinalPaise(9_000_000, 'PERCENT', 0)).toBe(9_000_000)
  })

  it('labels the discount for the offer badge', () => {
    expect(quotationDiscountLabel('PERCENT', 15)).toBe('15% off')
    expect(quotationDiscountLabel('AMOUNT', 1_000_000)).toBe('₹10,000 off')
    expect(quotationDiscountLabel('NONE', 0)).toBeNull()
  })

  it('stores percent as a whole number and ₹ as paise', () => {
    expect(storedDiscountValue({ discountType: 'PERCENT', discountValue: 12 })).toBe(12)
    expect(storedDiscountValue({ discountType: 'AMOUNT', discountValue: 5000.5 })).toBe(500_050)
    expect(storedDiscountValue({ discountType: 'NONE', discountValue: 99 })).toBe(0)
  })
})

describe('quotation form', () => {
  it('needs a title, one description and a price; items, offer and contact are optional', () => {
    const r = quotationSchema.safeParse(base)
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ items: [], discountType: 'NONE', active: true })
    const bad = quotationSchema.safeParse({ title: ' ', services: [], price: 0 })
    expect(bad.success).toBe(false)
    const paths = bad.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['title', 'services', 'price']))
  })

  it('checks the discount: whole percent 1–99, ₹ less than the price', () => {
    expect(quotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 10 }).success).toBe(true)
    expect(quotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 100 }).success).toBe(false)
    expect(quotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: 12.5 }).success).toBe(false)
    expect(quotationSchema.safeParse({ ...base, discountType: 'PERCENT', discountValue: '' }).success).toBe(false)
    expect(quotationSchema.safeParse({ ...base, discountType: 'AMOUNT', discountValue: 90000 }).success).toBe(false)
    expect(quotationSchema.safeParse({ ...base, discountType: 'AMOUNT', discountValue: 5000 }).success).toBe(true)
  })

  it('refuses the same description twice; cleans contact details', () => {
    const dup = quotationSchema.safeParse({ ...base, services: [{ label: 'Drone' }, { label: ' drone ' }] })
    expect(dup.error?.issues[0].path).toEqual(['services', 1, 'label'])
    const r = quotationSchema.parse({ ...base, contactPhone: '+91 98765-43210', contactEmail: 'Hello@Studio.IN', contactWebsite: 'www.studio.in', contactName: '' })
    expect(r).toMatchObject({ contactPhone: '+919876543210', contactEmail: 'hello@studio.in', contactWebsite: 'https://www.studio.in' })
    expect(r.contactName).toBeUndefined()
    expect(quotationSchema.safeParse({ ...base, contactPhone: '12345' }).success).toBe(false)
  })
})

describe('customer form', () => {
  const ok = { name: 'Divya', phone: '98402 55555', event: 'Wedding', location: 'Chennai', eventDate: '2027-02-10', serviceIds: [uuid(1)] }

  it('accepts a valid response and stores the phone with +91', () => {
    const r = quotationResponseSchema.parse(ok)
    expect(r.phone).toBe('+919840255555')
    expect(r.endDate).toBeUndefined()
  })

  it('needs every required field, a 10-digit phone and at least one service', () => {
    const r = quotationResponseSchema.safeParse({ name: '', phone: '12345', event: '', location: '', eventDate: '', serviceIds: [] })
    const paths = r.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['name', 'phone', 'event', 'location', 'eventDate', 'serviceIds']))
    expect(r.error!.issues.find((i) => i.path[0] === 'serviceIds')?.message).toBe('Choose at least one service')
  })

  it('end date on or after the event date', () => {
    expect(quotationResponseSchema.safeParse({ ...ok, endDate: '2027-02-10' }).success).toBe(true)
    expect(quotationResponseSchema.safeParse({ ...ok, endDate: '2027-02-12' }).success).toBe(true)
    const r = quotationResponseSchema.safeParse({ ...ok, endDate: '2027-02-09' })
    expect(r.error?.issues[0]).toMatchObject({ path: ['endDate'], message: 'End date must be on or after the event date' })
  })

  it('drops control characters from what the customer types', () => {
    expect(quotationResponseSchema.parse({ ...ok, name: ' Div\u0000ya\u0007 ' }).name).toBe('Divya')
  })
})

describe('Add booking prefill', () => {
  it('maps a response to the booking form (₹, phone without +91)', () => {
    expect(quotationPrefill({ id: uuid(9), name: 'Divya', phone: '+919840255555', event: 'Wedding', eventDate: '2027-02-10', finalPricePaise: 8_100_000 })).toEqual({
      responseId: uuid(9),
      customerName: 'Divya',
      phone: '9840255555',
      eventName: 'Wedding',
      eventDate: '2027-02-10',
      orderPrice: 81_000,
    })
  })
})
