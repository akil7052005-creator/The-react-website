// Quotations (behind QUOTATIONS_ENABLED). The studio makes a quotation and shares its link; customers
// fill their details and tick the services they need; Add booking can fill itself from a response.

import { z } from 'zod'
import { amountSchema, dateSchema, emailSchema, hasMaxTwoDecimals, phoneSchema, requiredText } from './validators'

export const QUOTATION_TITLE_MAX = 120
export const QUOTATION_LABEL_MAX = 120
export const QUOTATION_SERVICES_MAX = 30
export const QUOTATION_ITEMS_MAX = 30
export const QUOTATION_OFFER_TEXT_MAX = 200
export const QUOTATION_NAME_MAX = 80
export const QUOTATION_EVENT_MAX = 80
export const QUOTATION_LOCATION_MAX = 120
export const QUOTATION_PAGE_SIZES = [10, 25, 50, 100] as const
/** Public link tokens: random, URL-safe, at least this long. */
export const QUOTATION_TOKEN_MIN = 22

export const QUOTATION_DEFAULT_SERVICES = ['Traditional photography', 'Traditional videography', 'Candid photography', 'Drone'] as const

export const QUOTATION_DISCOUNT_TYPES = ['NONE', 'PERCENT', 'AMOUNT'] as const
export type QuotationDiscountType = (typeof QUOTATION_DISCOUNT_TYPES)[number]
export const QUOTATION_DISCOUNT_LABELS: Record<QuotationDiscountType, string> = { NONE: 'None', PERCENT: '%', AMOUNT: '₹' }

export const QUOTATION_RESPONSE_STATUSES = ['NEW', 'CONTACTED', 'BOOKED'] as const
export type QuotationResponseStatus = (typeof QUOTATION_RESPONSE_STATUSES)[number]
export const QUOTATION_STATUS_LABELS: Record<QuotationResponseStatus, string> = { NEW: 'New', CONTACTED: 'Contacted', BOOKED: 'Booked' }

/**
 * The price after the offer, in paise. PERCENT: value is a whole percent (1–99). AMOUNT: value is paise
 * off. Never below zero; NONE (or no value) is the price itself.
 */
export function quotationFinalPaise(pricePaise: number, discountType: QuotationDiscountType, discountValue: number): number {
  if (!discountValue || discountValue <= 0) return pricePaise
  if (discountType === 'PERCENT') return Math.max(0, Math.round((pricePaise * (100 - Math.min(discountValue, 100))) / 100))
  if (discountType === 'AMOUNT') return Math.max(0, pricePaise - discountValue)
  return pricePaise
}

/** "₹10,000 off" / "15% off" / null when there is no discount. */
export function quotationDiscountLabel(discountType: QuotationDiscountType, discountValue: number): string | null {
  if (!discountValue || discountType === 'NONE') return null
  if (discountType === 'PERCENT') return `${discountValue}% off`
  return `${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: Number.isInteger(discountValue / 100) ? 0 : 2 }).format(discountValue / 100)} off`
}

/** Drops control characters (keeps new lines) and trims. Customer text is always shown as plain text. */
export function cleanQuotationText(v: string) {
  return v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim()
}

const clean = (v: unknown) => (typeof v === 'string' ? cleanQuotationText(v) : v)
const blankToUndefined = (v: unknown) => {
  const c = clean(v)
  return c === '' || c === null ? undefined : c
}
const text = (label: string, max: number) => z.preprocess(clean, requiredText(label, max))
const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().max(max, `Must be at most ${max} characters`).optional())
const optionalPhone = z.preprocess(blankToUndefined, phoneSchema.optional())
const optionalEmail = z.preprocess(blankToUndefined, emailSchema.optional())
/** "www.studio.in" → "https://www.studio.in"; empty → undefined. */
const optionalWebsite = z.preprocess(
  (v) => {
    const c = blankToUndefined(v)
    return typeof c === 'string' && !/^https?:\/\//i.test(c) ? `https://${c}` : c
  },
  z
    .string()
    .max(200, 'Website is too long')
    .refine((v) => /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v), 'Enter a valid website, e.g. www.yourstudio.in')
    .optional(),
)

const row = z.object({ id: z.preprocess(blankToUndefined, z.uuid().optional()), label: text('Description', QUOTATION_LABEL_MAX) })
const itemRow = z.object({ id: z.preprocess(blankToUndefined, z.uuid().optional()), label: text('Item', QUOTATION_LABEL_MAX) })

export const quotationSchema = z
  .object({
    title: text('Quotation title', QUOTATION_TITLE_MAX),
    services: z.array(row).min(1, 'Add at least one description').max(QUOTATION_SERVICES_MAX, `At most ${QUOTATION_SERVICES_MAX} descriptions`),
    items: z.array(itemRow).max(QUOTATION_ITEMS_MAX, `At most ${QUOTATION_ITEMS_MAX} items`).default([]),
    /** ₹ (package total). */
    price: amountSchema,
    offerText: optionalText(QUOTATION_OFFER_TEXT_MAX),
    discountType: z.enum(QUOTATION_DISCOUNT_TYPES).default('NONE'),
    /** % (1–99) or ₹, by discountType. */
    discountValue: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number({ error: 'Enter a number' }).optional()),
    contactName: optionalText(80),
    contactRole: optionalText(60),
    contactPhone: optionalPhone,
    contactEmail: optionalEmail,
    contactWebsite: optionalWebsite,
    active: z.boolean().default(true),
  })
  .superRefine((q, ctx) => {
    const seen = new Set<string>()
    q.services.forEach((s, i) => {
      const k = s.label.toLowerCase()
      if (seen.has(k)) ctx.addIssue({ code: 'custom', path: ['services', i, 'label'], message: 'This description is already in the list' })
      seen.add(k)
    })
    if (q.discountType === 'NONE') return
    const v = q.discountValue
    if (v === undefined || !Number.isFinite(v) || v <= 0) {
      ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Enter the discount' })
      return
    }
    if (q.discountType === 'PERCENT' && (!Number.isInteger(v) || v > 99)) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Enter a whole percent from 1 to 99' })
    if (q.discountType === 'AMOUNT') {
      if (!hasMaxTwoDecimals(v)) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Use at most 2 decimal places' })
      else if (v >= q.price) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'The discount must be less than the price' })
    }
  })
export type QuotationInput = z.input<typeof quotationSchema>
export type QuotationOutput = z.output<typeof quotationSchema>

/** discountValue as stored: whole percent, or paise for AMOUNT; 0 when NONE. */
export function storedDiscountValue(q: Pick<QuotationOutput, 'discountType' | 'discountValue'>): number {
  if (q.discountType === 'NONE' || !q.discountValue) return 0
  return q.discountType === 'AMOUNT' ? Math.round(q.discountValue * 100) : q.discountValue
}

export const quotationActiveSchema = z.object({ active: z.boolean() })

/** The customer's form on the public link. */
export const quotationResponseSchema = z
  .object({
    name: text('Name', QUOTATION_NAME_MAX),
    phone: phoneSchema,
    event: text('Event', QUOTATION_EVENT_MAX),
    location: text('Event location', QUOTATION_LOCATION_MAX),
    eventDate: dateSchema,
    endDate: z.preprocess(blankToUndefined, dateSchema.optional()),
    serviceIds: z.array(z.uuid('Choose what you need'), { error: 'Choose at least one service' }).min(1, 'Choose at least one service').max(QUOTATION_SERVICES_MAX),
  })
  .refine((r) => !r.endDate || r.endDate >= r.eventDate, { path: ['endDate'], message: 'End date must be on or after the event date' })
export type QuotationResponseInput = z.input<typeof quotationResponseSchema>
export type QuotationResponseOutput = z.output<typeof quotationResponseSchema>

export const quotationStatusSchema = z.object({ status: z.enum(['NEW', 'CONTACTED']) })
export const quotationLinkSchema = z.object({ bookingId: z.uuid() })

export const quotationResponseListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((n) => (QUOTATION_PAGE_SIZES as readonly number[]).includes(n), 'Unknown page size')
    .default(10),
  q: z.preprocess(blankToUndefined, z.string().max(80).optional()),
  status: z.preprocess(blankToUndefined, z.enum(QUOTATION_RESPONSE_STATUSES).optional()),
  quotationId: z.preprocess(blankToUndefined, z.uuid().optional()),
  from: z.preprocess(blankToUndefined, dateSchema.optional()),
  to: z.preprocess(blankToUndefined, dateSchema.optional()),
})
export type QuotationResponseListQuery = z.output<typeof quotationResponseListQuerySchema>

export const quotationSearchQuerySchema = z.object({ q: z.preprocess((v) => (typeof v === 'string' ? v.trim() : ''), z.string().max(80)) })

// ---------------------------------------------------------------- DTOs

export interface QuotationRowDto {
  id: string
  label: string
}

export interface QuotationContactDto {
  name: string | null
  role: string | null
  phone: string | null
  email: string | null
  website: string | null
}

export interface QuotationDto {
  id: string
  title: string
  pricePaise: number
  offerText: string | null
  discountType: QuotationDiscountType
  /** Whole percent, or paise for AMOUNT. */
  discountValue: number
  finalPricePaise: number
  contact: QuotationContactDto
  token: string
  active: boolean
  services: QuotationRowDto[]
  items: QuotationRowDto[]
  responseCount: number
  createdAt: string
  updatedAt: string
}

/** Create quotation: what comes from Settings → Studio details. */
export interface QuotationDefaultsDto {
  studioName: string
  contact: QuotationContactDto
}

export interface QuotationResponseDto {
  id: string
  quotationId: string
  quotationTitle: string
  name: string
  phone: string
  event: string
  eventDate: string
  endDate: string | null
  location: string
  /** Labels of the ticked services, as they were when the customer submitted. */
  services: string[]
  /** The quotation's deliverables (current list). */
  items: string[]
  finalPricePaise: number
  status: QuotationResponseStatus
  bookingId: string | null
  createdAt: string
}

/** Add booking: a response that can fill the form. */
export interface QuotationSuggestionDto {
  id: string
  name: string
  phone: string
  event: string
  eventDate: string
  location: string
  finalPricePaise: number
}

/** GET /public/q/:token. available false: the quotation is off ("no longer available"); nothing else is sent. */
export type PublicQuotationDto =
  | { available: false; studioName: string }
  | {
      available: true
      studioName: string
      title: string
      offerText: string | null
      discountLabel: string | null
      pricePaise: number
      finalPricePaise: number
      services: QuotationRowDto[]
      items: string[]
      contact: QuotationContactDto
    }

export interface QuotationSubmitResultDto {
  ok: true
  message: string
}

/** What Add booking is filled with, from a response (₹ for the form). */
export function quotationPrefill(s: Pick<QuotationSuggestionDto, 'id' | 'name' | 'phone' | 'event' | 'eventDate' | 'finalPricePaise'>) {
  return {
    responseId: s.id,
    customerName: s.name,
    phone: s.phone.replace(/^\+91/, ''),
    eventName: s.event,
    eventDate: s.eventDate,
    orderPrice: s.finalPricePaise / 100,
  }
}
export type QuotationPrefill = ReturnType<typeof quotationPrefill>
