// The selfie booth: a page on a tablet at the venue (/b/<code>) where guests take a photo with a filter and
// download it by scanning a QR code (/bp/<token>). Part of Face Recognition (VIP). The tablet never signs in.
import { z } from 'zod'

export const BOOTH_TITLE_MAX = 40
/** The event folder booth photos are saved in. */
export const BOOTH_FOLDER = 'Selfie booth'
/** The most booth photos one event takes. */
export const BOOTH_MAX_PHOTOS = 3000
/** The JPEG the tablet sends: this size at most. */
export const BOOTH_PHOTO_MAX_BYTES = 2 * 1024 * 1024

export const boothSetupSchema = z.object({
  enabled: z.boolean(),
  /** The names on the photo frame; empty = the couple's name. */
  title: z.preprocess((v) => (typeof v === 'string' ? v.trim() : ''), z.string().max(BOOTH_TITLE_MAX, `At most ${BOOTH_TITLE_MAX} characters`)),
})
export type BoothSetup = z.output<typeof boothSetupSchema>

export interface BoothStudioDto {
  enabled: boolean
  title: string
  /** What the frame says when the title is empty. */
  defaultTitle: string
  /** The tablet's link; null until the booth has been turned on once. */
  url: string | null
  photos: number
  recent: { id: string; thumbUrl: string }[]
}

/** GET /public/booth/:code: what the tablet shows. */
export interface BoothPageDto {
  open: boolean
  title: string
  eventDate: string
  studioName: string
}

export interface BoothSavedDto {
  /** The guest's download page: /bp/<token>. */
  token: string
}

/** GET /public/booth-photo/:token: the guest's download page. */
export interface BoothPhotoDto {
  title: string
  eventDate: string
  studioName: string
  imageUrl: string
  downloadUrl: string
}
