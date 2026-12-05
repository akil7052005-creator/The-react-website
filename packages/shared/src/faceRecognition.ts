// Face Recognition (VIP; FACE_RECOGNITION_ENABLED). Guests scan the event's QR (/f/<code>), register
// with a selfie; the studio scans chosen folders of the project; the AI finds each guest's photos;
// the studio reviews them and sends each guest a private gallery link (/p/<token>) on WhatsApp.

import { z } from 'zod'
import { dateSchema, phoneSchema } from './validators'

export const FACE_SIDES = ['BRIDE', 'GROOM', 'FRIEND', 'OTHER'] as const
export type FaceSide = (typeof FACE_SIDES)[number]
export const FACE_SIDE_LABELS: Record<FaceSide, string> = { BRIDE: 'Bride', GROOM: 'Groom', FRIEND: 'Friend', OTHER: 'Other' }

export const FACE_GUEST_STATUSES = ['WAITING', 'MATCHED', 'REVIEWED', 'SENT'] as const
export type FaceGuestStatus = (typeof FACE_GUEST_STATUSES)[number]
export const FACE_GUEST_STATUS_LABELS: Record<FaceGuestStatus, string> = { WAITING: 'Waiting', MATCHED: 'Matched', REVIEWED: 'Reviewed', SENT: 'Sent' }

export type FaceEventStatus = 'WAITING_GUESTS' | 'WAITING_PHOTOS' | 'SCANNING' | 'READY_TO_REVIEW' | 'ACTIVE' | 'CLOSED'
export const FACE_EVENT_STATUS_LABELS: Record<FaceEventStatus, string> = {
  WAITING_GUESTS: 'Waiting for guests',
  WAITING_PHOTOS: 'Waiting for photos',
  SCANNING: 'Scanning',
  READY_TO_REVIEW: 'Ready to review',
  ACTIVE: 'Active',
  CLOSED: 'Closed',
}

export const FACE_RETENTION_DAYS = [30, 60, 90] as const
export const FACE_DEFAULT_RETENTION = 90
export const FACE_THRESHOLD_MIN = 80
export const FACE_THRESHOLD_MAX = 99
export const FACE_DEFAULT_THRESHOLD = 90
/** Admin-editable caps (per studio). */
export const FACE_DEFAULT_MAX_PER_EVENT = 10_000
export const FACE_DEFAULT_MAX_PER_MONTH = 50_000
/** Amazon Rekognition list price, ap-south-1, first tier: USD per 1,000 images (IndexFaces / SearchFacesByImage). */
export const FACE_COST_USD_PER_1000 = 1
export const FACE_SELFIE_MAX_BYTES = 10 * 1024 * 1024
export const FACE_SELFIE_EDGE_PX = 1600
export const FACE_NAME_MAX = 60
export const FACE_WELCOME_MAX = 300
export const FACE_MESSAGE_MAX = 1000
export const FACE_CODE_RE = /^[A-Za-z0-9_-]{22,64}$/
export const FACE_MESSAGE_PLACEHOLDERS = ['name', 'event', 'gallery_link', 'studio'] as const
export const FACE_DEFAULT_MESSAGE = 'Hi {name}, your photos from {event} are ready! View and download: {gallery_link} – {studio}'
export const FACE_NOT_FOUND_MESSAGE = 'Hi {name}, we couldn’t find your photos from {event} yet. We’ll send them as soon as we do. – {studio}'

export function consentText(retentionDays: number) {
  return `I agree that my selfie and phone number are used only to find and send my photos from this event. They will be deleted after ${retentionDays} days.`
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time')
const blank = (v: unknown) => (v === '' || v === null ? undefined : v)

/** Tab 1 (QR & setup) and Tab 3's folder choice: the studio's settings for one event. */
export const faceSetupSchema = z
  .object({
    enabled: z.boolean(),
    openFromDate: z.preprocess(blank, dateSchema.optional()),
    openFromTime: z.preprocess(blank, time.optional()),
    openTillDate: z.preprocess(blank, dateSchema.optional()),
    openTillTime: z.preprocess(blank, time.optional()),
    welcomeMessage: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v ?? ''), z.string().max(FACE_WELCOME_MAX, `At most ${FACE_WELCOME_MAX} characters`)),
    scanFolderIds: z.array(z.string().uuid()).max(500),
    autoScan: z.boolean(),
    threshold: z.coerce.number().int().min(FACE_THRESHOLD_MIN, `${FACE_THRESHOLD_MIN} to ${FACE_THRESHOLD_MAX}`).max(FACE_THRESHOLD_MAX, `${FACE_THRESHOLD_MIN} to ${FACE_THRESHOLD_MAX}`),
    watermark: z.boolean(),
    retentionDays: z.coerce.number().refine((n) => (FACE_RETENTION_DAYS as readonly number[]).includes(n), 'Choose 30, 60 or 90 days'),
    messageTemplate: z
      .string()
      .trim()
      .min(1, 'Message is required')
      .max(FACE_MESSAGE_MAX, `At most ${FACE_MESSAGE_MAX} characters`)
      .refine((v) => v.includes('{gallery_link}'), 'The message must include {gallery_link}'),
  })
  .superRefine((v, ctx) => {
    for (const k of ['openFrom', 'openTill'] as const) {
      if (v[`${k}Date`] && !v[`${k}Time`]) ctx.addIssue({ code: 'custom', path: [`${k}Time`], message: 'Choose a time' })
      if (v[`${k}Time`] && !v[`${k}Date`]) ctx.addIssue({ code: 'custom', path: [`${k}Date`], message: 'Choose a date' })
    }
    if (v.openFromDate && v.openFromTime && v.openTillDate && v.openTillTime && `${v.openTillDate}T${v.openTillTime}` <= `${v.openFromDate}T${v.openFromTime}`) {
      ctx.addIssue({ code: 'custom', path: ['openTillTime'], message: '“Open till” must be after “Open from”' })
    }
  })
export type FaceSetupInput = z.input<typeof faceSetupSchema>
export type FaceSetup = z.output<typeof faceSetupSchema>

export const faceEnableSchema = z.object({ projectId: z.string().uuid() })

/** Trims, keeps letters (with their marks), digits, spaces, dots, apostrophes and hyphens. */
export function cleanFaceName(v: string) {
  return v
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The guest's form (the selfie comes as a file beside it). */
export const faceRegisterSchema = z.object({
  name: z.preprocess(
    (v) => (typeof v === 'string' ? cleanFaceName(v) : v),
    z.string({ error: 'Please enter your name' }).min(1, 'Please enter your name').max(FACE_NAME_MAX, `At most ${FACE_NAME_MAX} characters`),
  ),
  phone: phoneSchema,
  side: z.preprocess(blank, z.enum(FACE_SIDES).optional()),
  consent: z.preprocess((v) => v === true || v === 'true', z.literal(true, { error: 'Please agree to continue' })),
  deviceId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid device'),
})
export type FaceRegister = z.output<typeof faceRegisterSchema>

export const faceMatchesAddSchema = z.object({ photoIds: z.array(z.string().uuid()).min(1).max(500) })
export const faceSendSchema = z.object({ kind: z.enum(['photos', 'not_found']).default('photos') })
export const faceGuestListQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  side: z.enum(FACE_SIDES).optional(),
  status: z.enum(FACE_GUEST_STATUSES).optional(),
})
export const faceEventListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n))
    .default(10),
  search: z.string().trim().max(80).optional(),
})
export const faceAdminSchema = z.object({
  disabled: z.boolean(),
  maxPerEvent: z.coerce.number().int().min(1).max(1_000_000),
  maxPerMonth: z.coerce.number().int().min(1).max(10_000_000),
})

/** "{name}" placeholders filled in; unknown ones are left as typed. */
export function renderFaceMessage(template: string, values: Record<(typeof FACE_MESSAGE_PLACEHOLDERS)[number], string>) {
  return template.replace(/\{(name|event|gallery_link|studio)\}/g, (_, k: keyof typeof values) => values[k])
}

export type FaceWindowState = 'open' | 'not_started' | 'closed' | 'off'
export function faceWindowState(e: { enabled: boolean; openFrom: Date | string | null; openTill: Date | string | null }, now = new Date()): FaceWindowState {
  if (!e.enabled) return 'off'
  if (e.openFrom && now.getTime() < new Date(e.openFrom).getTime()) return 'not_started'
  if (e.openTill && now.getTime() >= new Date(e.openTill).getTime()) return 'closed'
  return 'open'
}

/** The status shown in the events table. */
export function faceEventStatus(s: { enabled: boolean; closed: boolean; guests: number; scanned: number; scanning: boolean; toReview: number; sent: number }): FaceEventStatus {
  if (s.closed) return 'CLOSED'
  if (s.scanning) return 'SCANNING'
  if (s.toReview > 0) return 'READY_TO_REVIEW'
  if (s.guests === 0) return 'WAITING_GUESTS'
  if (s.scanned === 0) return 'WAITING_PHOTOS'
  if (!s.enabled && s.sent > 0) return 'CLOSED'
  return 'ACTIVE'
}

/** The date face data is deleted: retention days after the event date (India). */
export function faceRetentionEnd(eventDate: Date | string, retentionDays: number) {
  const d = new Date(typeof eventDate === 'string' ? `${eventDate.slice(0, 10)}T00:00:00+05:30` : eventDate)
  return new Date(d.getTime() + (retentionDays + 1) * 86_400_000)
}

// ---------------------------------------------------------------- API shapes

export type FaceUnavailable = 'NOT_VIP' | 'DISABLED_BY_ADMIN'

export interface FaceSummaryDto {
  events: number
  guests: number
  scanned: number
  delivered: number
  available: boolean
  unavailableReason: FaceUnavailable | null
}

export interface FaceEventRowDto {
  projectId: string
  eventName: string
  customerName: string
  eventDate: string
  scanned: number
  guests: number
  matched: number
  delivered: number
  status: FaceEventStatus
}

export interface FaceEventDto {
  projectId: string
  eventName: string
  customerName: string
  eventDate: string
  studioName: string
  code: string
  url: string
  windowState: FaceWindowState
  setup: FaceSetup
  coverUrl: string | null
  folders: { id: string; name: string; photos: number }[]
  stats: { guests: number; scanned: number; faces: number; matched: number; delivered: number; toScan: number; estimateUsd: number }
  job: FaceScanJobDto | null
  retentionEndsOn: string
  available: boolean
}

export interface FaceScanJobDto {
  id: string
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED'
  total: number
  done: number
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface FaceGuestDto {
  id: string
  name: string
  phone: string
  side: FaceSide | null
  status: FaceGuestStatus
  photosFound: number
  selfieUrl: string
  registeredAt: string
  sentAt: string | null
  /** People mode: the selfie had no single clear face. */
  selfieUnclear?: boolean
}

export interface FaceMatchDto {
  id: string
  photoId: string
  similarity: number | null
  source: 'ai' | 'manual'
  thumbUrl: string
}

export interface FaceReviewDto {
  guest: FaceGuestDto
  matches: FaceMatchDto[]
}

export interface FaceSendResultDto {
  text: string
  phone: string
  link: string
}

/** GET /public/face/:code: the guest's registration page. */
export interface FacePageDto {
  state: FaceWindowState | 'inactive'
  eventName: string
  coupleName: string
  welcomeMessage: string
  coverUrl: string | null
  retentionDays: number
  consentText: string
  /** People page: check the photo on the phone before sending it. */
  photoCheck?: boolean
}

export interface FaceRegisterResultDto {
  /** Lets this phone delete its data later ("Delete my data"). */
  deleteToken: string
  updated: boolean
}

/** A selfie the server refused, and why (shown to the guest). */
export type SelfieProblem = 'NO_FACE' | 'MANY_FACES' | 'TOO_SMALL' | 'BLURRY' | 'DARK' | 'NOT_IMAGE'
export const SELFIE_PROBLEM_TEXT: Record<SelfieProblem, string> = {
  NO_FACE: 'We couldn’t see a face. Please take the selfie again, facing the camera.',
  MANY_FACES: 'More than one face is in the photo. Please take a selfie of just you.',
  TOO_SMALL: 'Your face is too small. Please hold the phone closer.',
  BLURRY: 'The selfie is blurry. Please hold still and try again.',
  DARK: 'The selfie is too dark. Please move to a brighter place.',
  NOT_IMAGE: 'That file isn’t a photo. Please take a selfie or choose a JPEG, PNG or HEIC photo.',
}

/** GET /public/face-gallery/:token */
export interface FaceGalleryDto {
  guestName: string
  eventName: string
  studioName: string
  expiresOn: string
  photos: { id: string; thumbUrl: string; viewUrl: string; downloadUrl: string }[]
  zipUrl: string | null
}

export interface FaceAdminRowDto {
  studioId: string
  disabled: boolean
  maxPerEvent: number
  maxPerMonth: number
  scannedThisMonth: number
  scannedTotal: number
}
