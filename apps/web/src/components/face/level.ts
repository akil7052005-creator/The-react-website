// How a found face is prepared before and after its 128 numbers are read.
//
// face-api cuts an upright square placed by the eyes and mouth, however the head is tilted, so the numbers
// of a tilted face hardly match the same person's. Here the head is turned upright first (eyes level) and the
// same square is cut. The numbers are then stretched to one length, so that only their direction tells faces
// apart (cosine similarity) while the server keeps comparing them by plain distance, with the same limits.

export interface Point {
  x: number
  y: number
}

/** The length every face's numbers are stretched to: the typical one, so "sure" and "please check" mean what they did. */
export const FACE_LENGTH = 1.43

const centre = (list: Point[]) => ({ x: list.reduce((t, p) => t + p.x, 0) / list.length, y: list.reduce((t, p) => t + p.y, 0) / list.length })

/**
 * From the 68 landmarks: how far the head is tilted (`angle`, about `pivot`) and the square to cut once it
 * has been turned upright, sized and placed as face-api does it (eyes and mouth).
 */
export function levelFace(points: Point[]) {
  const left = centre(points.slice(36, 42))
  const right = centre(points.slice(42, 48))
  const angle = Math.atan2(right.y - left.y, right.x - left.x)
  const pivot = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }
  const cos = Math.cos(-angle)
  const sin = Math.sin(-angle)
  const upright = points.map((p) => ({ x: pivot.x + (p.x - pivot.x) * cos - (p.y - pivot.y) * sin, y: pivot.y + (p.x - pivot.x) * sin + (p.y - pivot.y) * cos }))
  const refs = [centre(upright.slice(36, 42)), centre(upright.slice(42, 48)), centre(upright.slice(48, 68))]
  const [l, r, mouth] = refs
  const side = Math.max(1, Math.floor((Math.hypot(mouth.x - l.x, mouth.y - l.y) + Math.hypot(mouth.x - r.x, mouth.y - r.y)) / 2 / 0.45))
  const mid = centre(refs)
  return { angle, pivot, side, x: Math.floor(Math.max(0, mid.x - 0.5 * side)), y: Math.floor(Math.max(0, mid.y - 0.43 * side)) }
}

export function toLength(numbers: Float32Array, length = FACE_LENGTH) {
  const now = Math.hypot(...numbers)
  return now ? numbers.map((n) => (n * length) / now) : numbers
}
