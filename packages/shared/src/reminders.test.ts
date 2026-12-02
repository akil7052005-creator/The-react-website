import { describe, expect, it } from 'vitest'
import {
  bookingDue,
  bookingPayStatus,
  DEFAULT_REMINDER_TEMPLATES,
  formatReminderDate,
  formatReminderMoney,
  istDateTime,
  missingValuesMessage,
  renderReminder,
  reminderRetryDelayMs,
  reminderTemplateKey,
  toIstParts,
  usedPlaceholders,
} from './reminders'
import { bookingSchema, customerReminderSchema, selectionReminderSchema } from './schemas/reminders'

describe('reminder template rendering', () => {
  const payment = DEFAULT_REMINDER_TEMPLATES.find((t) => t.key === 'PAYMENT_DUE')!.body

  it('fills every placeholder with Indian money and short dates', () => {
    const r = renderReminder(payment, 'CUSTOMER', {
      name: 'Priya',
      due: formatReminderMoney(4500000),
      event: 'Wedding',
      event_date: formatReminderDate('2026-11-22'),
      studio: 'Lens Studio',
    })
    expect(r.missing).toEqual([])
    expect(r.text).toBe('Hi Priya, your balance of ₹45,000 for your Wedding on 22 Nov 2026 is due. Thank you! – Lens Studio')
  })

  it('lists missing values (and says which) instead of sending blanks', () => {
    const duty = DEFAULT_REMINDER_TEMPLATES.find((t) => t.key === 'DUTY_REMINDER')!.body
    const r = renderReminder(duty, 'STAFF', { staff_name: 'Arun', event: 'Wedding', event_date: '22 Nov 2026', studio: 'S', venue: '  ' })
    expect(r.missing).toEqual(['venue', 'report_time'])
    expect(missingValuesMessage(r.missing)).toBe('Missing values: Venue ({venue}), Report time ({report_time})')
  })

  it('{location} and {end_date}: filled when there, else nothing (never "missing") and the spaces/commas tidied', () => {
    const body = 'Hi {name}, your {event} on {event_date} – {end_date} at {location}, is booked. – {studio}'
    expect(renderReminder(body, 'CUSTOMER', { name: 'Ravi', event: 'Wedding', event_date: '2 Jan 2027', end_date: '5 Jan 2027', location: 'Chennai', studio: 'S' })).toEqual({ text: 'Hi Ravi, your Wedding on 2 Jan 2027 – 5 Jan 2027 at Chennai, is booked. – S', missing: [] })
    expect(renderReminder('Venue: {location}, Date: {event_date}.', 'CUSTOMER', { event_date: '2 Jan 2027' })).toEqual({ text: 'Venue:, Date: 2 Jan 2027.', missing: [] })
    expect(renderReminder('Your {event} ({location}) on {event_date}, {end_date}.\nSee you!  – {studio}', 'CUSTOMER', { event: 'Wedding', event_date: '2 Jan 2027', studio: 'S' }).text).toBe('Your Wedding on 2 Jan 2027.\nSee you!  – S')
    const staff = renderReminder('Hi {staff_name}, {event} at {location} till {end_date}', 'STAFF', { staff_name: 'Arun', event: 'Wedding', location: 'Sri Mahal' })
    expect(staff).toEqual({ text: 'Hi Arun, Wedding at Sri Mahal till', missing: [] })
  })

  it("leaves unknown or another audience's placeholders as written", () => {
    const r = renderReminder('Hi {name}, {gallery_link} {nickname} {Name}', 'CUSTOMER', { name: 'Ravi' })
    expect(r).toEqual({ text: 'Hi Ravi, {gallery_link} {nickname} {Name}', missing: [] })
    expect(usedPlaceholders('{name} {name} {due} {venue}', 'CUSTOMER')).toEqual(['name', 'due'])
  })

  it('formats money and dates the Indian way', () => {
    expect(formatReminderMoney(12000000)).toBe('₹1,20,000')
    expect(formatReminderMoney(4500050)).toBe('₹45,000.50')
    expect(formatReminderDate('2026-01-05')).toBe('5 Jan 2026')
    expect(formatReminderDate(null)).toBe('')
  })

  it('template names are unique by trimmed, lower-case name', () => {
    expect(reminderTemplateKey('  Payment   Due ')).toBe(reminderTemplateKey('payment due'))
  })
})

describe('booking Due and Status', () => {
  it('Due is order price minus everything paid', () => {
    expect(bookingDue(12000000, 0)).toBe(12000000)
    expect(bookingDue(12000000, 7500000)).toBe(4500000)
    expect(bookingDue(12000000, 12000000)).toBe(0)
    expect(bookingDue(12000000, 13000000)).toBe(0)
  })

  it('Unpaid → Partly paid → Paid', () => {
    expect(bookingPayStatus(12000000, 0)).toBe('UNPAID')
    expect(bookingPayStatus(12000000, 100)).toBe('PARTLY_PAID')
    expect(bookingPayStatus(12000000, 12000000)).toBe('PAID')
  })

  it('validates the booking form: Indian phone stored with +91, advance ≤ order price', () => {
    const ok = bookingSchema.parse({ customerName: 'Priya', phone: '98765 43210', eventName: 'Wedding', eventDate: '2026-12-01', orderPrice: '120000', advance: '' })
    expect(ok.phone).toBe('+919876543210')
    expect(ok.advance).toBe(0)
    const bad = bookingSchema.safeParse({ customerName: 'P', phone: '12345', eventName: 'W', eventDate: '2026-12-01', orderPrice: 100, advance: 200 })
    expect(bad.success).toBe(false)
    const paths = bad.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['phone', 'advance']))
    expect(bookingSchema.safeParse({ customerName: 'P', phone: '9876543210', eventName: 'W', eventDate: '2026-12-01', orderPrice: 0 }).success).toBe(false)
  })

  it('Event location and End date are optional; the end date is on or after the event date', () => {
    const base = { customerName: 'Priya', phone: '9876543210', eventName: 'Wedding', eventDate: '2027-01-02', orderPrice: '100000' }
    expect(bookingSchema.parse({ ...base, location: '', endDate: '' })).toMatchObject({ location: undefined, endDate: undefined })
    expect(bookingSchema.parse({ ...base, location: '  Sri  Mahal, Chennai ', endDate: '2027-01-05' })).toMatchObject({ location: 'Sri Mahal, Chennai', endDate: '2027-01-05' })
    const early = bookingSchema.safeParse({ ...base, endDate: '2027-01-01' })
    expect(early.success).toBe(false)
    expect(early.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['endDate', 'End date must be on or after the event date']])
    expect(bookingSchema.safeParse({ ...base, location: 'x'.repeat(201) }).success).toBe(false)
  })
})

describe('reminder timing', () => {
  it('reads date + time in India (UTC+5:30)', () => {
    const d = istDateTime('2026-11-22', '18:30')
    expect(d.toISOString()).toBe('2026-11-22T13:00:00.000Z')
    expect(toIstParts(d)).toEqual({ date: '2026-11-22', time: '18:30' })
  })

  it('retries wait 1, 5 then 15 minutes', () => {
    expect([1, 2, 3].map(reminderRetryDelayMs)).toEqual([60_000, 300_000, 900_000])
  })

  it('needs a date and time unless Send now', () => {
    expect(customerReminderSchema.safeParse({ body: 'Hi', sendNow: true }).success).toBe(true)
    const r = customerReminderSchema.safeParse({ body: 'Hi' })
    expect(r.error!.issues.map((i) => i.path.join('.'))).toEqual(['date', 'time'])
    const rep = selectionReminderSchema.parse({ body: 'Hi', sendNow: true, repeat: { everyDays: '2', times: '3' } })
    expect(rep.repeat).toEqual({ everyDays: 2, times: 3 })
  })
})
