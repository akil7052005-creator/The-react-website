// Drawing the booth's picture on a canvas: the camera (mirrored, as in a mirror), the chosen filter on every
// face, and, for the photo that is kept, a white frame with the names and date.

import type { BoothFilter, Part, Shape } from './art'
import { placement, type Face, type Rect, type Size } from './place'

export function drawCamera(ctx: CanvasRenderingContext2D, video: CanvasImageSource, crop: Rect, out: Size) {
  ctx.save()
  ctx.translate(out.w, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, out.w, out.h)
  ctx.restore()
}

const paths = new Map<string, Path2D>()
const pathOf = (d: string) => {
  let p = paths.get(d)
  if (!p) paths.set(d, (p = new Path2D(d)))
  return p
}

const pictures = new Map<string, HTMLImageElement>()
/** A ready-made picture, fetched the first time it is asked for. */
function pictureOf(src: string) {
  let image = pictures.get(src)
  if (!image) {
    pictures.set(src, (image = new Image()))
    image.src = src
  }
  return image
}

/** Done when every picture these filters need has arrived, or failed to. */
export const loadPictures = (filters: BoothFilter[]) =>
  Promise.all(filters.flatMap((f) => f.parts.flatMap((p) => p.shapes.flatMap((s) => (s.picture ? [pictureOf(s.picture.src).decode().catch(() => undefined)] : [])))))

function comicWord(ctx: CanvasRenderingContext2D, word: NonNullable<Shape['word']>, fill: string, edge: string, width: number) {
  ctx.save()
  ctx.translate(word.x, word.y)
  ctx.rotate(word.tilt)
  ctx.font = `900 ${word.size}px Impact, "Arial Black", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = edge
  ctx.lineWidth = width
  ctx.strokeText(word.text, 0, 0)
  ctx.fillStyle = fill
  ctx.fillText(word.text, 0, 0)
  ctx.restore()
}

function shade(ctx: CanvasRenderingContext2D, [from, to, top, bottom]: [number, number, string, string]) {
  const g = ctx.createLinearGradient(0, from, 0, to)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  return g
}

function drawPart(ctx: CanvasRenderingContext2D, part: Part, face: Face) {
  const at = placement(part.anchor, face)
  ctx.save()
  ctx.translate(at.to.x, at.to.y)
  ctx.rotate(at.angle)
  ctx.scale(at.scale, at.scale)
  ctx.translate(-at.from.x, -at.from.y)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const s of part.shapes) {
    ctx.globalAlpha = s.alpha ?? 1
    // Solid pieces cast a soft shadow, so they sit on the guest rather than float. (Shadows ignore the transform.)
    ctx.shadowColor = s.alpha === undefined ? 'rgba(0, 0, 0, 0.32)' : 'transparent'
    ctx.shadowBlur = 9 * at.scale
    ctx.shadowOffsetY = 4 * at.scale
    if (s.word) {
      comicWord(ctx, s.word, s.fill!, s.stroke!, s.width ?? 1)
      continue
    }
    if (s.picture) {
      const { src, x, y, w, h, tilt } = s.picture
      const image = pictureOf(src)
      // Until it has arrived the face is left as it is; the camera paints again the next moment.
      if (!image.complete || !image.naturalWidth) continue
      ctx.save()
      ctx.translate(x + w / 2, y + h / 2)
      ctx.rotate(tilt)
      ctx.drawImage(image, -w / 2, -h / 2, w, h)
      ctx.restore()
      continue
    }
    if (s.fill || s.grad) {
      ctx.fillStyle = s.grad ? shade(ctx, s.grad) : s.fill!
      ctx.fill(pathOf(s.d), s.evenOdd ? 'evenodd' : 'nonzero')
      // An outline casts no shadow of its own onto the fill.
      ctx.shadowColor = 'transparent'
    }
    if (s.stroke) {
      ctx.strokeStyle = s.stroke
      ctx.lineWidth = s.width ?? 1
      ctx.stroke(pathOf(s.d))
    }
  }
  ctx.restore()
}

/** Costumes and garlands (at the chin) go on everyone first, so one guest's never covers the next one's face. */
export function drawFilter(ctx: CanvasRenderingContext2D, filter: BoothFilter, faces: Face[]) {
  for (const chin of [true, false]) {
    for (const face of faces) {
      for (const part of filter.parts) if ((part.anchor === 'chin') === chin) drawPart(ctx, part, face)
    }
  }
}

export const FRAME_FONT = 'italic 500 48px "Playfair Display", Georgia, serif'

/** A logo without its white or see-through margin, so it fills the watermark. */
export function trimLogo(logo: HTMLImageElement): HTMLCanvasElement {
  const whole = document.createElement('canvas')
  whole.width = logo.naturalWidth
  whole.height = logo.naturalHeight
  const ctx = whole.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(logo, 0, 0)
  const px = ctx.getImageData(0, 0, whole.width, whole.height).data
  let [left, top, right, bottom] = [whole.width, whole.height, -1, -1]
  for (let y = 0; y < whole.height; y++) {
    for (let x = 0; x < whole.width; x++) {
      const i = (y * whole.width + x) * 4
      if (px[i + 3] < 20 || (px[i] > 244 && px[i + 1] > 244 && px[i + 2] > 244)) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return whole
  const cut = document.createElement('canvas')
  cut.width = right - left + 1
  cut.height = bottom - top + 1
  cut.getContext('2d')!.drawImage(whole, left, top, cut.width, cut.height, 0, 0, cut.width, cut.height)
  return cut
}

export const MARK_FONT = '600 48px "Playfair Display", Georgia, serif'

/** The studio's logo and name in the picture's bottom right corner: a white pill, the logo on a small tile. */
export function watermark(ctx: CanvasRenderingContext2D, area: Rect, name: string, logo: HTMLCanvasElement | null) {
  const h = Math.round(area.w * 0.11)
  const inset = Math.round(h * 0.2)
  const tile = h - inset * 2
  const gap = Math.round(h * 0.17)
  ctx.save()
  ctx.font = MARK_FONT.replace('48px', `${Math.round(h * 0.36)}px`)
  const textW = Math.min(ctx.measureText(name).width, area.w * 0.45)
  const before = logo ? inset + tile + gap : gap * 2
  const w = before + textW + gap * 2
  const margin = Math.round(h * 0.25)
  const x = area.x + area.w - w - margin
  const y = area.y + area.h - h - margin
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
  ctx.shadowBlur = h * 0.2
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, h / 2)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  if (logo) {
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.1)'
    ctx.lineWidth = Math.max(1, h * 0.018)
    ctx.beginPath()
    ctx.roundRect(x + inset, y + inset, tile, tile, tile * 0.28)
    ctx.stroke()
    const fit = Math.min((tile * 0.78) / logo.width, (tile * 0.78) / logo.height)
    const [lw, lh] = [logo.width * fit, logo.height * fit]
    ctx.drawImage(logo, x + inset + (tile - lw) / 2, y + inset + (tile - lh) / 2, lw, lh)
  }
  ctx.fillStyle = '#1A1A1A'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, x + before, y + h / 2, textW)
  ctx.restore()
}

/** The kept photo: the picture in a white frame, with the names and date under it and the studio's mark on it. */
export function framed(picture: HTMLCanvasElement, caption: string, mark?: { name: string; logo: HTMLCanvasElement | null }): HTMLCanvasElement {
  const edge = Math.round(picture.width * 0.03)
  const band = Math.round(picture.width * 0.13)
  const c = document.createElement('canvas')
  c.width = picture.width + edge * 2
  c.height = picture.height + edge + band
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(picture, edge, edge)
  if (mark) watermark(ctx, { x: edge, y: edge, w: picture.width, h: picture.height }, mark.name, mark.logo)
  ctx.fillStyle = '#14102A'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = FRAME_FONT.replace('48px', `${Math.round(band * 0.4)}px`)
  ctx.fillText(caption, c.width / 2, picture.height + edge + band / 2, picture.width)
  return c
}
