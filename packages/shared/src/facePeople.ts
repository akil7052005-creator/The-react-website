// Face Recognition "People" (FACE_PEOPLE_ENABLED): faces are found in the studio's browser; the server
// groups the ones that look like the same person and names a group from a guest's selfie. A face is
// described by 128 numbers; the smaller the distance between two, the more alike they are.

import { z } from 'zod'
import { cleanFaceName, FACE_NAME_MAX, type FaceGuestStatus } from './faceRecognition'

export const FACE_DESCRIPTOR_SIZE = 128
/** 128 little-endian 32-bit floats, base64. */
export const FACE_DESCRIPTOR_BASE64_LENGTH = 684
/** A face joins a group at this distance or closer. */
export const FACE_PEOPLE_DISTANCE = 0.54
/** A guest's selfie names a group only when this close (stricter: it decides who receives the photos). */
export const FACE_PEOPLE_GUEST_DISTANCE = 0.5
export const FACE_PEOPLE_MAX_FACES = 100

export function faceDistance(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return Math.sqrt(sum)
}

export function meanDescriptor(list: ArrayLike<number>[]): number[] {
  const out = new Array<number>(list[0]?.length ?? 0).fill(0)
  for (const d of list) for (let i = 0; i < out.length; i++) out[i] += d[i] / list.length
  return out
}

/** The mean after one more face joins a group of `count`. */
export function addToMean(mean: ArrayLike<number>, count: number, d: ArrayLike<number>): number[] {
  return Array.from({ length: mean.length }, (_, i) => (mean[i] * count + d[i]) / (count + 1))
}

/**
 * For the faces of ONE photo: the group each joins (its index), or null for a new group. The closest
 * pairs are taken first, and two faces of one photo never join the same group (they are two people).
 */
export function assignFaces(groups: ArrayLike<number>[], faces: ArrayLike<number>[], limit = FACE_PEOPLE_DISTANCE): (number | null)[] {
  const pairs: { face: number; group: number; d: number }[] = []
  faces.forEach((f, face) =>
    groups.forEach((g, group) => {
      const d = faceDistance(f, g)
      if (d <= limit) pairs.push({ face, group, d })
    }),
  )
  const out: (number | null)[] = faces.map(() => null)
  const taken = new Set<number>()
  for (const p of pairs.sort((a, b) => a.d - b.d)) {
    if (out[p.face] !== null || taken.has(p.group)) continue
    out[p.face] = p.group
    taken.add(p.group)
  }
  return out
}

/** The guest whose selfie is closest to a group, if close enough. */
export function closestGuest<T extends { descriptor: ArrayLike<number> }>(group: ArrayLike<number>, guests: T[], limit = FACE_PEOPLE_GUEST_DISTANCE): T | null {
  let best: T | null = null
  let bestD = limit
  for (const g of guests) {
    const d = faceDistance(group, g.descriptor)
    if (d <= bestD) {
      best = g
      bestD = d
    }
  }
  return best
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
  faces: z.array(z.object({ box: z.tuple([share, share, share, share]), descriptor })).max(FACE_PEOPLE_MAX_FACES),
})
export type FacePeopleScan = z.output<typeof facePeopleScanSchema>

/** A guest's selfie as read in the browser; null = no single clear face. */
export const facePeopleSelfieSchema = z.object({ guestId: z.string().uuid(), descriptor: descriptor.nullable() })
export type FacePeopleSelfie = z.output<typeof facePeopleSelfieSchema>

export const facePersonUpdateSchema = z.object({
  name: z.preprocess((v) => (typeof v === 'string' ? cleanFaceName(v) : v), z.string().max(FACE_NAME_MAX, `At most ${FACE_NAME_MAX} characters`).optional()),
  guestId: z.string().uuid().nullable().optional(),
})
export type FacePersonUpdate = z.output<typeof facePersonUpdateSchema>

export const facePersonMergeSchema = z.object({ fromId: z.string().uuid() })

// ---------------------------------------------------------------- API shapes

export interface FacePersonDto {
  id: string
  number: number
  /** Typed by the studio ('' when not). */
  name: string
  guestId: string | null
  guestName: string | null
  guestStatus: FaceGuestStatus | null
  photos: number
  /** The largest face of the group, for the round picture. box = [x, y, width, height, aspect]. */
  cover: { thumbUrl: string; box: number[] }
}

export interface FacePeopleDto {
  people: FacePersonDto[]
  /** Photos of the chosen folders already read, and how many of them had no face. */
  scanned: number
  noFace: number
  pending: { photoId: string; url: string }[]
  /** Guest selfies still to be read in the browser. */
  selfies: { guestId: string; url: string }[]
}

export interface FacePersonDetailDto {
  person: FacePersonDto
  photos: { photoId: string; thumbUrl: string }[]
}

export const facePersonLabel = (p: { number: number; name: string; guestName: string | null }) => p.guestName || p.name || `Person ${p.number}`
