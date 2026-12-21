// Where each part of a filter goes on a real face. Pure geometry: from the face tracker's points (0..1 of the
// camera picture) to pixels of the booth's picture, which shows the middle of the camera picture, mirrored
// (as in a mirror) unless asked not to.

import type { Anchor } from './art'

export interface Point {
  x: number
  y: number
}
export interface Size {
  w: number
  h: number
}
export interface Rect extends Size {
  x: number
  y: number
}

/** The largest middle part of the camera picture with the booth picture's shape. */
export function coverCrop(video: Size, out: Size): Rect {
  const scale = Math.min(video.w / out.w, video.h / out.h)
  const w = out.w * scale
  const h = out.h * scale
  return { x: (video.w - w) / 2, y: (video.h - h) / 2, w, h }
}

export interface Face {
  /** Between the eyes. */
  eyes: Point
  /** The head's tilt (radians). */
  angle: number
  eyeDistance: number
  /** The head's width; its height stands in when the head is turned and looks narrow. */
  size: number
  nose: Point
  lip: Point
  mouth: Point
  chin: Point
}

const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** One face from the tracker's mesh points (MediaPipe's numbering), or null when points are missing. */
export function placeFace(points: Point[], video: Size, crop: Rect, out: Size, mirrored = true): Face | null {
  const at = (i: number): Point | null => {
    const p = points[i]
    if (!p) return null
    const x = ((p.x * video.w - crop.x) / crop.w) * out.w
    return { x: mirrored ? out.w - x : x, y: ((p.y * video.h - crop.y) / crop.h) * out.h }
  }
  // Eye corners, the sides, top and bottom of the face, nose tip, above the top lip, lower lip.
  const got = [33, 133, 362, 263, 234, 454, 10, 152, 1, 164, 14].map(at)
  if (got.some((p) => !p)) return null
  const [a1, a2, b1, b2, sideA, sideB, top, chin, nose, lip, mouth] = got as Point[]
  const [left, right] = [mid(a1, a2), mid(b1, b2)].sort((p, q) => p.x - q.x)
  return {
    eyes: mid(left, right),
    angle: Math.atan2(right.y - left.y, right.x - left.x),
    eyeDistance: far(left, right),
    size: Math.max(far(sideA, sideB), far(top, chin) * 0.75),
    nose,
    lip,
    mouth,
    chin,
  }
}

/** The drawing sheet's point each anchor stands for. */
const SHEET: Record<Anchor, Point> = { head: { x: 200, y: 236 }, eyes: { x: 200, y: 236 }, lip: { x: 200, y: 288 }, nose: { x: 200, y: 268 }, mouth: { x: 200, y: 320 }, chin: { x: 200, y: 360 } }

export interface Placement {
  to: Point
  from: Point
  angle: number
  scale: number
}

/** How to move, turn and size the drawing sheet so a part sits on this face. */
export function placement(anchor: Anchor, face: Face): Placement {
  const to = anchor === 'head' || anchor === 'eyes' ? face.eyes : face[anchor]
  return { to, from: SHEET[anchor], angle: face.angle, scale: anchor === 'eyes' ? face.eyeDistance / 74 : face.size / 200 }
}
