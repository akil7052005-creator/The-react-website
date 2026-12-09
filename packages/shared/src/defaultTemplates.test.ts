import { describe, expect, it } from 'vitest'
import {
  DT_PLACEHOLDERS,
  DT_SEED,
  DT_SEED_FIRST_KEYS,
  defaultTemplateSchema,
  dtAutoOk,
  dtIsSelectionTiming,
  dtAutoSendAt,
  dtBookingDaySlot,
  dtBookingReminderAt,
  dtEffective,
  dtFormSlot,
  dtHasDays,
  dtHasTime,
  dtPreview,
  dtSelectionSendAt,
  dtTab,
  dtTimeLabel,
  dtTimingLabel,
  dtTimingOk,
  isUneditedStudioSeed,
  type DtBase,
  type DtTiming,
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

describe('photo selection timings', () => {
  const t = (timingType: 'AFTER_SENT' | 'BEFORE_DEADLINE' | 'AFTER_SUBMITTED' | 'AFTER_DELIVERED', days: number, defaultTime = '10:00') => ({ timingType, days, defaultTime })
  const times = (over: Partial<{ sharedAt: Date | null; submittedAt: Date | null; deliveredAt: Date | null; deadline: string }> = {}) => ({ sharedAt: null, submittedAt: null, deadline: '2027-02-10', ...over })
  it('after delivery follows the delivery, not the event or the submission', () => {
    const now = ist('2027-02-01', '15:20')
    expect(dtSelectionSendAt(t('AFTER_DELIVERED', 0), times({ submittedAt: ist('2027-01-20', '10:00'), deliveredAt: ist('2027-02-01', '15:00') }), now)).toEqual(now)
    expect(parts(dtSelectionSendAt(t('AFTER_DELIVERED', 1, '11:00'), times({ deliveredAt: ist('2027-02-01', '15:00') }), now))).toEqual({ date: '2027-02-02', time: '11:00' })
    // Submitted but not delivered: nothing yet.
    expect(dtSelectionSendAt(t('AFTER_DELIVERED', 0), times({ submittedAt: ist('2027-02-01', '15:00') }), now)).toBeNull()
    expect(dtIsSelectionTiming('AFTER_DELIVERED')).toBe(true)
    expect(dtAutoOk('PHOTO_SELECTION', 'AFTER_DELIVERED')).toBe(true)
  })
  it('0 days after sent / submitted is right now, only if it just happened', () => {
    const now = ist('2027-02-01', '15:20')
    expect(dtSelectionSendAt(t('AFTER_SENT', 0), times({ sharedAt: ist('2027-02-01', '15:19') }), now)).toEqual(now)
    expect(dtSelectionSendAt(t('AFTER_SUBMITTED', 0), times({ submittedAt: ist('2027-02-01', '15:19') }), now)).toEqual(now)
    expect(dtSelectionSendAt(t('AFTER_SENT', 0), times({ sharedAt: ist('2027-01-29', '15:19') }), now)).toBeNull()
    expect(dtSelectionSendAt(t('AFTER_SENT', 0), times(), now)).toBeNull()
  })
  it('N days after: that day at the default time; a time that has passed is skipped', () => {
    const now = ist('2027-02-01', '15:20')
    expect(parts(dtSelectionSendAt(t('AFTER_SUBMITTED', 7, '11:00'), times({ submittedAt: ist('2027-02-01', '15:19') }), now))).toEqual({ date: '2027-02-08', time: '11:00' })
    expect(dtSelectionSendAt(t('AFTER_SUBMITTED', 1, '11:00'), times({ submittedAt: ist('2027-01-30', '09:00') }), now)).toBeNull()
  })
  it('before the gallery closes: N days before the closing day at the default time', () => {
    const now = ist('2027-02-01', '15:20')
    expect(parts(dtSelectionSendAt(t('BEFORE_DEADLINE', 2), times(), now))).toEqual({ date: '2027-02-08', time: '10:00' })
    expect(dtSelectionSendAt(t('BEFORE_DEADLINE', 12), times(), now)).toBeNull()
  })
  it('labels, days, and who can be Auto', () => {
    expect(dtTimingLabel('AFTER_SENT', 0)).toBe('Before selection: when photos are sent')
    expect(dtTimingLabel('AFTER_SENT', 2)).toBe('Before selection: 2 days after photos are sent')
    expect(dtTimingLabel('BEFORE_DEADLINE', 1)).toBe('1 day before the gallery closes')
    expect(dtTimingLabel('AFTER_SUBMITTED', 0)).toBe('After submission: right away')
    expect(dtTimingLabel('AFTER_SUBMITTED', 7)).toBe('After submission: 7 days later')
    expect(dtTimingLabel('AFTER_DELIVERED', 0)).toBe('After delivery: right away')
    expect(dtTimingLabel('AFTER_DELIVERED', 1)).toBe('After delivery: 1 day later')
    expect(dtAutoOk('PHOTO_SELECTION', 'AFTER_SENT')).toBe(true)
    expect(dtAutoOk('PHOTO_SELECTION', 'BOOKING_DAY')).toBe(false)
    expect(dtAutoOk('CUSTOMER', 'BEFORE_EVENT')).toBe(true)
    expect(dtAutoOk('CUSTOMER', 'AFTER_SENT')).toBe(false)
    expect(dtAutoOk('STAFF', 'BEFORE_EVENT')).toBe(false)
    const photo: DtBase = { ...base, type: 'PHOTO_SELECTION', timingType: 'AFTER_SENT', days: 0, sendingMode: 'AUTO' }
    expect(dtEffective(photo, null)).toMatchObject({ sendingMode: 'AUTO', days: 0 })
    // A studio moving it onto a booking timing makes it Manual.
    expect(dtEffective(photo, { ...none, timingType: 'BEFORE_EVENT' }).sendingMode).toBe('MANUAL')
    // The Add reminder form only gets today's slot from a photo timing.
    expect(dtFormSlot(t('AFTER_SENT', 1), { bookingDate: '2027-01-10', eventDate: '2027-02-01' }, ist('2027-01-10', '09:00'))).toEqual({ date: '2027-01-10', time: '10:00', adjusted: false })
    expect(dtAutoSendAt(t('AFTER_SENT', 1), { bookingDate: '2027-01-10', eventDate: '2027-02-01' }, ist('2027-01-10', '09:00'))).toBeNull()
  })
  it('validates: a photo timing is for Photo selection templates; Auto only with one', () => {
    const ok = { name: 'X', type: 'PHOTO_SELECTION', message: 'Hi', timingType: 'AFTER_SUBMITTED', days: 3, defaultTime: '09:05', sendingMode: 'AUTO', active: true }
    expect(defaultTemplateSchema.parse(ok)).toMatchObject({ days: 3, sendingMode: 'AUTO' })
    expect(defaultTemplateSchema.safeParse({ ...ok, type: 'CUSTOMER' }).success).toBe(false)
    expect(defaultTemplateSchema.parse({ ...ok, timingType: 'BOOKING_DAY' }).sendingMode).toBe('MANUAL')
  })
  it('the new defaults are Auto Photo selection ones and the Manual Team one; the first eight are unchanged', () => {
    expect(DT_SEED_FIRST_KEYS).toHaveLength(8)
    const added = DT_SEED.filter((s) => !DT_SEED_FIRST_KEYS.includes(s.seedKey))
    expect(added.map((s) => `${s.name}|${s.timingType}|${s.days}`)).toEqual([
      'Photos sent|AFTER_SENT|0',
      'Gallery closing soon|BEFORE_DEADLINE|2',
      'Selection received|AFTER_SUBMITTED|0',
      'Editing update|AFTER_SUBMITTED|7',
      'Team assigned|ON_TEAM_ASSIGNED|0',
    ])
    expect(added.filter((s) => s.type !== 'TEAM').every((s) => s.type === 'PHOTO_SELECTION' && s.sendingMode === 'AUTO')).toBe(true)
    expect(added.find((s) => s.type === 'TEAM')).toMatchObject({ seedKey: 'TEAM_ASSIGNED', sendingMode: 'MANUAL' })
  })
})

describe('tabs by audience and Team templates', () => {
  const t = (timingType: DtTiming, days = 0) => ({ timingType, days, defaultTime: '10:00' })
  it('"After delivery" is listed under Customer; every other template under its own type', () => {
    expect(dtTab('PHOTO_SELECTION', 'AFTER_DELIVERED')).toBe('CUSTOMER')
    for (const timing of ['AFTER_SENT', 'BEFORE_DEADLINE', 'AFTER_SUBMITTED', 'BOOKING_DAY'] as const) expect(dtTab('PHOTO_SELECTION', timing)).toBe('PHOTO_SELECTION')
    expect(dtTab('CUSTOMER', 'BEFORE_EVENT')).toBe('CUSTOMER')
    expect(dtTab('STAFF', 'BEFORE_EVENT')).toBe('STAFF')
    expect(dtTab('TEAM', 'ON_TEAM_ASSIGNED')).toBe('TEAM')
    // Still a Photo selection template: Auto as before.
    expect(dtAutoOk('PHOTO_SELECTION', 'AFTER_DELIVERED')).toBe(true)
  })
  it('Team templates go when the team is assigned (only); that timing is for Team templates only', () => {
    expect(dtTimingOk('TEAM', 'ON_TEAM_ASSIGNED')).toBe(true)
    expect(dtTimingOk('TEAM', 'BEFORE_EVENT')).toBe(false)
    expect(dtTimingOk('TEAM', 'AFTER_SENT')).toBe(false)
    expect(dtTimingOk('CUSTOMER', 'ON_TEAM_ASSIGNED')).toBe(false)
    expect(dtTimingOk('PHOTO_SELECTION', 'ON_TEAM_ASSIGNED')).toBe(false)
    expect(dtTimingOk('CUSTOMER', 'BEFORE_EVENT')).toBe(true)
    expect(dtTimingOk('CUSTOMER', 'AFTER_SENT')).toBe(false)
    expect(dtAutoOk('TEAM', 'ON_TEAM_ASSIGNED')).toBe(true)
    expect(dtAutoOk('CUSTOMER', 'ON_TEAM_ASSIGNED')).toBe(false)
    expect(dtTimingLabel('ON_TEAM_ASSIGNED', 0)).toBe('When the team is assigned')
    expect(dtHasDays('ON_TEAM_ASSIGNED')).toBe(false)
    expect(dtHasTime('ON_TEAM_ASSIGNED')).toBe(false)
    expect(dtHasTime('BEFORE_EVENT')).toBe(true)
  })
  it('the booking and event timers never schedule a Team template', () => {
    const now = ist('2027-01-10', '09:00')
    expect(dtAutoSendAt(t('ON_TEAM_ASSIGNED'), { bookingDate: '2027-01-10', eventDate: '2027-02-01' }, now)).toBeNull()
    expect(dtFormSlot(t('ON_TEAM_ASSIGNED'), { bookingDate: '2027-01-10', eventDate: '2027-02-01' }, now)).toEqual({ date: '2027-01-10', time: '10:00', adjusted: false })
  })
  it('validates a Team template: the team timing, Auto or Manual, no days', () => {
    const ok = { name: 'Team assigned', type: 'TEAM', message: 'Hi {member_name}', timingType: 'ON_TEAM_ASSIGNED', days: 4, defaultTime: '10:00', sendingMode: 'AUTO', active: true }
    expect(defaultTemplateSchema.parse(ok)).toMatchObject({ days: 0, sendingMode: 'AUTO' })
    expect(defaultTemplateSchema.safeParse({ ...ok, timingType: 'BEFORE_EVENT' }).error?.issues[0].message).toBe('Team templates are sent when the team is assigned')
    expect(defaultTemplateSchema.safeParse({ ...ok, type: 'CUSTOMER' }).error?.issues[0].message).toBe('This timing is for Team templates')
    expect(defaultTemplateSchema.safeParse({ ...ok, type: 'CUSTOMER', timingType: 'AFTER_SENT' }).error?.issues[0].message).toBe('This timing is for Photo selection templates')
  })
  it('the Team default asks for the role and the customer’s name and phone, all known placeholders', () => {
    const seed = DT_SEED.find((s) => s.seedKey === 'TEAM_ASSIGNED')!
    const used = [...seed.message.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1])
    expect(used.every((k) => DT_PLACEHOLDERS.TEAM.includes(k))).toBe(true)
    expect(dtPreview(seed.message, 'TEAM')).toBe("Hi Suresh, you've been assigned as Photographer for Wedding on 22 Nov 2026. Customer: Priya, contact: +91 98400 11111. – Your Studio")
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

describe('a booking’s reminder from an Active template (Auto or Manual), Overdue when its time has passed', () => {
  const dates = { bookingDate: '2027-01-10', eventDate: '2027-02-01' }
  const t = (timingType: DtTiming, days: number, defaultTime = '10:00') => ({ timingType, days, defaultTime })
  const now = ist('2027-01-10', '09:00')
  it('each template at its own timing against the real dates; ahead = not overdue', () => {
    const r = dtBookingReminderAt(t('BEFORE_EVENT', 7), dates, now)!
    expect(parts(r.at)).toEqual({ date: '2027-01-25', time: '10:00' })
    expect(r.overdue).toBe(false)
    expect(parts(dtBookingReminderAt(t('AFTER_EVENT', 3, '18:00'), dates, now)!.at)).toEqual({ date: '2027-02-04', time: '18:00' })
    expect(parts(dtBookingReminderAt(t('EVENT_DAY', 0, '07:30'), dates, now)!.at)).toEqual({ date: '2027-02-01', time: '07:30' })
  })
  it('a time that has passed is Overdue at its true time (not moved forward, not skipped)', () => {
    const r = dtBookingReminderAt(t('BEFORE_EVENT', 2), { bookingDate: '2027-01-31', eventDate: '2027-02-01' }, ist('2027-01-31', '09:00'))!
    expect(parts(r.at)).toEqual({ date: '2027-01-30', time: '10:00' })
    expect(r.overdue).toBe(true)
    // The moment itself counts as passed.
    expect(dtBookingReminderAt(t('EVENT_DAY', 0, '07:30'), dates, ist('2027-02-01', '07:30'))!.overdue).toBe(true)
  })
  it('"On booking day": the next slot for a booking made today; Overdue for an older booking (backfill)', () => {
    const fresh = dtBookingReminderAt(t('BOOKING_DAY', 0), dates, now)!
    expect(fresh.overdue).toBe(false)
    expect(fresh.at.getTime()).toBe(dtBookingDaySlot('10:00', now).getTime())
    const old = dtBookingReminderAt(t('BOOKING_DAY', 0), { bookingDate: '2026-11-01', eventDate: '2027-02-01' }, now)!
    expect(parts(old.at)).toEqual({ date: '2026-11-01', time: '10:00' })
    expect(old.overdue).toBe(true)
  })
  it('null for a template that is not about a booking', () => {
    expect(dtBookingReminderAt(t('AFTER_SENT', 1), dates, now)).toBeNull()
    expect(dtBookingReminderAt(t('ON_TEAM_ASSIGNED', 0), dates, now)).toBeNull()
  })
})
