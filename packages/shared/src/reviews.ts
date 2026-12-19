// Reviews (behind REVIEWS_ENABLED). A) Customers rate the studio from their photo-selection page.
// B) Studios rate Wedmanage from the dashboard; the ones they allow appear on the Wedmanage home page by themselves.

import { z } from 'zod'
import { dateSchema } from './validators'

export const REVIEW_TEXT_MAX = 1000
/** The studio popup: shown after this many days of use, or once a selection was sent. */
export const APP_REVIEW_AFTER_DAYS = 7
/** After an X, the studio popup waits at least this long. */
export const APP_REVIEW_SNOOZE_DAYS = 3
/** After this many X clicks the studio popup offers "Don't show again". */
export const APP_REVIEW_DISMISS_FOR_NEVER = 3
export const REVIEW_PAGE_SIZES = [10, 25, 50, 100] as const

/** Drops control characters (keeps new lines) and trims. Text is always shown as plain text. */
export function cleanReviewText(v: string) {
  return v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim()
}

const text = z.preprocess(
  (v) => (typeof v === 'string' ? cleanReviewText(v) : v === null ? undefined : v),
  z.string().max(REVIEW_TEXT_MAX, `At most ${REVIEW_TEXT_MAX} characters`).optional(),
)
const rating = z.number({ error: 'Choose a rating' }).int('Choose a rating').min(1, 'Choose a rating').max(5, 'Choose a rating')

export const customerReviewSchema = z.object({ rating, text })
export type CustomerReviewInput = z.input<typeof customerReviewSchema>

export const appReviewSchema = z.object({ rating, text, publicOk: z.boolean().default(false) })
export type AppReviewInput = z.input<typeof appReviewSchema>

/** A visitor's review of Wedmanage from the public home page: shorter text, a name that may be shown, and a hidden trap field for bots. */
export const VISITOR_REVIEW_TEXT_MAX = 500
export const visitorReviewSchema = z.object({
  name: z.preprocess(
    (v) => (typeof v === 'string' ? cleanReviewText(v).replace(/\s+/g, ' ') : v),
    z.string({ error: 'Enter your name' }).min(2, 'Enter your name').max(60, 'At most 60 characters'),
  ),
  rating,
  text: z.preprocess(
    (v) => (typeof v === 'string' ? cleanReviewText(v) : v === null ? undefined : v),
    z.string().max(VISITOR_REVIEW_TEXT_MAX, `At most ${VISITOR_REVIEW_TEXT_MAX} characters`).optional(),
  ),
  /** Real people never fill this (the form hides it); a bot that does is quietly ignored. */
  website: z.string().max(200).optional(),
})
export type VisitorReviewInput = z.input<typeof visitorReviewSchema>

export const reviewToggleSchema = z.object({ on: z.boolean() })

const optionalHttps = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim() : v),
  z.union([
    z.literal(''),
    z
      .string()
      .max(500)
      .refine((u) => {
        try {
          const url = new URL(u)
          return url.protocol === 'https:' && !!url.hostname.includes('.')
        } catch {
          return false
        }
      }, 'Enter a link starting with https://'),
  ]),
)
export const reviewSettingsSchema = z.object({ googleReviewUrl: optionalHttps })

export const reviewListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((n) => (REVIEW_PAGE_SIZES as readonly number[]).includes(n))
    .default(10),
  /** 1–5, or "low" for 3 stars and below. */
  rating: z.enum(['1', '2', '3', '4', '5', 'low']).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
})
export type ReviewListQuery = z.output<typeof reviewListQuerySchema>

/** Whether the studio's "rate Wedmanage" popup is due. Pure, so the rules are unit-tested. */
export function appReviewPromptDue(
  s: { reviewed: boolean; neverShow: boolean; dismissCount: number; lastDismissedAt: Date | null },
  eligible: boolean,
  now = new Date(),
): { show: boolean; allowNever: boolean } {
  const allowNever = s.dismissCount >= APP_REVIEW_DISMISS_FOR_NEVER
  if (!eligible || s.reviewed || s.neverShow) return { show: false, allowNever }
  if (s.lastDismissedAt && now.getTime() - s.lastDismissedAt.getTime() < APP_REVIEW_SNOOZE_DAYS * 86_400_000) return { show: false, allowNever }
  return { show: true, allowNever }
}

/** A studio may be asked after 7 days of use, or once it has sent a photo selection. */
export function appReviewEligible(studioCreatedAt: Date, hasSentSelection: boolean, now = new Date()) {
  return hasSentSelection || now.getTime() - studioCreatedAt.getTime() >= APP_REVIEW_AFTER_DAYS * 86_400_000
}

// ---------------------------------------------------------------- API shapes

export interface CustomerReviewPromptDto {
  show: boolean
  studioName: string
}
export interface CustomerReviewResultDto {
  /** Set after 4–5 stars when the studio added a Google review link. */
  googleReviewUrl: string | null
}

export interface CustomerReviewDto {
  id: string
  projectId: string
  customerName: string
  eventName: string
  rating: number
  text: string | null
  showOnWebsite: boolean
  createdAt: string
}

export interface ReviewSummaryDto {
  average: number | null
  total: number
  five: number
  four: number
  threeOrLess: number
}

export interface CustomerReviewListDto {
  data: CustomerReviewDto[]
  meta: { page: number; limit: number; total: number }
  summary: ReviewSummaryDto
}

export interface AppReviewPromptDto {
  show: boolean
  /** Offer "Don't show again" (after 3 X clicks). */
  allowNever: boolean
}

export interface AppReviewDto {
  id: string
  /** Null on a visitor's review. */
  studioId: string | null
  /** 'STUDIO': a studio's own review. 'VISITOR': someone on the public home page. */
  source: 'STUDIO' | 'VISITOR'
  /** The studio's name, or the name the visitor gave. */
  studioName: string
  studioLogoUrl: string | null
  rating: number
  text: string | null
  publicOk: boolean
  showOnHome: boolean
  createdAt: string
}

export interface AppReviewListDto {
  data: AppReviewDto[]
  summary: { average: number | null; total: number }
}

/** Admin → App Reviews: a couple's review of a studio that the studio shows on its own website. */
export interface AdminCoupleReviewDto {
  id: string
  customerName: string
  studioName: string
  rating: number
  text: string | null
  showOnHome: boolean
  createdAt: string
}

/** One card of the home page reviews section. */
export interface PublicHomeReviewDto {
  /** 'studio': a studio about Wedmanage. 'couple': a couple about the studio that photographed them. 'visitor': someone from the home page about Wedmanage. */
  audience: 'studio' | 'couple' | 'visitor'
  /** The studio that wrote it, or (for a couple) the studio it is about. */
  studioName: string
  studioLogoUrl: string | null
  /** The couple's name, or the visitor's; null on a studio's review. */
  customerName: string | null
  rating: number
  text: string | null
}

/** Home page "What studios, couples and visitors say" (only the reviews that are switched on). */
export interface PublicAppReviewsDto {
  /** Reviews are on (REVIEWS_ENABLED): the home page asks visitors for a review only then. */
  on: boolean
  /** Of the reviews of Wedmanage (studios and visitors) only: couples rate their studio, not Wedmanage. */
  average: number | null
  /** How many reviews of Wedmanage the average is of. */
  total: number
  reviews: PublicHomeReviewDto[]
}

/** My Website "Reviews" (chosen by the studio only). */
export interface PublicSiteReviewDto {
  customerName: string
  eventName: string
  rating: number
  text: string | null
  createdAt: string
}
