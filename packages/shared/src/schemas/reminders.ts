import { z } from 'zod'
import {
  BOOKING_PAY_STATUSES,
  REMINDER_AUDIENCES,
  REMINDER_MESSAGE_MAX,
  REMINDER_TEMPLATE_NAME_MAX,
  REPEAT_EVERY_MAX_DAYS,
  REPEAT_TIMES_MAX,
  STAFF_ROLES,
} from '../reminders'
import { amountSchema, dateSchema, hasMaxTwoDecimals, phoneSchema, requiredText } from '../validators'

const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v)
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

const messageSchema = requiredText('Message', REMINDER_MESSAGE_MAX)
const optionalId = z.preprocess(blankToUndefined, z.uuid('Invalid id').optional())

/** ₹ typed by a user that may be 0 (Advance paid, Due, Day rate). */
const rupeesOrZero = (label: string) =>
  z.coerce
    .number({ error: `Enter ${label}` })
    .refine((n) => Number.isFinite(n) && n >= 0, `${label} can't be negative`)
    .refine(hasMaxTwoDecimals, 'Use at most 2 decimal places')
    .refine((n) => n <= 10_000_000, 'Amount is too large')

// ---------------------------------------------------------------- Templates

export const reminderTemplateSchema = z.object({
  name: requiredText('Template name', REMINDER_TEMPLATE_NAME_MAX),
  audience: z.enum(REMINDER_AUDIENCES, { error: 'Choose who it is for' }),
  body: messageSchema,
})
export type ReminderTemplateInput = z.input<typeof reminderTemplateSchema>

/** Editing a template: its audience stays as it was. */
export const reminderTemplateUpdateSchema = reminderTemplateSchema.omit({ audience: true })

// ---------------------------------------------------------------- Bookings

/** Optional text: trimmed, single spaces; empty → undefined. */
const optionalTrimmed = (label: string, max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() || undefined : blankToUndefined(v)), z.string().max(max, `${label} must be at most ${max} characters`).optional())

export const bookingSchema = z
  .object({
    customerName: requiredText('Customer name', 80),
    phone: phoneSchema,
    eventName: requiredText('Event name', 80),
    /** Optional (the same customer details as quotations). */
    location: optionalTrimmed('Event location', 200),
    eventDate: dateSchema,
    /** Optional; on or after the event date. */
    endDate: z.preprocess(blankToUndefined, dateSchema.optional()),
    orderPrice: amountSchema,
    advance: z.preprocess(blankToUndefined, rupeesOrZero('Advance paid').optional()).transform((v) => v ?? 0),
  })
  .refine((b) => b.advance <= b.orderPrice, { path: ['advance'], message: "Advance paid can't be more than the order price" })
  .refine((b) => !b.endDate || b.endDate >= b.eventDate, { path: ['endDate'], message: 'End date must be on or after the event date' })
export type BookingInput = z.input<typeof bookingSchema>
export type BookingOutput = z.output<typeof bookingSchema>

export const bookingPaymentSchema = z.object({
  amount: amountSchema,
  paidOn: dateSchema,
})
export type BookingPaymentInput = z.input<typeof bookingPaymentSchema>

export const bookingListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(100).optional().transform((v) => v || undefined),
  status: z.preprocess(blankToUndefined, z.enum(BOOKING_PAY_STATUSES).optional()),
})
export type BookingListQuery = z.output<typeof bookingListQuerySchema>

// ---------------------------------------------------------------- Staff

export const staffSchema = z.object({
  name: requiredText('Staff name', 80),
  phone: phoneSchema,
  role: z.enum(STAFF_ROLES, { error: 'Choose a role' }),
  dayRate: z.preprocess(blankToUndefined, rupeesOrZero('Day rate').optional()).transform((v) => v ?? null),
})
export type StaffInput = z.input<typeof staffSchema>

export const staffListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(100).optional().transform((v) => v || undefined),
})
export type StaffListQuery = z.output<typeof staffListQuerySchema>

// ---------------------------------------------------------------- Reminders

/** When: "Send now", or a date and time (India) that must be in the future (checked by the server). */
const whenShape = {
  sendNow: z.boolean().default(false),
  date: z.preprocess(blankToUndefined, dateSchema.optional()),
  time: z.preprocess(blankToUndefined, z.string().regex(TIME_RE, 'Enter a time like 18:30').optional()),
}
const needsWhen = (r: { sendNow: boolean; date?: string; time?: string }, ctx: z.RefinementCtx) => {
  if (r.sendNow) return
  if (!r.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'Choose a date, or Send now' })
  if (!r.time) ctx.addIssue({ code: 'custom', path: ['time'], message: 'Choose a time, or Send now' })
}

export const customerReminderSchema = z
  .object({
    templateId: optionalId,
    body: messageSchema,
    /** Due in ₹; empty = the booking's due at send time. */
    due: z.preprocess(blankToUndefined, rupeesOrZero('Due').optional()),
    ...whenShape,
  })
  .superRefine(needsWhen)
export type CustomerReminderInput = z.input<typeof customerReminderSchema>
export type CustomerReminderOutput = z.output<typeof customerReminderSchema>

export const staffReminderSchema = z
  .object({
    templateId: optionalId,
    body: messageSchema,
    bookingId: optionalId,
    venue: z.preprocess(blankToUndefined, z.string().trim().max(120, 'Venue must be at most 120 characters').optional()),
    reportTime: z.preprocess(blankToUndefined, z.string().trim().max(40, 'Report time must be at most 40 characters').optional()),
    /** "Also send to": one more reminder for each. */
    alsoStaffIds: z.array(z.uuid('Invalid id')).max(50).default([]),
    ...whenShape,
  })
  .superRefine(needsWhen)
export type StaffReminderInput = z.input<typeof staffReminderSchema>
export type StaffReminderOutput = z.output<typeof staffReminderSchema>

export const selectionReminderSchema = z
  .object({
    templateId: optionalId,
    body: messageSchema,
    /** Only when the project has no customer phone: kept on the reminder only. */
    phone: z.preprocess(blankToUndefined, phoneSchema.optional()),
    repeat: z
      .object({
        everyDays: z.coerce.number().int().min(1, 'At least every 1 day').max(REPEAT_EVERY_MAX_DAYS, `At most every ${REPEAT_EVERY_MAX_DAYS} days`),
        times: z.coerce.number().int().min(1, 'At least 1 time').max(REPEAT_TIMES_MAX, `At most ${REPEAT_TIMES_MAX} times`),
      })
      .nullable()
      .default(null),
    ...whenShape,
  })
  .superRefine(needsWhen)
export type SelectionReminderInput = z.input<typeof selectionReminderSchema>
export type SelectionReminderOutput = z.output<typeof selectionReminderSchema>

/**
 * Reminders → Team: a one-off reminder to someone in a booking's team (the Captain or a member, by their number).
 * The message may use the Team template values ({member_name}, {role}, {name}, {phone}, …), filled in for that person.
 */
export const teamReminderSchema = z
  .object({
    phone: phoneSchema,
    body: messageSchema,
    ...whenShape,
  })
  .superRefine(needsWhen)
export type TeamReminderInput = z.input<typeof teamReminderSchema>
export type TeamReminderOutput = z.output<typeof teamReminderSchema>

/** Editing a scheduled reminder (only the fields its type uses are applied). */
export const reminderUpdateSchema = z
  .object({
    body: messageSchema,
    due: z.preprocess(blankToUndefined, rupeesOrZero('Due').optional()),
    bookingId: optionalId,
    venue: z.preprocess(blankToUndefined, z.string().trim().max(120).optional()),
    reportTime: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
    ...whenShape,
  })
  .superRefine(needsWhen)
export type ReminderUpdateInput = z.input<typeof reminderUpdateSchema>
export type ReminderUpdateOutput = z.output<typeof reminderUpdateSchema>

/** Photo Selection studio default: auto-send a reminder X days after sending (null = off). */
export const reminderSettingsSchema = z.object({
  selectionAutoReminderDays: z.union([z.null(), z.coerce.number().int().min(1, 'At least 1 day').max(60, 'At most 60 days')]).optional(),
  /** Settings → Reminders: default send time ("HH:MM", India); null clears it. */
  reminderDefaultTime: z.union([z.null(), z.string().regex(TIME_RE, 'Enter a time like 10:00')]).optional(),
})
export type ReminderSettingsInput = z.input<typeof reminderSettingsSchema>
