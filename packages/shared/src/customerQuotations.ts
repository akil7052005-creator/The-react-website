// Customer quotations (behind CUSTOMER_QUOTATIONS_ENABLED). The studio fills a quotation for one
// customer; the server renders a branded JPEG (and an A4 PDF) that the studio sends on WhatsApp.
// No public link, nothing for the customer to fill.

import { z } from 'zod'
import type { CqFormatConfig, CqFormatOption } from './customerQuotationFormat'
import { quotationFinalPaise, type QuotationDiscountType } from './quotations'
import { amountSchema, dateSchema, emailSchema, phoneSchema } from './validators'

export const CQ_DESCRIPTIONS_MAX = 40
export const CQ_ITEMS_MAX = 30
export const CQ_QUANTITY_MAX = 99
/** Short points shown under a description in the image ("Both days", "2 photographers"). */
export const CQ_NOTES_MAX = 8
export const CQ_NOTE_LENGTH_MAX = 120
/** The first event plus the extra ones added with "Add another event". */
export const CQ_EVENTS_MAX = 6
/** Descriptions across all the events of one quotation (the image's height follows them). */
export const CQ_ALL_DESCRIPTIONS_MAX = 60
export const CQ_PAGE_SIZES = [10, 25, 50, 100] as const
export const CQ_DEFAULT_BRAND = '#0C447C'

export const CQ_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED'] as const
export type CqStatus = (typeof CQ_STATUSES)[number]
export const CQ_STATUS_LABELS: Record<CqStatus, string> = { DRAFT: 'Draft', SENT: 'Sent', ACCEPTED: 'Accepted', DECLINED: 'Declined' }

// ---------------------------------------------------------------- icons (no photos)

export const CQ_ICONS = ['camera', 'video', 'aperture', 'drone', 'sparkles', 'album', 'heart', 'music'] as const
export type CqIcon = (typeof CQ_ICONS)[number]
export const CQ_ICON_LABELS: Record<CqIcon, string> = {
  camera: 'Camera',
  video: 'Video',
  aperture: 'Candid',
  drone: 'Drone',
  sparkles: 'Other',
  album: 'Album',
  heart: 'Heart',
  music: 'Music',
}

/** Inner SVG markup for a 24×24 stroke icon (stroke = currentColor). Used by the image and the picker. */
export const CQ_ICON_SVG: Record<CqIcon, string> = {
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3.5v11L16 14"/>',
  aperture: '<circle cx="12" cy="12" r="10"/><path d="m14.3 8 5.7 9.9M9.7 8h11.5M7.4 12l5.7-10M9.7 16 4 6.1M14.3 16H2.8M16.6 12l-5.7 10"/>',
  drone: '<circle cx="5" cy="5" r="3"/><circle cx="19" cy="5" r="3"/><circle cx="5" cy="19" r="3"/><circle cx="19" cy="19" r="3"/><path d="m7.5 7.5 3 3m6-3-3 3m-6 6 3-3m6 3-3-3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>',
  sparkles: '<path d="M12 3 13.9 8.1 19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15v4m-2-2h4M5 3v3M3.5 4.5h3"/>',
  album: '<path d="M4 19.5V5a2 2 0 0 1 2-2h13v15H6.5A2.5 2.5 0 0 0 4 20.5 2.5 2.5 0 0 0 6.5 23H19v-5"/><path d="M9 7h6m-6 4h4"/>',
  heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
}

/** The default icon for a description, by keyword. */
export function cqIconFor(label: string): CqIcon {
  const l = label.toLowerCase()
  if (/drone|aerial/.test(l)) return 'drone'
  if (/candid/.test(l)) return 'aperture'
  if (/video|film|cinemat|reel/.test(l)) return 'video'
  if (/photo|camera|shoot|portrait/.test(l)) return 'camera'
  if (/album|book/.test(l)) return 'album'
  return 'sparkles'
}

// ---------------------------------------------------------------- text, numbers, dates

/** Trims, collapses repeated spaces, drops control characters and spaces just inside brackets ("( 40 sheets)" → "(40 sheets)"). */
export function cleanCqText(v: string) {
  return v
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/([([{]) /g, '$1')
    .replace(/ ([)\]}])/g, '$1')
    .trim()
}

/** "Nakshathra Studio" → "NS"; one word → its first two letters; nothing usable → "QT". */
export function studioInitials(name: string) {
  const words = name
    .normalize('NFKD')
    .replace(/[^A-Za-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (!words.length) return 'QT'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase().padEnd(2, 'Q')
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
}

/** NS-0001 */
export function cqNumber(initials: string, seq: number) {
  return `${initials}-${String(seq).padStart(4, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m, d }
}
/** "2027-02-01" → "1 Feb 2027" */
export function cqDate(iso: string) {
  const { y, m, d } = parts(iso)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
/** "1 – 2 Feb 2027", "30 Jan – 2 Feb 2027", "30 Dec 2026 – 1 Jan 2027", or one date. */
export function cqDateRange(start: string, end?: string | null) {
  if (!end || end === start) return cqDate(start)
  const a = parts(start)
  const b = parts(end)
  if (a.y !== b.y) return `${cqDate(start)} – ${cqDate(end)}`
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} – ${cqDate(end)}`
  return `${a.d} – ${cqDate(end)}`
}
/** "31 Dec" (the year only when it isn't the event's year). */
export function cqShortDate(iso: string, sameYearAs?: string) {
  const { y, m, d } = parts(iso)
  return sameYearAs && parts(sameYearAs).y === y ? `${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} ${y}`
}

/** ₹1,20,000/- (paise in) */
export function cqRupees(paise: number) {
  const r = paise / 100
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: Number.isInteger(r) ? 0 : 2, minimumFractionDigits: Number.isInteger(r) ? 0 : 2 }).format(r)}/-`
}
const plainRupees = (paise: number) => cqRupees(paise).replace(/\/-$/, '')

// ---------------------------------------------------------------- offer

/**
 * The small box under the TOTAL. With a discount: `headline` is the amount before it ("Original amount: ₹2,00,000"),
 * `applied` the second line ("10% off applied") and `detail` the studio's offer text. Otherwise `headline` is the offer text
 * (shown after "Offer:").
 */
export interface CqOfferBox {
  headline: string
  detail: string | null
  applied?: string
}

export interface CqOffer {
  offerText: string | null
  discountType: QuotationDiscountType
  /** Whole percent, or paise for AMOUNT. */
  discountValue: number
  offerValidTill: string | null
}

export function cqHasOffer(o: CqOffer) {
  return Boolean(o.offerText) || (o.discountType !== 'NONE' && o.discountValue > 0)
}

/** An offer shows (and counts) until the end of its "valid till" day (India time). */
export function cqOfferActive(o: CqOffer, today: string) {
  return cqHasOffer(o) && (!o.offerValidTill || o.offerValidTill >= today)
}

/** The price the customer pays: the offer only while it is active. Never below zero. */
export function cqFinalPaise(pricePaise: number, o: CqOffer, today: string) {
  if (!cqOfferActive(o, today)) return pricePaise
  return quotationFinalPaise(pricePaise, o.discountType, o.discountValue)
}

/**
 * The offer box: "15% off → ₹85,000", then the studio's offer text once (e.g. "Book before 31st December").
 * Only an offer text: that text alone. Null when there is no offer or it has expired.
 */
export function cqOfferLines(pricePaise: number, o: CqOffer, today: string): { headline: string; detail: string | null } | null {
  if (!cqOfferActive(o, today)) return null
  const hasDiscount = o.discountType !== 'NONE' && o.discountValue > 0
  if (!hasDiscount) return o.offerText ? { headline: o.offerText, detail: null } : null
  return { headline: `${offLabel(o)} → ${plainRupees(quotationFinalPaise(pricePaise, o.discountType, o.discountValue))}`, detail: o.offerText || null }
}

/** "15% off" or "₹5,000 off". */
const offLabel = (o: CqOffer) => (o.discountType === 'PERCENT' ? `${o.discountValue}% off` : `${plainRupees(o.discountValue)} off`)

/**
 * What the image's TOTAL box and the small box under it show. With an active discount the big TOTAL is what the
 * customer pays and the small box says what it was ("Original amount: ₹2,00,000", "10% off applied", then the
 * studio's offer text). An offer text alone, or no offer, leaves the TOTAL as the price. Display only: the amounts
 * come from cqFinalPaise and the stored price is untouched.
 */
export function cqTotalBox(pricePaise: number, o: CqOffer, today: string): { totalPaise: number; offer: CqOfferBox | null } {
  const lines = cqOfferLines(pricePaise, o, today)
  const totalPaise = cqFinalPaise(pricePaise, o, today)
  if (!lines || o.discountType === 'NONE' || o.discountValue <= 0) return { totalPaise, offer: lines }
  return { totalPaise, offer: { headline: `Original amount: ${plainRupees(pricePaise)}`, applied: `${offLabel(o)} applied`, detail: lines.detail } }
}

// ---------------------------------------------------------------- schemas

const clean = (v: unknown) => (typeof v === 'string' ? cleanCqText(v) : v)
/** The notes of a description: a list, or the text of the box (one point on each line). Blank lines go; each point is tidied. */
const cleanNotes = (v: unknown) => {
  const lines = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/) : v
  return Array.isArray(lines) ? lines.map((l) => (typeof l === 'string' ? cleanCqText(l) : l)).filter((l) => l !== '') : lines
}
const blank = (v: unknown) => {
  const c = clean(v)
  return c === '' || c === null ? undefined : c
}
const text = (label: string, max: number) =>
  z.preprocess(clean, z.string({ error: `${label} is required` }).min(1, `${label} is required`).max(max, `${label} must be at most ${max} characters`))
const optionalText = (max: number) => z.preprocess(blank, z.string().max(max, `Must be at most ${max} characters`).optional())
const optionalWebsite = z.preprocess(
  (v) => {
    const c = blank(v)
    return typeof c === 'string' && !/^https?:\/\//i.test(c) ? `https://${c}` : c
  },
  z
    .string()
    .max(200, 'Website is too long')
    .refine((v) => /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v), 'Enter a valid website, e.g. www.yourstudio.in')
    .optional(),
)
const optionalId = z.preprocess(blank, z.uuid().optional())

export const cqDescriptionSchema = z.object({
  id: optionalId,
  label: text('Description', 120),
  quantity: z.coerce.number({ error: 'Enter a quantity' }).int('Use a whole number').min(1, 'At least 1').max(CQ_QUANTITY_MAX, `At most ${CQ_QUANTITY_MAX}`).default(1),
  /** Empty = matched by keyword (cqIconFor). */
  icon: z.preprocess(blank, z.enum(CQ_ICONS).optional()),
  /** Points under the description, one per line in the form. None = nothing extra in the image. */
  notes: z.preprocess(
    cleanNotes,
    z
      .array(z.string().max(CQ_NOTE_LENGTH_MAX, `Each note must be at most ${CQ_NOTE_LENGTH_MAX} characters`))
      .max(CQ_NOTES_MAX, `At most ${CQ_NOTES_MAX} notes for one description`)
      .default([]),
  ),
})
export const cqItemSchema = z.object({ id: optionalId, label: text('Item', 120) })

/** One more event of the same quotation (the first event is the quotation's own Event / date / location fields). */
export const cqExtraEventSchema = z.object({
  id: optionalId,
  event: text('Event', 80),
  eventDate: dateSchema,
  endDate: z.preprocess(blank, dateSchema.optional()),
  location: text('Event location', 120),
  descriptions: z.array(cqDescriptionSchema).min(1, 'Add at least one description').max(CQ_DESCRIPTIONS_MAX, `At most ${CQ_DESCRIPTIONS_MAX} descriptions`),
})

export const customerQuotationSchema = z
  .object({
    customerName: text('Customer name', 80),
    phone: phoneSchema,
    event: text('Event', 80),
    eventDate: dateSchema,
    endDate: z.preprocess(blank, dateSchema.optional()),
    location: text('Event location', 120),
    title: text('Title', 120),
    descriptions: z.array(cqDescriptionSchema).min(1, 'Add at least one description').max(CQ_DESCRIPTIONS_MAX, `At most ${CQ_DESCRIPTIONS_MAX} descriptions`),
    /** More events with their own descriptions (none = a single-event quotation, as always). */
    extraEvents: z.array(cqExtraEventSchema).max(CQ_EVENTS_MAX - 1, `At most ${CQ_EVENTS_MAX} events`).default([]),
    items: z.array(cqItemSchema).max(CQ_ITEMS_MAX, `At most ${CQ_ITEMS_MAX} items`).default([]),
    /** The template (Customize format) the image uses; empty = the built-in Classic design. */
    formatId: z.preprocess(blank, z.uuid().optional()),
    /** ₹ (package price). */
    price: amountSchema,
    offerText: optionalText(200),
    discountType: z.enum(['NONE', 'PERCENT', 'AMOUNT']).default('NONE'),
    /** % (1–100) or ₹, by discountType. */
    discountValue: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number({ error: 'Enter a number' }).optional()),
    offerValidTill: z.preprocess(blank, dateSchema.optional()),
    contactName: optionalText(80),
    contactRole: optionalText(60),
    contactPhone: z.preprocess(blank, phoneSchema.optional()),
    contactEmail: z.preprocess(blank, emailSchema.optional()),
    contactWebsite: optionalWebsite,
  })
  .superRefine((q, ctx) => {
    if (q.endDate && q.endDate < q.eventDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after the event date' })
    q.extraEvents.forEach((e, i) => {
      if (e.endDate && e.endDate < e.eventDate) ctx.addIssue({ code: 'custom', path: ['extraEvents', i, 'endDate'], message: 'End date must be on or after the event date' })
    })
    if (q.descriptions.length + q.extraEvents.reduce((n, e) => n + e.descriptions.length, 0) > CQ_ALL_DESCRIPTIONS_MAX)
      ctx.addIssue({ code: 'custom', path: ['descriptions'], message: `At most ${CQ_ALL_DESCRIPTIONS_MAX} descriptions in all the events together` })
    if (q.discountType === 'NONE') return
    const v = q.discountValue
    if (v === undefined || !Number.isFinite(v) || v <= 0) return void ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Enter the discount' })
    if (q.discountType === 'PERCENT' && (!Number.isInteger(v) || v > 100)) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Enter a whole percent from 1 to 100' })
    if (q.discountType === 'AMOUNT') {
      if (Math.round(v * 100) / 100 !== v) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Use at most 2 decimal places' })
      else if (v >= q.price) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'The discount must be less than the price' })
    }
  })
export type CustomerQuotationInput = z.input<typeof customerQuotationSchema>
export type CustomerQuotationOutput = z.output<typeof customerQuotationSchema>

/** Stored discountValue: whole percent, or paise for AMOUNT; 0 when NONE. */
export function cqStoredDiscount(q: Pick<CustomerQuotationOutput, 'discountType' | 'discountValue'>) {
  if (q.discountType === 'NONE' || !q.discountValue) return 0
  return q.discountType === 'AMOUNT' ? Math.round(q.discountValue * 100) : q.discountValue
}

/** Settings → Studio details: the quotation image's brand (new, optional fields). */
export const cqBrandingSchema = z.object({
  tagline: optionalText(120),
  brandColour: z.preprocess(blank, z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #0C447C').optional()),
  contactName: optionalText(80),
  contactRole: optionalText(60),
})
export type CqBrandingInput = z.input<typeof cqBrandingSchema>

export const cqStatusSchema = z.object({ status: z.enum(['ACCEPTED', 'DECLINED']) })
export const cqLinkSchema = z.object({ bookingId: z.uuid() })

export const cqListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((n) => (CQ_PAGE_SIZES as readonly number[]).includes(n), 'Unknown page size')
    .default(10),
  q: z.preprocess(blank, z.string().max(80).optional()),
  status: z.preprocess(blank, z.enum(CQ_STATUSES).optional()),
  from: z.preprocess(blank, dateSchema.optional()),
  to: z.preprocess(blank, dateSchema.optional()),
})
export type CqListQuery = z.output<typeof cqListQuerySchema>

// ---------------------------------------------------------------- DTOs

export interface CqBrandingDto {
  tagline: string | null
  brandColour: string
  contactName: string | null
  contactRole: string | null
}

export interface CqContactDto {
  name: string | null
  role: string | null
  phone: string | null
  email: string | null
  website: string | null
}

/** New customer quotation: what comes from Settings → Studio details. */
export interface CqDefaultsDto {
  studioName: string
  hasLogo: boolean
  branding: CqBrandingDto
  contact: CqContactDto
  /** The studio's own templates (Customize format), for the Template box. The built-in Classic is always there too. */
  formats: CqFormatOption[]
}

export interface CqExtraEventDto {
  id: string
  event: string
  eventDate: string
  endDate: string | null
  location: string
  descriptions: CqDescriptionDto[]
}

export interface CqDescriptionDto {
  id: string
  label: string
  quantity: number
  icon: CqIcon
  notes: string[]
}

/** One description in the image; `notes` is only there when it has some, so quotations without notes keep their hash. */
export interface CqRenderLine {
  label: string
  quantity: number
  icon: CqIcon
  notes?: string[]
}

export interface CustomerQuotationDto {
  id: string
  number: string
  customerName: string
  phone: string
  event: string
  eventDate: string
  endDate: string | null
  location: string
  title: string
  pricePaise: number
  /** After the offer, while it is active. */
  finalPricePaise: number
  offerText: string | null
  discountType: QuotationDiscountType
  discountValue: number
  offerValidTill: string | null
  offerActive: boolean
  contact: CqContactDto
  descriptions: CqDescriptionDto[]
  /** More events after the first (empty for an ordinary one-event quotation). */
  extraEvents: CqExtraEventDto[]
  items: { id: string; label: string }[]
  /** The template used, or null = the built-in Classic design. */
  formatId: string | null
  status: CqStatus
  bookingId: string | null
  currentVersion: number
  /** The saved details differ from the latest image (Generate makes a new version). */
  changedSinceVersion: boolean
  createdAt: string
  updatedAt: string
}

export interface CqVersionDto {
  version: number
  createdAt: string
  /** Short-lived signed links. */
  imageUrl: string
  pdfUrl: string
}

export interface CustomerQuotationDetailDto extends CustomerQuotationDto {
  versions: CqVersionDto[]
}

export interface CqRenderEvent {
  event: string
  dateLabel: string
  location: string
  descriptions: CqRenderLine[]
}

/** Everything the image shows (and the snapshot kept with each version). */
export interface CqRenderData {
  studioName: string
  tagline: string | null
  brandColour: string
  logoDataUri: string | null
  title: string
  customerName: string
  phone: string
  event: string
  location: string
  dateLabel: string
  descriptions: CqRenderLine[]
  /** Only with more than one event: every event (the first too) with its own descriptions; `dateLabel` is then the whole span. */
  events?: CqRenderEvent[]
  /** Only for a non-Classic template; absent = the original design. */
  format?: CqFormatConfig
  items: string[]
  /** The big TOTAL: what the customer pays (the price after an active discount). */
  totalLabel: string
  offer: CqOfferBox | null
  contact: CqContactDto
}

/** For the app to draw a saved quotation's image: send `hash` back with the JPEG. `version` already shows exactly this (else null). */
export interface CqRenderInfoDto {
  data: CqRenderData
  hash: string
  version: number | null
}

/** A customer quotation offered as a suggestion (the quotation form's customer fields, and Add booking). */
export interface CqSuggestionDto {
  id: string
  number: string
  customerName: string
  phone: string
  event: string
  eventDate: string
  endDate: string | null
  location: string
  /** After the offer (while it is valid). */
  finalPricePaise: number
  status: CqStatus
  bookingId: string | null
  updatedAt: string
}

/** `forBooking`: only Draft / Sent / Accepted quotations without a booking (Add booking's suggestions). */
export const cqSuggestQuerySchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(80),
  forBooking: z.preprocess((v) => v === '1' || v === 'true' || v === true, z.boolean()).default(false),
})
export type CqSuggestQuery = z.output<typeof cqSuggestQuerySchema>
