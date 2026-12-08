// Face Recognition "Look again": when a guest's face can't be read in a photo (tiny, blurry or turned away),
// what they wear and their hair colour can still hint that it is them. The browser measures a small "look"
// for every face it finds (colours of the hair above the face and of the clothes below it); the server
// compares it with the looks of the guest's sure photos at this event. A match made this way is only a
// "possible match": it waits for the studio's "Yes" and is never sent before that.
//
// Only colours are measured. The face model gives no body shape, so build is not used.

import { z } from 'zod'

/** Colour bins: dark, light, grey, then (hue × light/dark) for each hue slice. */
export const LOOK_HAIR_HUES = 6
export const LOOK_TORSO_HUES = 12
const bins = (hues: number) => 3 + hues * 2
export const LOOK_HAIR_BINS = bins(LOOK_HAIR_HUES)
export const LOOK_TORSO_BINS = bins(LOOK_TORSO_HUES)
/** Two flags (hair read, clothes read), then the hair colours and the clothes colours. */
export const LOOK_BYTES = 2 + LOOK_HAIR_BINS + LOOK_TORSO_BINS
/** base64 of LOOK_BYTES bytes. */
export const LOOK_BASE64_LENGTH = Math.ceil(LOOK_BYTES / 3) * 4

/** A look this close (0 = the same colours, 1 = nothing alike) or closer to one of a guest's looks counts. */
export const LOOK_MATCH_MAX = 0.25
/** The best guest for a face must beat the next guest by this much, and the best face for a guest must beat the next face. */
export const LOOK_MARGIN = 0.1
/** A face further than this from every registration photo of the guest is somebody else, whatever they wear. */
export const LOOK_FACE_MAX = 0.85
/** At most this many of a guest's found faces are compared with when looking again (up from FACE_MORE_MAX). */
export const FACE_MORE_AGAIN_MAX = 48

export interface LookRect {
  x: number
  y: number
  width: number
  height: number
}
export interface LookRegions {
  hair: LookRect | null
  torso: LookRect | null
}

const MIN_VISIBLE = 0.6
const MIN_SIDE = 4

/** Where to read the clothes and the hair for a face box, in the picture's pixels; null where too little of it is in the picture. */
export function lookRegions(box: LookRect, imageWidth: number, imageHeight: number): LookRegions {
  const region = (x0: number, y0: number, x1: number, y1: number): LookRect | null => {
    const cx0 = Math.max(0, x0)
    const cy0 = Math.max(0, y0)
    const cx1 = Math.min(imageWidth, x1)
    const cy1 = Math.min(imageHeight, y1)
    const width = cx1 - cx0
    const height = cy1 - cy0
    if (width < MIN_SIDE || height < MIN_SIDE) return null
    return (width * height) / ((x1 - x0) * (y1 - y0)) >= MIN_VISIBLE ? { x: cx0, y: cy0, width, height } : null
  }
  const { x, y, width: w, height: h } = box
  return {
    hair: region(x + 0.1 * w, y - 0.3 * h, x + 0.9 * w, y + 0.12 * h),
    torso: region(x - 0.4 * w, y + 1.3 * h, x + 1.4 * w, y + 2.6 * h),
  }
}

/** The share of pixels in each colour bin (adds up to 1). `rgba`: 4 numbers per pixel, as a canvas gives them. */
export function colourHistogram(rgba: ArrayLike<number>, hues: number): number[] {
  const out = new Array<number>(bins(hues)).fill(0)
  let n = 0
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 16) continue
    const r = rgba[i] / 255
    const g = rgba[i + 1] / 255
    const b = rgba[i + 2] / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const chroma = max - min
    const sat = max === 0 ? 0 : chroma / max
    n++
    if (max < 0.22) out[0]++
    else if (sat < 0.18) out[max > 0.75 ? 1 : 2]++
    else {
      let hue = max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
      hue = ((hue * 60 + 360) % 360) / 360
      out[3 + Math.min(hues - 1, Math.floor(hue * hues)) * 2 + (max < 0.55 ? 0 : 1)]++
    }
  }
  return n ? out.map((c) => c / n) : out
}

const toBytes = (share: number[]) => share.map((s) => Math.round(s * 255))

/** The look as numbers 0–255; null when the clothes could not be read (no look without them). */
export function lookFromRegions(hair: ArrayLike<number> | null, torso: ArrayLike<number> | null): number[] | null {
  if (!torso) return null
  return [hair ? 1 : 0, 1, ...(hair ? toBytes(colourHistogram(hair, LOOK_HAIR_HUES)) : new Array<number>(LOOK_HAIR_BINS).fill(0)), ...toBytes(colourHistogram(torso, LOOK_TORSO_HUES))]
}

/** Half the summed difference of two colour spreads (0 = the same, 1 = nothing alike). */
const spread = (a: ArrayLike<number>, b: ArrayLike<number>, from: number, length: number) => {
  let sum = 0
  for (let i = from; i < from + length; i++) sum += Math.abs(a[i] - b[i])
  return Math.min(1, sum / 510)
}

/**
 * How different two looks are: the clothes count 70% and the hair 30% (clothes alone when the hair of one
 * could not be read). Null when either has no clothes to compare.
 */
export function lookDistance(a: ArrayLike<number>, b: ArrayLike<number>): number | null {
  if (a.length !== LOOK_BYTES || b.length !== LOOK_BYTES || !a[1] || !b[1]) return null
  const clothes = spread(a, b, 2 + LOOK_HAIR_BINS, LOOK_TORSO_BINS)
  return a[0] && b[0] ? 0.7 * clothes + 0.3 * spread(a, b, 2, LOOK_HAIR_BINS) : clothes
}

export interface LookFace {
  look?: ArrayLike<number> | null
  /** Not yet a guest's by its face: may be given to a guest by its look. */
  open: boolean
}
export interface LookGuest {
  id: string
  /** The looks of the guest's sure photos at this event. */
  looks: ArrayLike<number>[]
  /** May get a photo here: not already in it, and not told "not this person". */
  open: boolean
}
export interface LookAllocation {
  /** Index into the photo's faces. */
  face: number
  guest: string
  distance: number
}

/**
 * Which guest each face of ONE photo may be, by what they wear. Every face with a look and every guest with
 * looks take part in the comparison, so a look that many people share (a black suit) is never enough: the
 * guest must be clearly the best match for the face, and the face clearly the best match for the guest.
 * Faces and guests that are `open` can be paired; each at most once. Nothing is returned for a weak match.
 */
export function allocateByLook(faces: LookFace[], guests: LookGuest[]): LookAllocation[] {
  const dist = faces.map((f) =>
    guests.map((g) => (f.look ? Math.min(Infinity, ...g.looks.map((l) => lookDistance(f.look!, l) ?? Infinity)) : Infinity)),
  )
  const pairs: LookAllocation[] = []
  faces.forEach((f, face) => {
    if (!f.open) return
    guests.forEach((g, guest) => {
      const d = dist[face][guest]
      if (!g.open || d > LOOK_MATCH_MAX) return
      const otherGuest = Math.min(Infinity, ...dist[face].filter((_, i) => i !== guest))
      const otherFace = Math.min(Infinity, ...dist.filter((_, i) => i !== face).map((row) => row[guest]))
      if (otherGuest - d >= LOOK_MARGIN && otherFace - d >= LOOK_MARGIN) pairs.push({ face, guest: g.id, distance: d })
    })
  })
  const faceDone = new Set<number>()
  const guestDone = new Set<string>()
  const out: LookAllocation[] = []
  for (const p of pairs.sort((a, b) => a.distance - b.distance)) {
    if (faceDone.has(p.face) || guestDone.has(p.guest)) continue
    faceDone.add(p.face)
    guestDone.add(p.guest)
    out.push(p)
  }
  return out
}

/** A look as sent by the browser: LOOK_BYTES bytes, base64. */
export const faceLookSchema = z
  .string()
  .length(LOOK_BASE64_LENGTH, 'Invalid look data')
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Invalid look data')
