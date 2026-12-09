// Reminders: WhatsApp reminders to customers (bookings), staff, and Photo Selection customers, written
// from studio message templates. Money is integer paise; dates are YYYY-MM-DD (India).

import { formatINR } from './money'

export const REMINDER_AUDIENCES = ['CUSTOMER', 'STAFF', 'PHOTO_SELECTION'] as const
export type ReminderAudience = (typeof REMINDER_AUDIENCES)[number]
export const REMINDER_AUDIENCE_LABELS: Record<ReminderAudience, string> = { CUSTOMER: 'Customer', STAFF: 'Staff', PHOTO_SELECTION: 'Photo selection' }

/** The variables each audience's messages can use, in the order their buttons are shown. */
export const REMINDER_PLACEHOLDERS: Record<ReminderAudience, readonly string[]> = {
  CUSTOMER: ['name', 'event', 'event_date', 'end_date', 'location', 'due', 'order_price', 'studio'],
  STAFF: ['staff_name', 'role', 'event', 'event_date', 'end_date', 'location', 'venue', 'report_time', 'studio'],
  PHOTO_SELECTION: ['name', 'event', 'gallery_link', 'code', 'photo_count', 'gallery_expiry', 'studio'],
}

/** The booking's optional details: empty is fine (nothing is shown and the spaces/commas around are tidied). */
export const OPTIONAL_PLACEHOLDERS: readonly string[] = ['end_date', 'location']

/** What each variable is called on the form, for "Missing value" messages. */
export const PLACEHOLDER_LABELS: Record<string, string> = {
  name: 'Customer name',
  event: 'Event',
  event_date: 'Event date',
  end_date: 'End date',
  location: 'Event location',
  due: 'Due',
  order_price: 'Order price',
  studio: 'Studio name',
  staff_name: 'Staff name',
  role: 'Role',
  venue: 'Venue',
  report_time: 'Report time',
  gallery_link: 'Gallery link',
  code: 'Code',
  photo_count: 'Photo count',
  gallery_expiry: 'Gallery expiry',
  // Team templates.
  phone: 'Customer phone',
  member_name: 'Team member name',
  captain_name: 'Captain name',
  captain_phone: 'Captain phone',
}

/** Template approval. READY: the provider doesn't need approval (sent as written). */
export const TEMPLATE_APPROVAL_STATUSES = ['READY', 'PENDING', 'APPROVED', 'REJECTED'] as const
export type TemplateApprovalStatus = (typeof TEMPLATE_APPROVAL_STATUSES)[number]
export const TEMPLATE_APPROVAL_LABELS: Record<TemplateApprovalStatus, string> = { READY: 'Ready', PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected' }
export const isTemplateSendable = (s: TemplateApprovalStatus) => s === 'READY' || s === 'APPROVED'

export const DEFAULT_REMINDER_TEMPLATES = [
  {
    key: 'PAYMENT_DUE',
    audience: 'CUSTOMER',
    name: 'Payment due',
    body: 'Hi {name}, your balance of {due} for your {event} on {event_date} is due. Thank you! – {studio}',
  },
  {
    key: 'EVENT_REMINDER',
    audience: 'CUSTOMER',
    name: 'Event reminder',
    body: "Hi {name}, your {event} is on {event_date}. We're excited to capture it! – {studio}",
  },
  {
    key: 'DUTY_REMINDER',
    audience: 'STAFF',
    name: 'Duty reminder',
    body: 'Hi {staff_name}, you have {event} duty on {event_date} at {venue}. Please report by {report_time}. – {studio}',
  },
  {
    key: 'SELECTION_PENDING',
    audience: 'PHOTO_SELECTION',
    name: 'Selection pending',
    body: 'Hi {name}, your {event} photos are waiting! Kindly select your favourites here: {gallery_link} (Code: {code}). Gallery open till {gallery_expiry}. – {studio}',
  },
] as const satisfies readonly { key: string; audience: ReminderAudience; name: string; body: string }[]

export const REMINDER_TEMPLATE_NAME_MAX = 60
export const REMINDER_MESSAGE_MAX = 1000

/** The key a template name is unique by (per studio and audience): trimmed, single spaces, lower case. */
export const reminderTemplateKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** Sample values for the Templates tab's live preview. */
export const REMINDER_SAMPLE_VALUES: Record<string, string> = {
  name: 'Priya',
  event: 'Wedding',
  event_date: '22 Nov 2026',
  end_date: '23 Nov 2026',
  location: 'Sri Mahal, Chennai',
  due: '₹45,000',
  order_price: '₹1,20,000',
  studio: 'Your Studio',
  staff_name: 'Arun',
  role: 'Photographer',
  venue: 'Sri Mahal, Chennai',
  report_time: '7:30 AM',
  gallery_link: 'https://www.wedmanage.com/select/abc123',
  code: '123456',
  photo_count: '850',
  gallery_expiry: '30 Nov 2026',
}

const PLACEHOLDER_RE = /\{([a-z_]+)\}/g

/** The known placeholders a message uses (unknown `{words}` are left as plain text). */
export function usedPlaceholders(body: string, audience: ReminderAudience): string[] {
  const known = REMINDER_PLACEHOLDERS[audience]
  const out: string[] = []
  for (const m of body.matchAll(PLACEHOLDER_RE)) if (known.includes(m[1]) && !out.includes(m[1])) out.push(m[1])
  return out
}

export interface RenderedReminder {
  text: string
  /** Known placeholders the message uses that have no value. */
  missing: string[]
}

/** Marks where an empty optional placeholder was, so only those lines are tidied. */
const EMPTY_MARK = '\u0000'

/** A line that had an empty {location} / {end_date}: no double spaces, no stray or doubled commas, no space before punctuation. */
function tidyLine(line: string) {
  return line
    .replace(/\u0000/g, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/[ \t]+([,.;:!?)])/g, '$1')
    .replace(/,(?:[ \t]*,)+/g, ',')
    .replace(/(^|\()[ \t]*,[ \t]*/g, '$1')
    .replace(/[ \t]*[–-][ \t]*([,.!?]|$)/g, '$1')
    .replace(/,([.!?]|$)/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/**
 * Fills a message's placeholders. Only the audience's own placeholders are replaced; anything else in
 * braces stays as written, so a typo never stops a message. A used placeholder with no value is listed
 * in `missing` (and left as `{name}` in the text). The optional ones ({location}, {end_date}) are never
 * missing: empty, they show nothing and their line's extra spaces and commas are tidied.
 */
export function renderReminder(body: string, audience: ReminderAudience, values: Record<string, string | null | undefined>): RenderedReminder {
  const known = REMINDER_PLACEHOLDERS[audience]
  const missing: string[] = []
  let emptied = false
  const text = body.replace(PLACEHOLDER_RE, (whole, key: string) => {
    if (!known.includes(key)) return whole
    const v = values[key]
    if (v === null || v === undefined || String(v).trim() === '') {
      if (OPTIONAL_PLACEHOLDERS.includes(key)) {
        emptied = true
        return EMPTY_MARK
      }
      if (!missing.includes(key)) missing.push(key)
      return whole
    }
    return String(v)
  })
  return { text: emptied ? text.split('\n').map((l) => (l.includes(EMPTY_MARK) ? tidyLine(l) : l)).join('\n') : text, missing }
}

/** "Missing value: Venue ({venue}), Report time ({report_time})". */
export function missingValuesMessage(missing: readonly string[]): string {
  return `Missing value${missing.length > 1 ? 's' : ''}: ${missing.map((k) => `${PLACEHOLDER_LABELS[k] ?? k} ({${k}})`).join(', ')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-11-22" → "22 Nov 2026". */
export function formatReminderDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return ''
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** Money in messages: ₹45,000 (₹45,000.50 with paise). */
export const formatReminderMoney = (paise: number) => formatINR(paise)

// ---------------------------------------------------------------- Bookings

export const BOOKING_PAY_STATUSES = ['UNPAID', 'PARTLY_PAID', 'PAID'] as const
export type BookingPayStatus = (typeof BOOKING_PAY_STATUSES)[number]
export const BOOKING_PAY_STATUS_LABELS: Record<BookingPayStatus, string> = { UNPAID: 'Unpaid', PARTLY_PAID: 'Partly paid', PAID: 'Paid' }

/** Due = order price − everything paid (never below 0). */
export const bookingDue = (orderPricePaise: number, paidPaise: number) => Math.max(0, orderPricePaise - paidPaise)

/** Unpaid (nothing paid) / Partly paid / Paid (nothing due). */
export function bookingPayStatus(orderPricePaise: number, paidPaise: number): BookingPayStatus {
  if (bookingDue(orderPricePaise, paidPaise) === 0) return 'PAID'
  return paidPaise > 0 ? 'PARTLY_PAID' : 'UNPAID'
}

// ---------------------------------------------------------------- Staff

export const STAFF_ROLES = ['PHOTOGRAPHER', 'VIDEOGRAPHER', 'ASSISTANT', 'EDITOR', 'OTHER'] as const
export type StaffRole = (typeof STAFF_ROLES)[number]
export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  PHOTOGRAPHER: 'Photographer',
  VIDEOGRAPHER: 'Videographer',
  ASSISTANT: 'Assistant',
  EDITOR: 'Editor',
  OTHER: 'Other',
}

// ---------------------------------------------------------------- Reminders

/**
 * SCHEDULED → (at its time) SENDING → SENT, or back to SCHEDULED for a retry, then FAILED.
 * READY: due, waiting for the studio to tap "Send on WhatsApp" (while automatic WhatsApp sending
 * isn't set up, messages go out from the studio's own WhatsApp).
 */
// PAUSED: an automatic reminder held while Wedmanage's auto-sending is off (default templates).
// OVERDUE: made from an Active template for a booking whose time for it had already passed; never sent on its
// own, the studio can still send it, edit it (a new time) or delete it.
export const REMINDER_STATUSES = ['SCHEDULED', 'SENDING', 'READY', 'SENT', 'FAILED', 'CANCELLED', 'PAUSED', 'OVERDUE'] as const
export type ReminderStatus = (typeof REMINDER_STATUSES)[number]
export const REMINDER_STATUS_LABELS: Record<ReminderStatus, string> = {
  SCHEDULED: 'Scheduled',
  SENDING: 'Sending',
  READY: 'Ready to send',
  SENT: 'Sent',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PAUSED: 'Paused',
  OVERDUE: 'Overdue',
}

export const REMINDER_MAX_ATTEMPTS = 3
/** Wait before retry n (1-based): 1, 5, then 15 minutes. */
export const reminderRetryDelayMs = (attempt: number) => [60_000, 5 * 60_000, 15 * 60_000][Math.min(Math.max(attempt, 1), 3) - 1]
/** WhatsApp credits per reminder (the same as the existing selection reminder). */
export const REMINDER_CREDIT_COST = 1
export const NO_CREDIT_ERROR = 'No WhatsApp credit'

export const REPEAT_EVERY_MAX_DAYS = 30
export const REPEAT_TIMES_MAX = 10

/** The studio's local time (Asia/Kolkata, UTC+5:30, no daylight saving) as a moment: "2026-11-22" + "18:30". */
export function istDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time.length === 5 ? `${time}:00` : time}+05:30`)
}

/** A moment shown in India: { date: "2026-11-22", time: "18:30" }. */
export function toIstParts(d: Date): { date: string; time: string } {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000).toISOString()
  return { date: ist.slice(0, 10), time: ist.slice(11, 16) }
}

// ---------------------------------------------------------------- API shapes

export interface ReminderTemplateDto {
  id: string
  audience: ReminderAudience
  name: string
  body: string
  isDefault: boolean
  approvalStatus: TemplateApprovalStatus
  rejectionReason: string | null
  updatedAt: string
}

export interface BookingDto {
  id: string
  bookingDate: string
  customerName: string
  phone: string
  eventName: string
  eventDate: string
  /** Optional: a multi-day event's last day (YYYY-MM-DD). */
  endDate: string | null
  /** Optional event location. */
  location: string | null
  orderPricePaise: number
  paidPaise: number
  advancePaise: number
  duePaise: number
  status: BookingPayStatus
  scheduledReminders: number
  createdAt: string
}

export interface BookingPaymentDto {
  id: string
  amountPaise: number
  paidOn: string
  isAdvance: boolean
  createdAt: string
}

export interface BookingDetailDto extends BookingDto {
  payments: BookingPaymentDto[]
  /** Set when saving the booking made a new version of its invoice (the price or advance changed). */
  newInvoice?: { id: string; number: string } | null
}

export interface StaffDto {
  id: string
  name: string
  phone: string
  role: StaffRole
  dayRatePaise: number | null
  upcomingDuty: { bookingId: string; eventName: string; eventDate: string } | null
  scheduledReminders: number
  createdAt: string
}

export interface ReminderDto {
  id: string
  type: ReminderAudience
  templateId: string | null
  body: string
  /** The message as sent, or as it would be sent now. */
  message: string
  toName: string
  phone: string
  /** Customer reminders: the Due it mentions. */
  duePaise: number | null
  /** Staff reminders: the event and its date. */
  event: { bookingId: string; name: string; date: string } | null
  venue: string | null
  reportTime: string | null
  sendAt: string
  status: ReminderStatus
  error: string | null
  attempts: number
  sentAt: string | null
  auto: boolean
  /** Made by an Active template for the booking: Automatic or Manual (a tap to send); null = made by hand. */
  mode: 'AUTOMATIC' | 'MANUAL' | null
  createdAt: string
}

/** The values a reminder's placeholders are filled with (for the form's live preview). */
export type ReminderValues = Record<string, string>

export interface ReminderListDto {
  reminders: ReminderDto[]
  values: ReminderValues
}

export interface PhotoSelectionReminderContextDto extends ReminderListDto {
  selection: { id: string; customerName: string; phone: string | null; event: string; sent: boolean; done: boolean }
}

export interface RemindersStatusDto {
  creditBalance: number
  /** True when reminders go out on their own (WhatsApp Business API); otherwise the studio taps Send. */
  autoSend: boolean
  /** Reminders that failed for lack of credit in the last 30 days. */
  noCreditFailures: number
  /** Reminders due and waiting for "Send on WhatsApp". */
  ready: number
  selectionAutoReminderDays: number | null
  /** Default time for a new reminder ("HH:MM", India), or null for "in about an hour". */
  reminderDefaultTime: string | null
}
