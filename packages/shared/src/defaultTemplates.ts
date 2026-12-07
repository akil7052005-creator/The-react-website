// Admin-managed default reminder templates (DEFAULT_TEMPLATES_ENABLED, off by default): templates every
// studio gets, with a timing (booking day / event day / days before or after the event) and a default time, and for
// Customer templates an Auto / Manual sending mode. Studios can make their own copy, switch Auto/Manual,
// turn one off for themselves, or reset to the admin's latest version. Times are India time ("HH:MM").

import { z } from 'zod'
import { formatTime12h } from './time12h'
import { DEFAULT_REMINDER_TEMPLATES, istDateTime, REMINDER_MESSAGE_MAX, REMINDER_PLACEHOLDERS, REMINDER_SAMPLE_VALUES, REMINDER_TEMPLATE_NAME_MAX, toIstParts } from './reminders'
import { requiredText } from './validators'

export const DT_TYPES = ['CUSTOMER', 'STAFF', 'PHOTO_SELECTION', 'FACE_RECOGNITION'] as const
export type DtType = (typeof DT_TYPES)[number]
export const DT_TYPE_LABELS: Record<DtType, string> = { CUSTOMER: 'Customer', STAFF: 'Staff', PHOTO_SELECTION: 'Photo selection', FACE_RECOGNITION: 'Face recognition' }

export const DT_TIMINGS = ['BOOKING_DAY', 'EVENT_DAY', 'BEFORE_EVENT', 'AFTER_EVENT'] as const
export type DtTiming = (typeof DT_TIMINGS)[number]
/** Only "days before / after the event" take a number of days. */
export const dtHasDays = (timing: DtTiming) => timing === 'BEFORE_EVENT' || timing === 'AFTER_EVENT'
export const DT_SENDING = ['AUTO', 'MANUAL'] as const
export type DtSending = (typeof DT_SENDING)[number]

export const DT_DAYS_MAX = 365

/** The values each type's messages can use. */
export const DT_PLACEHOLDERS: Record<DtType, readonly string[]> = {
  CUSTOMER: REMINDER_PLACEHOLDERS.CUSTOMER,
  STAFF: REMINDER_PLACEHOLDERS.STAFF,
  PHOTO_SELECTION: REMINDER_PLACEHOLDERS.PHOTO_SELECTION,
  FACE_RECOGNITION: ['name', 'event', 'gallery_link', 'studio'],
}

/** Auto works for Customer templates only (triggered by bookings); the others are always Manual. */
export const dtCanAuto = (type: DtType) => type === 'CUSTOMER'

/** "On booking day" / "On event day" / "7 days before event" / "1 day after event". */
export function dtTimingLabel(timing: DtTiming, days: number): string {
  if (timing === 'BOOKING_DAY') return 'On booking day'
  if (timing === 'EVENT_DAY') return 'On event day'
  const d = `${days} day${days === 1 ? '' : 's'}`
  return timing === 'BEFORE_EVENT' ? `${d} before event` : `${d} after event`
}

/** "10:00" → "10:00 AM". */
export const dtTimeLabel = (hhmm: string) => formatTime12h(hhmm)

/** Fills a message's placeholders for a preview; unknown ones stay as written. */
export function dtPreview(message: string, type: DtType, values: Record<string, string> = DT_SAMPLE_VALUES): string {
  const known = DT_PLACEHOLDERS[type]
  return message.replace(/\{([a-z_]+)\}/g, (whole, k: string) => (known.includes(k) && values[k] ? values[k] : whole))
}
export const DT_SAMPLE_VALUES: Record<string, string> = { ...REMINDER_SAMPLE_VALUES, gallery_link: 'https://www.wedmanage.com/p/abc123' }

// ---------------------------------------------------------------- Seed

export interface DtSeed {
  seedKey: string
  type: DtType
  name: string
  message: string
  timingType: DtTiming
  days: number
  defaultTime: string
  sendingMode: DtSending
}

const studioSeed = (key: string) => DEFAULT_REMINDER_TEMPLATES.find((t) => t.key === key)!.body

/** The defaults created the first time the feature is turned on (all active). */
export const DT_SEED: readonly DtSeed[] = [
  {
    seedKey: 'BOOKING_CONFIRMED',
    type: 'CUSTOMER',
    name: 'Booking confirmed',
    message: 'Hi {name}, thank you for booking {studio} for your {event} on {event_date}! Total: {order_price}, balance due: {due}.',
    timingType: 'BOOKING_DAY',
    days: 0,
    defaultTime: '10:00',
    sendingMode: 'AUTO',
  },
  { seedKey: 'PAYMENT_DUE', type: 'CUSTOMER', name: 'Payment due', message: studioSeed('PAYMENT_DUE'), timingType: 'BEFORE_EVENT', days: 7, defaultTime: '10:00', sendingMode: 'MANUAL' },
  { seedKey: 'EVENT_REMINDER', type: 'CUSTOMER', name: 'Event reminder', message: studioSeed('EVENT_REMINDER'), timingType: 'BEFORE_EVENT', days: 2, defaultTime: '10:00', sendingMode: 'AUTO' },
  {
    seedKey: 'EVENT_TOMORROW',
    type: 'CUSTOMER',
    name: 'Event tomorrow',
    message: 'Hi {name}, our team is all set for your {event} tomorrow! See you there. – {studio}',
    timingType: 'BEFORE_EVENT',
    days: 1,
    defaultTime: '18:00',
    sendingMode: 'MANUAL',
  },
  {
    seedKey: 'FINAL_PAYMENT',
    type: 'CUSTOMER',
    name: 'Final payment',
    message: 'Hi {name}, kindly clear the balance of {due} for your {event}. Thank you! – {studio}',
    timingType: 'AFTER_EVENT',
    days: 3,
    defaultTime: '10:00',
    sendingMode: 'MANUAL',
  },
  {
    seedKey: 'THANK_YOU',
    type: 'CUSTOMER',
    name: 'Thank you',
    message: 'Hi {name}, thank you for choosing {studio}! It was a joy to capture your {event}.',
    timingType: 'AFTER_EVENT',
    days: 1,
    defaultTime: '11:00',
    sendingMode: 'AUTO',
  },
  { seedKey: 'DUTY_REMINDER', type: 'STAFF', name: 'Duty reminder', message: studioSeed('DUTY_REMINDER'), timingType: 'BEFORE_EVENT', days: 1, defaultTime: '18:00', sendingMode: 'MANUAL' },
  { seedKey: 'SELECTION_PENDING', type: 'PHOTO_SELECTION', name: 'Selection pending', message: studioSeed('SELECTION_PENDING'), timingType: 'BOOKING_DAY', days: 0, defaultTime: '10:00', sendingMode: 'MANUAL' },
]

/**
 * A studio's seeded template (Settings → Templates, key PAYMENT_DUE and so on) still exactly as it was
 * seeded: it is shown as the matching Wedmanage default instead of a second copy.
 */
export function isUneditedStudioSeed(t: { defaultKey: string | null; name: string; body: string }): boolean {
  if (!t.defaultKey) return false
  const s = DEFAULT_REMINDER_TEMPLATES.find((d) => d.key === t.defaultKey)
  return Boolean(s && s.name === t.name && s.body === t.body)
}

// ---------------------------------------------------------------- Effective template (admin + studio)

export interface DtBase {
  type: DtType
  message: string
  timingType: DtTiming
  days: number
  defaultTime: string
  sendingMode: DtSending
  active: boolean
}
export interface DtOverride {
  message: string | null
  timingType: DtTiming | null
  days: number | null
  defaultTime: string | null
  sendingMode: DtSending | null
  active: boolean | null
}

export interface DtEffective extends Omit<DtBase, 'active'> {
  /** Shown to the studio (in its list and dropdowns). */
  active: boolean
  /** The studio has its own copy of the wording or timing ("Edited"). */
  edited: boolean
  /** The studio changed Auto / Manual or On / Off for itself. */
  customised: boolean
}

/**
 * What a studio sees and uses: the admin's latest version, with the studio's own changes on top (null
 * fields = the admin's). Turned off by the admin: hidden, unless the studio has its own edited copy.
 * Sending is Manual for every type but Customer.
 */
export function dtEffective(base: DtBase, o: DtOverride | null): DtEffective {
  const edited = Boolean(o && (o.message !== null || o.timingType !== null || o.days !== null || o.defaultTime !== null))
  const timingType = o?.timingType ?? base.timingType
  const sendingMode = dtCanAuto(base.type) ? (o?.sendingMode ?? base.sendingMode) : 'MANUAL'
  return {
    type: base.type,
    message: o?.message ?? base.message,
    timingType,
    days: dtHasDays(timingType) ? (o?.days ?? base.days) : 0,
    defaultTime: o?.defaultTime ?? base.defaultTime,
    sendingMode,
    active: (base.active || edited) && (o?.active ?? true),
    edited,
    customised: Boolean(o && (o.sendingMode !== null || o.active !== null)),
  }
}

// ---------------------------------------------------------------- Timing → date and time

const DAY_MS = 86_400_000
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The day a template points at: the booking day, the event day, or N days before / after the event. */
export function dtTargetDate(t: { timingType: DtTiming; days: number }, dates: { bookingDate: string; eventDate: string }): string {
  if (t.timingType === 'BOOKING_DAY') return dates.bookingDate
  if (t.timingType === 'EVENT_DAY') return dates.eventDate
  return addDays(dates.eventDate, t.timingType === 'BEFORE_EVENT' ? -t.days : t.days)
}

/** Messages are not scheduled for after this hour (India) on the day itself: they move to the next day. */
const LATEST_SAME_DAY_HOUR = 21
const SOON_MS = 10 * 60_000

/**
 * "On booking day" for an automatic reminder: today at the default time if that is still ahead;
 * otherwise in about 10 minutes (so the studio can still edit or delete it first), unless it is late in
 * the evening (after 9 PM India), then tomorrow at the default time.
 */
export function dtBookingDaySlot(defaultTime: string, now: Date): Date {
  const today = toIstParts(now).date
  const at = istDateTime(today, defaultTime)
  if (at.getTime() > now.getTime() + 60_000) return at
  const soon = new Date(Math.ceil((now.getTime() + SOON_MS) / 300_000) * 300_000)
  const soonParts = toIstParts(soon)
  if (soonParts.date === today && Number(soonParts.time.slice(0, 2)) < LATEST_SAME_DAY_HOUR) return soon
  return istDateTime(addDays(today, 1), defaultTime)
}

/**
 * When an automatic reminder goes: the target day at the default time; "On booking day" as above.
 * Null when that moment has already passed (the reminder is skipped).
 */
export function dtAutoSendAt(t: { timingType: DtTiming; days: number; defaultTime: string }, dates: { bookingDate: string; eventDate: string }, now: Date): Date | null {
  if (t.timingType === 'BOOKING_DAY') return dtBookingDaySlot(t.defaultTime, now)
  const at = istDateTime(dtTargetDate(t, dates), t.defaultTime)
  return at.getTime() > now.getTime() ? at : null
}

/**
 * The Add reminder form: the date and time a picked template fills in. When that is already past, the
 * next possible default time (today if still ahead, else tomorrow) with `adjusted` set for a note.
 */
export function dtFormSlot(
  t: { timingType: DtTiming; days: number; defaultTime: string },
  dates: { bookingDate: string; eventDate: string | null },
  now: Date,
): { date: string; time: string; adjusted: boolean } {
  const today = toIstParts(now).date
  const ahead = (date: string) => istDateTime(date, t.defaultTime).getTime() > now.getTime() + 60_000
  // Without an event date (no event picked), a before/after template can only give the time.
  const known = t.timingType === 'BOOKING_DAY' || Boolean(dates.eventDate)
  const wanted = known ? dtTargetDate(t, { bookingDate: dates.bookingDate, eventDate: dates.eventDate ?? dates.bookingDate }) : today
  if (ahead(wanted)) return { date: wanted, time: t.defaultTime, adjusted: false }
  return { date: ahead(today) ? today : addDays(today, 1), time: t.defaultTime, adjusted: known }
}

// ---------------------------------------------------------------- Validation

const TIME_5_RE = /^([01]\d|2[0-3]):[0-5][05]$/
const timeSchema = z.string({ error: 'Choose the time' }).regex(TIME_5_RE, 'Choose the hour, minute (5-minute steps) and AM or PM')
const daysSchema = z.coerce.number({ error: 'Enter the number of days' }).int('Whole days only').min(0, 'At least 0 days').max(DT_DAYS_MAX, `At most ${DT_DAYS_MAX} days`)

export const defaultTemplateSchema = z
  .object({
    name: requiredText('Template name', REMINDER_TEMPLATE_NAME_MAX),
    type: z.enum(DT_TYPES, { error: 'Choose the type' }),
    message: requiredText('Message', REMINDER_MESSAGE_MAX),
    timingType: z.enum(DT_TIMINGS, { error: 'Choose the timing' }),
    days: daysSchema,
    defaultTime: timeSchema,
    sendingMode: z.enum(DT_SENDING, { error: 'Choose Auto or Manual' }),
    active: z.boolean(),
  })
  .transform((v) => ({ ...v, days: dtHasDays(v.timingType) ? v.days : 0, sendingMode: dtCanAuto(v.type) ? v.sendingMode : ('MANUAL' as const) }))
export type DefaultTemplateInput = z.input<typeof defaultTemplateSchema>
export type DefaultTemplateOutput = z.output<typeof defaultTemplateSchema>

/** A studio's own changes to a default (only the fields sent change; null = back to the admin's). */
export const dtOverrideSchema = z.object({
  message: requiredText('Message', REMINDER_MESSAGE_MAX).nullable().optional(),
  timingType: z.enum(DT_TIMINGS).nullable().optional(),
  days: daysSchema.nullable().optional(),
  defaultTime: timeSchema.nullable().optional(),
  sendingMode: z.enum(DT_SENDING).nullable().optional(),
  active: z.boolean().nullable().optional(),
})
export type DtOverrideInput = z.input<typeof dtOverrideSchema>
export type DtOverrideOutput = z.output<typeof dtOverrideSchema>

export const dtSwitchSchema = z.object({ on: z.boolean() })
export const dtTypeQuerySchema = z.object({ type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(DT_TYPES).optional()) })

// ---------------------------------------------------------------- API shapes

export interface DefaultTemplateDto {
  id: string
  type: DtType
  name: string
  message: string
  timingType: DtTiming
  days: number
  defaultTime: string
  sendingMode: DtSending
  active: boolean
  updatedAt: string
}

export interface AdminDefaultTemplatesDto {
  autoSendingOn: boolean
  templates: DefaultTemplateDto[]
}

export interface StudioDefaultTemplateDto extends DtEffective {
  id: string
  name: string
  /** The admin's version (for "Reset to default"). */
  adminMessage: string
}

export interface StudioDefaultTemplatesDto {
  autoSendingOn: boolean
  templates: StudioDefaultTemplateDto[]
  /** The studio's own templates shown as a default instead (unedited seeded copies). */
  linkedTemplateIds: string[]
}
