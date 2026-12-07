import { describe, expect, it } from 'vitest'
import {
  DT_SEED,
  defaultTemplateSchema,
  dtAutoSendAt,
  dtBookingDaySlot,
  dtEffective,
  dtFormSlot,
  dtTimeLabel,
  dtTimingLabel,
  isUneditedStudioSeed,
  type DtBase,
} from './defaultTemplates'
import { DEFAULT_REMINDER_TEMPLATES, toIstParts } from './reminders'

const ist = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`)
const parts = (d: Date | null) => (d ? toIstParts(d) : null)
const base: DtBase = { type: 'CUSTOMER', message: 'Hi {name}', timingType: 'BEFORE_EVENT', days: 7, defaultTime: '10:00', sendingMode: 'MANUAL', active: true }
const none = { message: null, timingType: null, days: null, defaultTime: null, sendingMode: null, active: null }

describe('effective template (admin default + studio override)', () => {
  it('uses the admin version when the studio changed nothing', () => {
    expect(dtEffective(base, null)).toMatchObject({ message: 'Hi {name}', days: 7, sendingMode: 'MANUAL', active: true, edited: false, customised: false })
    expect(dtEffective(base, none)).toMatchObject({ edited: false, customised: false })
  })
  it('an edited copy wins over the admin wording; Auto/Manual and Off are the studio’s own', () => {
    const e = dtEffective(base, { ...none, message: 'Mine', defaultTime: '18:30', sendingMode: 'AUTO', active: false })
    expect(e).toMatchObject({ message: 'Mine', defaultTime: '18:30', sendingMode: 'AUTO', active: false, edited: true, customised: true })
  })
  it('admin Off hides it, unless the studio has its own edited copy', () => {
    expect(dtEffective({ ...base, active: false }, null).active).toBe(false)
    expect(dtEffective({ ...base, active: false }, { ...none, message: 'Mine' }).active).toBe(true)
  })
  it('only Customer templates can be Auto', () => {
    expect(dtEffective({ ...base, type: 'STAFF', sendingMode: 'AUTO' }, { ...none, sendingMode: 'AUTO' }).sendingMode).toBe('MANUAL')
  })
  it('booking-day timing has no days', () => {
    expect(dtEffective(base, { ...none, timingType: 'BOOKING_DAY' }).days).toBe(0)
    expect(dtEffective(base, { ...none, timingType: 'EVENT_DAY', days: 5 }).days).toBe(0)
  })
})

describe('timing → date and time', () => {
  const dates = { bookingDate: '2027-01-10', eventDate: '2027-02-01' }
  it('N days before / after the event at the default time', () => {
    const now = ist('2027-01-10', '09:00')
    expect(parts(dtAutoSendAt({ timingType: 'BEFORE_EVENT', days: 7, defaultTime: '10:00' }, dates, now))).toEqual({ date: '2027-01-25', time: '10:00' })
    expect(parts(dtAutoSendAt({ timingType: 'AFTER_EVENT', days: 3, defaultTime: '18:00' }, dates, now))).toEqual({ date: '2027-02-04', time: '18:00' })
  })
  it('12 AM and 12 PM are midnight and noon', () => {
    const now = ist('2027-01-10', '09:00')
    expect(parts(dtAutoSendAt({ timingType: 'BEFORE_EVENT', days: 1, defaultTime: '00:00' }, dates, now))).toEqual({ date: '2027-01-31', time: '00:00' })
    expect(parts(dtAutoSendAt({ timingType: 'BEFORE_EVENT', days: 1, defaultTime: '12:00' }, dates, now))).toEqual({ date: '2027-01-31', time: '12:00' })
    expect(dtTimeLabel('00:00')).toBe('12:00 AM')
    expect(dtTimeLabel('12:00')).toBe('12:00 PM')
    expect(dtTimeLabel('18:05')).toBe('6:05 PM')
  })
  it('skips a time that has passed ("2 days before" for an event tomorrow)', () => {
    expect(dtAutoSendAt({ timingType: 'BEFORE_EVENT', days: 2, defaultTime: '10:00' }, { bookingDate: '2027-01-31', eventDate: '2027-02-01' }, ist('2027-01-31', '09:00'))).toBeNull()
  })
  it('booking day: today at the time, else in ~10 minutes, else (late evening) tomorrow', () => {
    expect(parts(dtBookingDaySlot('10:00', ist('2027-01-10', '08:00')))).toEqual({ date: '2027-01-10', time: '10:00' })
    expect(parts(dtBookingDaySlot('10:00', ist('2027-01-10', '14:02')))).toEqual({ date: '2027-01-10', time: '14:15' })
    expect(parts(dtBookingDaySlot('10:00', ist('2027-01-10', '22:30')))).toEqual({ date: '2027-01-11', time: '10:00' })
    // 11:55 PM: the next day, not 12:05 AM.
    expect(parts(dtBookingDaySlot('10:00', ist('2027-01-10', '23:55')))).toEqual({ date: '2027-01-11', time: '10:00' })
  })
  it('the Add reminder form: fills the template’s day; a past one moves to the next default time with a note', () => {
    expect(dtFormSlot({ timingType: 'BEFORE_EVENT', days: 7, defaultTime: '10:00' }, dates, ist('2027-01-10', '09:00'))).toEqual({ date: '2027-01-25', time: '10:00', adjusted: false })
    // Already past: today if 10 AM is still ahead...
    expect(dtFormSlot({ timingType: 'BEFORE_EVENT', days: 30, defaultTime: '10:00' }, dates, ist('2027-01-10', '09:00'))).toEqual({ date: '2027-01-10', time: '10:00', adjusted: true })
    // ...else tomorrow.
    expect(dtFormSlot({ timingType: 'BEFORE_EVENT', days: 30, defaultTime: '10:00' }, dates, ist('2027-01-10', '11:00'))).toEqual({ date: '2027-01-11', time: '10:00', adjusted: true })
    // No event chosen (staff): only the time.
    expect(dtFormSlot({ timingType: 'BEFORE_EVENT', days: 1, defaultTime: '18:00' }, { bookingDate: '2027-01-10', eventDate: null }, ist('2027-01-10', '09:00'))).toEqual({ date: '2027-01-10', time: '18:00', adjusted: false })
  })
  it('event day: the event date itself at the default time (skipped once that time has passed)', () => {
    const now = ist('2027-01-10', '09:00')
    expect(parts(dtAutoSendAt({ timingType: 'EVENT_DAY', days: 0, defaultTime: '07:30' }, dates, now))).toEqual({ date: '2027-02-01', time: '07:30' })
    expect(dtAutoSendAt({ timingType: 'EVENT_DAY', days: 0, defaultTime: '07:30' }, { bookingDate: '2027-02-01', eventDate: '2027-02-01' }, ist('2027-02-01', '09:00'))).toBeNull()
    expect(dtFormSlot({ timingType: 'EVENT_DAY', days: 0, defaultTime: '07:30' }, dates, now)).toEqual({ date: '2027-02-01', time: '07:30', adjusted: false })
  })
  it('labels', () => {
    expect(dtTimingLabel('BOOKING_DAY', 0)).toBe('On booking day')
    expect(dtTimingLabel('EVENT_DAY', 0)).toBe('On event day')
    expect(dtTimingLabel('BEFORE_EVENT', 1)).toBe('1 day before event')
    expect(dtTimingLabel('AFTER_EVENT', 3)).toBe('3 days after event')
  })
})

describe('seed and validation', () => {
  it('seeds the 6 Customer defaults plus Duty reminder and Selection pending', () => {
    expect(DT_SEED.filter((s) => s.type === 'CUSTOMER').map((s) => `${s.name}|${s.sendingMode}`)).toEqual([
      'Booking confirmed|AUTO',
      'Payment due|MANUAL',
      'Event reminder|AUTO',
      'Event tomorrow|MANUAL',
      'Final payment|MANUAL',
      'Thank you|AUTO',
    ])
    expect(DT_SEED.find((s) => s.seedKey === 'DUTY_REMINDER')!.message).toBe(DEFAULT_REMINDER_TEMPLATES.find((t) => t.key === 'DUTY_REMINDER')!.body)
  })
  it('an unedited seeded studio template is linked to the default; an edited one is the studio’s own', () => {
    const seeded = DEFAULT_REMINDER_TEMPLATES[0]
    expect(isUneditedStudioSeed({ defaultKey: seeded.key, name: seeded.name, body: seeded.body })).toBe(true)
    expect(isUneditedStudioSeed({ defaultKey: seeded.key, name: seeded.name, body: `${seeded.body} Thanks` })).toBe(false)
    expect(isUneditedStudioSeed({ defaultKey: null, name: seeded.name, body: seeded.body })).toBe(false)
  })
  it('validates: 5-minute steps, days 0–365, Manual forced for non-Customer types', () => {
    const ok = { name: 'X', type: 'STAFF', message: 'Hi', timingType: 'BEFORE_EVENT', days: 2, defaultTime: '09:05', sendingMode: 'AUTO', active: true }
    expect(defaultTemplateSchema.parse(ok).sendingMode).toBe('MANUAL')
    expect(defaultTemplateSchema.safeParse({ ...ok, defaultTime: '09:07' }).success).toBe(false)
    expect(defaultTemplateSchema.safeParse({ ...ok, days: 366 }).success).toBe(false)
    expect(defaultTemplateSchema.parse({ ...ok, timingType: 'BOOKING_DAY', days: 9 }).days).toBe(0)
    expect(defaultTemplateSchema.parse({ ...ok, timingType: 'EVENT_DAY', days: 9 }).days).toBe(0)
  })
})
