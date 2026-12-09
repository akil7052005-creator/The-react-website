// Admin-managed default reminder templates (DEFAULT_TEMPLATES_ENABLED, off by default): templates every
// studio gets, with a timing (booking day / event day / days before or after the event; for Photo selection: before selection, before the gallery closes, after submission, after delivery) and a default time, and for
// Customer templates an Auto / Manual sending mode. Studios can make their own copy, switch Auto/Manual,
// turn one off for themselves, or reset to the admin's latest version. Times are India time ("HH:MM").

import { z } from 'zod'
import { formatTime12h } from './time12h'
import { DEFAULT_REMINDER_TEMPLATES, istDateTime, REMINDER_MESSAGE_MAX, REMINDER_PLACEHOLDERS, REMINDER_SAMPLE_VALUES, REMINDER_TEMPLATE_NAME_MAX, toIstParts } from './reminders'
import { requiredText } from './validators'

/** TEAM: messages to a booking's Captain and team members (Assign team), sent when the team is assigned. */
export const DT_TYPES = ['CUSTOMER', 'STAFF', 'PHOTO_SELECTION', 'FACE_RECOGNITION', 'TEAM'] as const
export type DtType = (typeof DT_TYPES)[number]
export const DT_TYPE_LABELS: Record<DtType, string> = { CUSTOMER: 'Customer', STAFF: 'Staff', PHOTO_SELECTION: 'Photo selection', FACE_RECOGNITION: 'Face recognition', TEAM: 'Team' }

export const DT_TIMINGS = ['BOOKING_DAY', 'EVENT_DAY', 'BEFORE_EVENT', 'AFTER_EVENT', 'AFTER_SENT', 'BEFORE_DEADLINE', 'AFTER_SUBMITTED', 'AFTER_DELIVERED', 'ON_TEAM_ASSIGNED'] as const
export type DtTiming = (typeof DT_TIMINGS)[number]
/** Team templates: when the team is assigned to a booking (no day or time of its own). */
export const DT_TEAM_TIMING = 'ON_TEAM_ASSIGNED' as const
/**
 * Photo selection timings, each following what happens to the customer's selection (not the event date):
 * "Before selection" = N days after the photos are sent, only while the customer has not submitted (0 = right
 * when they are sent); N days before the gallery closes; "After submission" = N days after the customer
 * submits (0 = right when they submit); "After delivery" = N days after the photos are marked delivered.
 */
export const DT_SELECTION_TIMINGS = ['AFTER_SENT', 'BEFORE_DEADLINE', 'AFTER_SUBMITTED', 'AFTER_DELIVERED'] as const
export const dtIsSelectionTiming = (timing: DtTiming) => (DT_SELECTION_TIMINGS as readonly string[]).includes(timing)
/** Whether the timing takes a number of days. */
export const dtHasDays = (timing: DtTiming) => timing === 'BEFORE_EVENT' || timing === 'AFTER_EVENT' || dtIsSelectionTiming(timing)
/** Whether the timing has a time of day ("When the team is assigned" goes right then). */
export const dtHasTime = (timing: DtTiming) => timing !== DT_TEAM_TIMING
/** A timing the type can have: photo timings are for Photo selection templates; Team templates go when the team is assigned (only). */
export const dtTimingOk = (type: DtType, timing: DtTiming) => (dtIsSelectionTiming(timing) ? type === 'PHOTO_SELECTION' : (timing === DT_TEAM_TIMING) === (type === 'TEAM'))
/** Why dtTimingOk said no. */
export const dtTimingError = (type: DtType, timing: DtTiming) =>
  type === 'TEAM' ? 'Team templates are sent when the team is assigned' : timing === DT_TEAM_TIMING ? 'This timing is for Team templates' : 'This timing is for Photo selection templates'
export const DT_SENDING = ['AUTO', 'MANUAL'] as const
export type DtSending = (typeof DT_SENDING)[number]

export const DT_DAYS_MAX = 365

/** The values each type's messages can use. */
export const DT_PLACEHOLDERS: Record<DtType, readonly string[]> = {
  CUSTOMER: REMINDER_PLACEHOLDERS.CUSTOMER,
  STAFF: REMINDER_PLACEHOLDERS.STAFF,
  PHOTO_SELECTION: REMINDER_PLACEHOLDERS.PHOTO_SELECTION,
  FACE_RECOGNITION: ['name', 'event', 'gallery_link', 'studio'],
  // To the Captain / a team member: their role, and the customer's name and phone.
  TEAM: ['member_name', 'role', 'event', 'event_date', 'location', 'name', 'phone', 'captain_name', 'captain_phone', 'studio'],
}

/** Auto is for Customer templates (triggered by bookings), Photo selection templates (triggered by the photos being sent or submitted) and Team templates (triggered by the team being assigned); the others are always Manual. */
export const dtCanAuto = (type: DtType) => type === 'CUSTOMER' || type === 'PHOTO_SELECTION' || type === 'TEAM'
/** Whether this type with this timing can be sent automatically: Customer with a booking or event timing, Photo selection with a selection timing, Team when the team is assigned. */
export const dtAutoOk = (type: DtType, timing: DtTiming) =>
  (type === 'CUSTOMER' && !dtIsSelectionTiming(timing) && timing !== DT_TEAM_TIMING) || (type === 'PHOTO_SELECTION' && dtIsSelectionTiming(timing)) || (type === 'TEAM' && timing === DT_TEAM_TIMING)

/**
 * The Reminders tab a template is listed on, by who it is for. "After delivery" (photos handed over) is the
 * customer's last milestone, so it is listed under Customer although it is still a Photo selection template
 * (made and sent exactly as before). Everything else is listed under its own type.
 */
export const dtTab = (type: DtType, timing: DtTiming): DtType => (type === 'PHOTO_SELECTION' && timing === 'AFTER_DELIVERED' ? 'CUSTOMER' : type)

/** "On booking day" / "On event day" / "7 days before event" / "1 day after event" / "Before selection: when photos are sent" / "3 days before the gallery closes" / "After submission: 2 days later" / "After delivery: right away" / "When the team is assigned". */
export function dtTimingLabel(timing: DtTiming, days: number): string {
  if (timing === DT_TEAM_TIMING) return 'When the team is assigned'
  if (timing === 'BOOKING_DAY') return 'On booking day'
  if (timing === 'EVENT_DAY') return 'On event day'
  const d = `${days} day${days === 1 ? '' : 's'}`
  if (timing === 'AFTER_SENT') return days === 0 ? 'Before selection: when photos are sent' : `Before selection: ${d} after photos are sent`
  if (timing === 'BEFORE_DEADLINE') return days === 0 ? 'When the gallery closes' : `${d} before the gallery closes`
  if (timing === 'AFTER_SUBMITTED') return days === 0 ? 'After submission: right away' : `After submission: ${d} later`
  if (timing === 'AFTER_DELIVERED') return days === 0 ? 'After delivery: right away' : `After delivery: ${d} later`
  return timing === 'BEFORE_EVENT' ? `${d} before event` : `${d} after event`
}

/** "10:00" → "10:00 AM". */
export const dtTimeLabel = (hhmm: string) => formatTime12h(hhmm)

/** Fills a message's placeholders for a preview; unknown ones stay as written. */
export function dtPreview(message: string, type: DtType, values: Record<string, string> = DT_SAMPLE_VALUES): string {
  const known = DT_PLACEHOLDERS[type]
  return message.replace(/\{([a-z_]+)\}/g, (whole, k: string) => (known.includes(k) && values[k] ? values[k] : whole))
}
/** A Team template's message for one person: its placeholders filled (an empty value leaves nothing); others stay as written. */
export function dtRenderTeam(message: string, values: Record<string, string>): string {
  const known = DT_PLACEHOLDERS.TEAM
  return message.replace(/\{([a-z_]+)\}/g, (whole, k: string) => (known.includes(k) ? (values[k] ?? '') : whole))
}
export const DT_SAMPLE_VALUES: Record<string, string> = {
  ...REMINDER_SAMPLE_VALUES,
  gallery_link: 'https://www.wedmanage.com/p/abc123',
  phone: '+91 98400 11111',
  member_name: 'Suresh',
  captain_name: 'Karthik',
  captain_phone: '+91 98400 22222',
}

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
  // Photo selection, automatic: added with the selection timings.
  {
    seedKey: 'SELECTION_PHOTOS_SENT',
    type: 'PHOTO_SELECTION',
    name: 'Photos sent',
    message: 'Hi {name}, your {event} photos are ready! Please select your favourites and submit them here: {gallery_link} (Code: {code}). The gallery is open till {gallery_expiry}. – {studio}',
    timingType: 'AFTER_SENT',
    days: 0,
    defaultTime: '10:00',
    sendingMode: 'AUTO',
  },
  {
    seedKey: 'SELECTION_CLOSING',
    type: 'PHOTO_SELECTION',
    name: 'Gallery closing soon',
    message: 'Hi {name}, a gentle reminder: your {event} gallery closes on {gallery_expiry}. Please select and submit your photos here: {gallery_link} (Code: {code}). – {studio}',
    timingType: 'BEFORE_DEADLINE',
    days: 2,
    defaultTime: '10:00',
    sendingMode: 'AUTO',
  },
  {
    seedKey: 'SELECTION_RECEIVED',
    type: 'PHOTO_SELECTION',
    name: 'Selection received',
    message: 'Hi {name}, we have received your photo selection for {event}. Thank you! Our team has started editing your photos. – {studio}',
    timingType: 'AFTER_SUBMITTED',
    days: 0,
    defaultTime: '10:00',
    sendingMode: 'AUTO',
  },
  {
    seedKey: 'SELECTION_EDITING_UPDATE',
    type: 'PHOTO_SELECTION',
    name: 'Editing update',
    message: 'Hi {name}, a quick update: your {event} photos are being edited, and we will let you know as soon as they are ready. – {studio}',
    timingType: 'AFTER_SUBMITTED',
    days: 7,
    defaultTime: '11:00',
    sendingMode: 'AUTO',
  },
  // Team (Assign team): to each person in the team when it is assigned. Manual: Ready to send, the studio taps Send.
  {
    seedKey: 'TEAM_ASSIGNED',
    type: 'TEAM',
    name: 'Team assigned',
    message: "Hi {member_name}, you've been assigned as {role} for {event} on {event_date}. Customer: {name}, contact: {phone}. – {studio}",
    timingType: 'ON_TEAM_ASSIGNED',
    days: 0,
    defaultTime: '10:00',
    sendingMode: 'MANUAL',
  },
]

/** The defaults that existed before the Photo selection timings: platforms already set up have them, so only the later ones are added. */
export const DT_SEED_FIRST_KEYS: readonly string[] = ['BOOKING_CONFIRMED', 'PAYMENT_DUE', 'EVENT_REMINDER', 'EVENT_TOMORROW', 'FINAL_PAYMENT', 'THANK_YOU', 'DUTY_REMINDER', 'SELECTION_PENDING']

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
 * Sending is Manual unless the type and timing can be automatic (see dtAutoOk).
 */
export function dtEffective(base: DtBase, o: DtOverride | null): DtEffective {
  const edited = Boolean(o && (o.message !== null || o.timingType !== null || o.days !== null || o.defaultTime !== null))
  const timingType = o?.timingType ?? base.timingType
  const sendingMode = dtAutoOk(base.type, timingType) ? (o?.sendingMode ?? base.sendingMode) : 'MANUAL'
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
  // Photo selection timings follow the selection, not the booking (see dtSelectionSendAt); Team ones the team being assigned.
  if (dtIsSelectionTiming(t.timingType) || t.timingType === DT_TEAM_TIMING) return dates.bookingDate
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
  if (dtIsSelectionTiming(t.timingType) || t.timingType === DT_TEAM_TIMING) return null
  if (t.timingType === 'BOOKING_DAY') return dtBookingDaySlot(t.defaultTime, now)
  const at = istDateTime(dtTargetDate(t, dates), t.defaultTime)
  return at.getTime() > now.getTime() ? at : null
}

/**
 * A booking's reminder from an Active Customer template, Auto or Manual: when it goes (the template's own
 * timing against the booking's real dates), and whether that moment has already passed. A passed one is
 * kept as Overdue at its true time (never moved forward or backdated, never sent on its own). "On booking
 * day" for a booking made today is the next slot (see dtBookingDaySlot); for an older booking (the backfill)
 * it is that day, so Overdue. Null for a template that is not about a booking.
 */
export function dtBookingReminderAt(
  t: { timingType: DtTiming; days: number; defaultTime: string },
  dates: { bookingDate: string; eventDate: string },
  now: Date,
): { at: Date; overdue: boolean } | null {
  if (dtIsSelectionTiming(t.timingType) || t.timingType === DT_TEAM_TIMING) return null
  if (t.timingType === 'BOOKING_DAY') {
    if (dates.bookingDate < toIstParts(now).date) return { at: istDateTime(dates.bookingDate, t.defaultTime), overdue: true }
    return { at: dtBookingDaySlot(t.defaultTime, now), overdue: false }
  }
  const at = istDateTime(dtTargetDate(t, dates), t.defaultTime)
  return { at, overdue: at.getTime() <= now.getTime() }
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
  const known = t.timingType === 'BOOKING_DAY' || (Boolean(dates.eventDate) && !dtIsSelectionTiming(t.timingType) && t.timingType !== DT_TEAM_TIMING)
  const wanted = known ? dtTargetDate(t, { bookingDate: dates.bookingDate, eventDate: dates.eventDate ?? dates.bookingDate }) : today
  if (ahead(wanted)) return { date: wanted, time: t.defaultTime, adjusted: false }
  return { date: ahead(today) ? today : addDays(today, 1), time: t.defaultTime, adjusted: known }
}

/** What a photo selection's automatic reminders are timed from. */
export interface DtSelectionTimes {
  sharedAt: Date | null
  submittedAt: Date | null
  /** The gallery's closing day, "YYYY-MM-DD". */
  deadline: string
  /** When the photos were marked delivered. */
  deliveredAt?: Date | null
}

/**
 * When a Photo selection template's automatic reminder goes, or null (nothing to send: the moment has
 * passed, or the photos weren't sent / submitted). 0 days after sent / submitted = right now, only if that
 * happened within the last day. Otherwise N days later at the default time. Before the gallery closes: N
 * days before the closing day at the default time.
 */
export function dtSelectionSendAt(t: { timingType: DtTiming; days: number; defaultTime: string }, times: DtSelectionTimes, now: Date): Date | null {
  if (t.timingType === 'BEFORE_DEADLINE') {
    const at = istDateTime(addDays(times.deadline, -t.days), t.defaultTime)
    return at.getTime() > now.getTime() ? at : null
  }
  const from = t.timingType === 'AFTER_SENT' ? times.sharedAt : t.timingType === 'AFTER_SUBMITTED' ? times.submittedAt : t.timingType === 'AFTER_DELIVERED' ? (times.deliveredAt ?? null) : null
  if (!from) return null
  if (t.days === 0) return now.getTime() - from.getTime() <= DAY_MS ? now : null
  const at = istDateTime(addDays(toIstParts(from).date, t.days), t.defaultTime)
  return at.getTime() > now.getTime() ? at : null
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
  .superRefine((v, ctx) => {
    if (!dtTimingOk(v.type, v.timingType)) ctx.addIssue({ code: 'custom', path: ['timingType'], message: dtTimingError(v.type, v.timingType) })
  })
  .transform((v) => ({ ...v, days: dtHasDays(v.timingType) ? v.days : 0, sendingMode: dtAutoOk(v.type, v.timingType) ? v.sendingMode : ('MANUAL' as const) }))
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
