// Face Recognition "People" (the only way faces are matched): faces are found in the studio's browser and compared
// with the guests who registered through the QR, and nobody else. A face is described by 128 numbers;
// the smaller the distance between two, the more alike they are. A face that is clearly one guest's is
// "sure"; one that only might be is "doubtful" and waits for the studio. Every other face is dropped.

import { z } from 'zod'
import { faceLookSchema } from './faceLook'
import type { FaceGuestStatus } from './faceRecognition'

export const FACE_DESCRIPTOR_SIZE = 128
/** 128 little-endian 32-bit floats, base64. */
export const FACE_DESCRIPTOR_BASE64_LENGTH = 684
/** This close to a guest's photo, or closer: sure. */
export const FACE_SURE_DISTANCE = 0.48
/** Further than sure but this close: doubtful. Further still: not that guest. */
export const FACE_DOUBT_DISTANCE = 0.58
/** Another guest this nearly as close makes it doubtful. */
export const FACE_TIE_MARGIN = 0.05
/** A face found by comparing with a guest's other photos at this event counts this much less than one found by their registration photo. */
export const FACE_MORE_PENALTY = 0.04
/** At most this many of a guest's found faces are compared with (spread from the most to the least like their registration photo). */
export const FACE_MORE_MAX = 16
export const FACE_PEOPLE_MAX_FACES = 100
/** A sure photo whose face is further than this from the registration photo gets the second model's look too. */
export const FACE_CHECK_DISTANCE = 0.42

export function faceDistance(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return Math.sqrt(sum)
}

const nearest = (face: ArrayLike<number>, list: ArrayLike<number>[]) => Math.min(Infinity, ...list.map((d) => faceDistance(face, d)))

/**
 * Which of a guest's found faces to compare with: the ones the studio confirmed first, then the rest
 * spread evenly from the closest to the furthest from their registration photo, so a few different looks
 * of the guest are covered rather than the same one many times.
 */
export function pickMoreFaces<T extends { distance: number | null; confirmed: boolean }>(found: T[], max = FACE_MORE_MAX): T[] {
  const confirmed = found.filter((f) => f.confirmed).slice(0, Math.floor(max / 2))
  const rest = found.filter((f) => !f.confirmed).sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))
  const room = max - confirmed.length
  const spread = rest.length <= room ? rest : Array.from({ length: room }, (_, i) => rest[Math.round((i * (rest.length - 1)) / (room - 1))])
  return [...confirmed, ...spread]
}

export interface FaceFound {
  descriptor: ArrayLike<number>
  /** Tiny or blurry: never sure. */
  low?: boolean
}
export interface FaceSample {
  id: string
  /** One per registration photo; each is compared separately. */
  descriptors: ArrayLike<number>[]
  /** Faces of this guest already found in this event's photos (sure ones). Counted a little less than a registration photo. */
  more?: ArrayLike<number>[]
}
export interface FaceAllocation {
  /** Index into the photo's faces. */
  face: number
  guest: string
  doubtful: boolean
  /** How far the face is from the guest's registration photo(s), whatever it was matched with. */
  own: number
}

/**
 * Which guest each face of ONE photo is. The closest pairs are taken first, a face goes to one guest
 * only, and a guest is in a photo once. Faces that are nobody registered are not returned.
 */
export function allocateFaces(faces: FaceFound[], guests: FaceSample[]): FaceAllocation[] {
  const near = faces.map((f) =>
    guests.map((g) => Math.min(nearest(f.descriptor, g.descriptors), g.more?.length ? nearest(f.descriptor, g.more) + FACE_MORE_PENALTY : Infinity)),
  )
  const pairs: { face: number; guest: number; d: number }[] = []
  near.forEach((row, face) => row.forEach((d, guest) => d <= FACE_DOUBT_DISTANCE && pairs.push({ face, guest, d })))
  const faceDone = new Set<number>()
  const guestDone = new Set<number>()
  const out: FaceAllocation[] = []
  for (const p of pairs.sort((a, b) => a.d - b.d)) {
    if (faceDone.has(p.face) || guestDone.has(p.guest)) continue
    faceDone.add(p.face)
    guestDone.add(p.guest)
    const other = Math.min(Infinity, ...near[p.face].filter((_, g) => g !== p.guest))
    const doubtful = p.d > FACE_SURE_DISTANCE || Boolean(faces[p.face].low) || other - p.d < FACE_TIE_MARGIN
    out.push({ face: p.face, guest: guests[p.guest].id, doubtful, own: nearest(faces[p.face].descriptor, guests[p.guest].descriptors) })
  }
  return out
}

// ---------------------------------------------------------------- requests

const descriptor = z
  .string()
  .length(FACE_DESCRIPTOR_BASE64_LENGTH, 'Invalid face data')
  .regex(/^[A-Za-z0-9+/]+=$/, 'Invalid face data')
const share = z.number().min(-1).max(2)

/** One photo's faces: box = [x, y, width, height] as shares of the photo; aspect = width / height. */
export const facePeopleScanSchema = z.object({
  photoId: z.string().uuid(),
  aspect: z.number().min(0.05).max(20),
  faces: z.array(z.object({ box: z.tuple([share, share, share, share]), descriptor, low: z.boolean().optional(), look: faceLookSchema.optional() })).max(FACE_PEOPLE_MAX_FACES),
  /** "Look again": compare with all of each guest's found photos, and by what they wear when the face is not clear. */
  again: z.boolean().optional(),
})
export type FacePeopleScan = z.output<typeof facePeopleScanSchema>

/** A guest's registration photos as read in the browser; null = no single clear face. */
export const facePeopleSelfieSchema = z.object({ guestId: z.string().uuid(), descriptor: descriptor.nullable(), descriptor2: descriptor.nullable().optional() })
export type FacePeopleSelfie = z.output<typeof facePeopleSelfieSchema>

/** "Yes, this is them" for doubtful photos. */
export const faceConfirmSchema = z.object({ photoIds: z.array(z.string().uuid()).min(1).max(500) })
export type FaceConfirm = z.output<typeof faceConfirmSchema>

/** "Not this person" for several "please check" photos at once ("Delete all" on the please-check screen). */
export const faceRejectSchema = z.object({ photoIds: z.array(z.string().uuid()).min(1).max(500) })
export type FaceReject = z.output<typeof faceRejectSchema>

/** The second model's verdict: photos it agrees are the guest's, and sure ones it does not (they wait for the studio). */
export const faceSecondCheckSchema = z.object({ photoIds: z.array(z.string().uuid()).max(500), doubtIds: z.array(z.string().uuid()).max(500).optional() })
export type FaceSecondCheck = z.output<typeof faceSecondCheckSchema>

/** Folders of an upload that should be searched for guests too. */
export const facePeopleFoldersSchema = z.object({ folderIds: z.array(z.string().uuid()).min(1).max(200) })
export type FacePeopleFolders = z.output<typeof facePeopleFoldersSchema>

// ---------------------------------------------------------------- originals sent to guests
// "Send photos to all guests": the originals of the guests' matched photos (only those) are uploaded, and
// each guest's link downloads them as they are.

/** File types a guest gets as they are. RAW and TIFF don't open on a phone, so they are never uploaded. */
export const ORIGINAL_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' } as const
export type OriginalExt = keyof typeof ORIGINAL_TYPES
export const MAX_ORIGINAL_BYTES = 50 * 1024 * 1024

export function originalExt(name: string): OriginalExt | null {
  const ext = /\.(jpg|jpeg|png|webp|heic|heif)$/i.exec(name)?.[1].toLowerCase()
  return ext ? ((ext === 'jpeg' ? 'jpg' : ext) as OriginalExt) : null
}

export const faceOriginalSchema = z.object({
  photoId: z.string().uuid(),
  ext: z.enum(['jpg', 'png', 'webp', 'heic', 'heif']),
  size: z.number().int().min(1).max(MAX_ORIGINAL_BYTES, 'The file is larger than 50 MB'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Invalid file fingerprint'),
})
export type FaceOriginal = z.output<typeof faceOriginalSchema>

/** Already uploaded, or where to PUT the file. */
export interface FaceOriginalSignDto {
  uploaded: boolean
  put?: { url: string; headers: Record<string, string> }
}

// ---------------------------------------------------------------- API shapes

/**
 * What the server made of one photo's faces. `taken`: the faces that are now surely a guest's (the rest
 * can be looked at again once more of the guests' photos are known). `learned`: guest faces newly kept
 * to compare with. `added`: photos newly given to a guest, or moved from "please check" to sure.
 */
export interface FacePeopleScanResult {
  ok: true
  taken: number[]
  learned: number
  added: number
  /** Look again only: photos given to a guest as a "possible match" by what they wear. */
  byLook?: number
}

/** A face circle's picture. box = [x, y, width, height, photo width / height]. */
export interface FaceCoverDto {
  thumbUrl: string
  box: number[]
}

export type FaceMatchBasis = 'face' | 'look'

export interface FacePeopleGuestDto {
  guestId: string
  /** 1, 2, 3… in the order the guests registered. */
  number: number
  name: string
  phone: string
  status: FaceGuestStatus
  /** Sure photos: the ones that are sent. */
  photos: number
  /** Photos waiting for "Yes" or "Not this person". */
  doubtful: number
  cover: FaceCoverDto | null
  doubtfulCover: FaceCoverDto | null
  selfieUrl: string
  /** No clear face could be read from their photo. */
  selfieUnclear: boolean
}

/** A photo still to be searched: its stored copy, and what identifies its original. */
export interface FaceOriginalDto {
  photoId: string
  originalName: string | null
  folder: string | null
  size: number | null
  relativePath: string | null
  sha256: string | null
}

export interface FacePeopleDto {
  guests: FacePeopleGuestDto[]
  /** Photos of the chosen folders searched for every registered guest. */
  scanned: number
  pending: (FaceOriginalDto & { url: string })[]
  /** Guest photos still to be read in the browser. */
  /** `key`, `key2`: what each is stored under; they change when the guest takes a new photo (an older server leaves them out). */
  selfies: { guestId: string; url: string; url2: string | null; key?: string; key2?: string | null }[]
  /**
   * Only for the Accurate engine: faces of the guests the studio said "Yes, this is them" to (a few for each guest, spread
   * across their photos). The engine finds each again among the faces it read, and learns from it what the guest looks
   * like at this event. `box`: [x, y, width, height, photo width / height].
   */
  taught?: { guestId: string; photoId: string; box: number[] }[]
  /**
   * Only for the Accurate engine: faces the studio said "Not this person" to (a few for each guest, spread across their
   * removed photos). The engine finds each again and, for that guest, refuses faces that look like it more than like the
   * guest (see FACE_AURA_NOT). Same shape as `taught`.
   */
  rejected?: { guestId: string; photoId: string; box: number[] }[]
}

export interface FaceGuestPhotosDto {
  guest: FacePeopleGuestDto
  /** `url`: the stored copy, larger than the thumbnail, for looking at the photo closely. */
  /**
   * `basis`: how the photo was matched: by the guest's face, or ("possible match") only by what they wear.
   * `again`: found by Look again.
   */
  /** `box`: where the face is, as [x, y, width, height, aspect] shares of the photo. */
  /** `check`: sure, but not so closely that the second model need not look at it. */
  photos: { photoId: string; thumbUrl: string; url: string; doubtful: boolean; basis: FaceMatchBasis; again: boolean; box: number[]; check?: boolean }[]
}

/** Each guest's sure photos, to copy their originals into a folder per guest, or to send them. */
export interface FaceGuestOriginalsDto {
  event: string
  guests: {
    guestId: string
    number: number
    name: string
    phone: string
    status: FaceGuestStatus
    /** Photos still waiting for "Yes": they are not sent. */
    doubtful: number
    /** `uploaded`: the guest's link already downloads this photo's original. */
    photos: (FaceOriginalDto & { thumbUrl: string; uploaded: boolean })[]
  }[]
}

/** "1 · Ravi" */
export const faceGuestLabel = (g: { number: number; name: string }) => `${g.number} · ${g.name}`

/** The guest's folder of originals: "1 - Ravi - 9840012345", safe for any computer. */
export const faceGuestFolderName = (g: { number: number; name: string; phone: string }) =>
  `${g.number} - ${g.name.replace(/[\\/:*?"<>|.]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Guest'} - ${g.phone.replace(/^\+91/, '').replace(/\D/g, '')}`.slice(0, 120)
