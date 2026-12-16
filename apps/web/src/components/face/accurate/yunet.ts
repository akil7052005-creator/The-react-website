// YuNet's answer turned into faces: where each face is and its five points (eyes, nose tip, mouth corners). Plain
// maths on arrays, with no browser parts, so it is the same in the worker and in the tests. It was checked against
// OpenCV's own YuNet on real group photos (the same 179 faces at the same places).

/** How sure YuNet must be that it is a face. */
export const YUNET_SCORE = 0.6
/** Two boxes overlapping more than this (share of both together) are one face. */
export const YUNET_OVERLAP = 0.3
const STRIDES = [8, 16, 32] as const

export interface Found {
  /** The box, in pixels of the picture it was found on. */
  x: number
  y: number
  w: number
  h: number
  score: number
  /** Five points: the eye on the left of the picture first, then the other eye, the nose tip, the mouth corners (left first). */
  points: { x: number; y: number }[]
}

/** What YuNet gives back: for each of 3 strides, one row per place in the grid (`cls_8`, `obj_8`, `bbox_8`, `kps_8`, ...). */
export type Heads = Record<string, ArrayLike<number>>

/** YuNet reads pictures whose sides are multiples of 32. */
export const padded = (n: number) => Math.max(32, Math.ceil(n / 32) * 32)

/**
 * The picture as YuNet reads it: blue, green, red from 0 to 255, plane after plane, in a frame of `width` × `height`
 * (the picture sits at the top left; the rest is black).
 */
export function toInput(rgba: ArrayLike<number>, picture: { width: number; height: number }, frame: { width: number; height: number }) {
  const input = new Float32Array(3 * frame.width * frame.height)
  const plane = frame.width * frame.height
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      const from = (y * picture.width + x) * 4
      const to = y * frame.width + x
      input[to] = rgba[from + 2]
      input[plane + to] = rgba[from + 1]
      input[2 * plane + to] = rgba[from]
    }
  }
  return input
}

/** Every place of YuNet's grids that is a face with at least `threshold` sureness (the same face may appear many times). */
export function decode(heads: Heads, frameWidth: number, threshold = YUNET_SCORE): Found[] {
  const out: Found[] = []
  for (const stride of STRIDES) {
    const cls = heads[`cls_${stride}`]
    const obj = heads[`obj_${stride}`]
    const box = heads[`bbox_${stride}`]
    const kps = heads[`kps_${stride}`]
    if (!cls || !obj || !box || !kps) throw new Error('The face finder answered in an unknown shape')
    const columns = frameWidth / stride
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])))
      if (!(score >= threshold)) continue
      const row = Math.floor(i / columns)
      const col = i % columns
      const w = Math.exp(box[i * 4 + 2]) * stride
      const h = Math.exp(box[i * 4 + 3]) * stride
      out.push({
        x: (col + box[i * 4]) * stride - w / 2,
        y: (row + box[i * 4 + 1]) * stride - h / 2,
        w,
        h,
        score,
        points: Array.from({ length: 5 }, (_, k) => ({ x: (kps[i * 10 + k * 2] + col) * stride, y: (kps[i * 10 + k * 2 + 1] + row) * stride })),
      })
    }
  }
  return out
}

/** How much of the two boxes together is shared. */
export function overlap(a: Pick<Found, 'x' | 'y' | 'w' | 'h'>, b: Pick<Found, 'x' | 'y' | 'w' | 'h'>) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const shared = ix * iy
  return shared / (a.w * a.h + b.w * b.h - shared || 1)
}

/** The surest of every face: a box that overlaps a surer one too much is the same face found again. */
export function oneEach(faces: Found[], limit = YUNET_OVERLAP): Found[] {
  const kept: Found[] = []
  for (const f of [...faces].sort((a, b) => b.score - a.score)) if (!kept.some((k) => overlap(k, f) > limit)) kept.push(f)
  return kept
}

/** The same, for faces found on pictures of several sizes: a smaller box whose middle is inside a surer one is the same face too. */
export function oneEachAcross(faces: Found[], limit = YUNET_OVERLAP): Found[] {
  const kept: Found[] = []
  for (const f of [...faces].sort((a, b) => b.score - a.score)) {
    const cx = f.x + f.w / 2
    const cy = f.y + f.h / 2
    const twice = kept.some((k) => overlap(k, f) > limit || (cx >= k.x && cx <= k.x + k.w && cy >= k.y && cy <= k.y + k.h && f.w * f.h < k.w * k.h))
    if (!twice) kept.push(f)
  }
  return kept
}

/** A face put on another picture size (`by` = this picture's side over the other's). */
export function scaled(f: Found, by: number): Found {
  return { x: f.x * by, y: f.y * by, w: f.w * by, h: f.h * by, score: f.score, points: f.points.map((p) => ({ x: p.x * by, y: p.y * by })) }
}

/** A 3 × `side` × `side` picture as seen in a mirror: every row of every colour back to front. */
export function mirrored(input: Float32Array, side: number) {
  const out = new Float32Array(input.length)
  for (let start = 0; start < input.length; start += side) for (let x = 0; x < side; x++) out[start + x] = input[start + side - 1 - x]
  return out
}

/** The pictures YuNet looks at, by their longest side: the big one finds small faces, the smaller ones the large faces. */
export function detectionEdges(longest: number, top = 1920): number[] {
  const first = Math.min(longest, top)
  return [first, first / 2, first / 4].filter((e, i) => i === 0 || e >= 320).map(Math.round)
}
