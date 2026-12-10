// Face Recognition: the guest's selfie, prepared on the phone before it is sent. Rotation applied,
// resized to 1600 px JPEG at 85% (re-encoding drops EXIF, GPS included); iPhone HEIC converted first.
// A dim photo is brightened (venues are often dim), then a quick brightness and sharpness check gives
// the guest an instant "retake". The face itself is checked next (selfieCheck.ts).

import { FACE_SELFIE_EDGE_PX, FACE_SELFIE_MAX_BYTES, SELFIE_PROBLEM_TEXT } from '@weddyzone/shared'

export class SelfieError extends Error {
  /** `problem` is set when the photo can be used anyway, if the guest can't take a better one. */
  constructor(
    message: string,
    readonly problem?: 'dark' | 'blurry',
  ) {
    super(message)
  }
}

/** The largest file read (it is made much smaller before it is sent; new phones take large photos). */
const MAX_INPUT_BYTES = 4 * FACE_SELFIE_MAX_BYTES
/** A photo with a lower mean brightness (0–255) than this is brightened towards LIFT_TO. */
const LIFT_BELOW = 100
const LIFT_TO = 110

const isHeic = (f: Blob & { name?: string }) => /image\/hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name ?? '')

async function decode(blob: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    return null
  }
}

/** Mean brightness (0–255) and a sharpness score (variance of the Laplacian) of a small grey copy. */
export function brightnessAndSharpness(gray: Uint8ClampedArray | number[], width: number, height: number) {
  let sum = 0
  for (let i = 0; i < gray.length; i++) sum += gray[i]
  const mean = sum / gray.length
  let n = 0
  let s = 0
  let s2 = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]
      s += lap
      s2 += lap * lap
      n++
    }
  }
  const variance = n ? s2 / n - (s / n) ** 2 : 0
  return { brightness: mean, sharpness: variance }
}

/** Too dark below this mean brightness; too blurry below this Laplacian variance (lenient: the server decides). */
export const DARK_BELOW = 45
export const BLURRY_BELOW = 12

/** The new value of each of the 256 levels for a dim photo (a gentle gamma curve), or null when it is bright enough. */
export function liftTable(mean: number) {
  if (mean >= LIFT_BELOW) return null
  const gamma = Math.max(0.4, Math.log(LIFT_TO / 255) / Math.log(Math.max(1, mean) / 255))
  return Uint8ClampedArray.from({ length: 256 }, (_, v) => 255 * (v / 255) ** gamma)
}

function brighten(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = image.data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  const table = liftTable(sum / (d.length / 4))
  if (!table) return
  for (let i = 0; i < d.length; i += 4) {
    d[i] = table[d[i]]
    d[i + 1] = table[d[i + 1]]
    d[i + 2] = table[d[i + 2]]
  }
  ctx.putImageData(image, 0, 0)
}

function check(picture: HTMLCanvasElement) {
  const w = 160
  const h = Math.max(1, Math.round((picture.height / picture.width) * w))
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.drawImage(picture, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const gray = new Uint8ClampedArray(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  const q = brightnessAndSharpness(gray, w, h)
  if (q.brightness < DARK_BELOW) throw new SelfieError(SELFIE_PROBLEM_TEXT.DARK, 'dark')
  if (q.sharpness < BLURRY_BELOW) throw new SelfieError(SELFIE_PROBLEM_TEXT.BLURRY, 'blurry')
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new SelfieError(SELFIE_PROBLEM_TEXT.NOT_IMAGE))), 'image/jpeg', quality))

/**
 * The selfie to send, or SelfieError with what to fix. `anyway`: the guest couldn't take a better one, so
 * the brightness and sharpness check is left out.
 */
export async function prepareSelfie(file: Blob & { name?: string }, { anyway = false } = {}): Promise<Blob> {
  if (file.size > MAX_INPUT_BYTES) throw new SelfieError('This photo is too large. Please take a new selfie.')
  let bmp = await decode(file)
  if (!bmp && isHeic(file)) {
    try {
      const { default: heic2any } = await import('heic2any')
      const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 })
      bmp = await decode(Array.isArray(out) ? out[0] : out)
    } catch {
      bmp = null
    }
  }
  if (!bmp) throw new SelfieError(SELFIE_PROBLEM_TEXT.NOT_IMAGE)
  try {
    const scale = Math.min(1, FACE_SELFIE_EDGE_PX / Math.max(bmp.width, bmp.height))
    const width = Math.round(bmp.width * scale)
    const height = Math.round(bmp.height * scale)
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new SelfieError(SELFIE_PROBLEM_TEXT.NOT_IMAGE)
    ctx.drawImage(bmp, 0, 0, width, height)
    brighten(canvas)
    if (!anyway) check(canvas)
    return await toJpeg(canvas, 0.85)
  } finally {
    bmp.close()
  }
}

/** The part of a picture around one face (box as shares of the picture), so people nearby are left out. */
export async function cropToFace(photo: Blob, box: { x: number; y: number; width: number; height: number }): Promise<Blob> {
  const bmp = await createImageBitmap(photo)
  try {
    const side = Math.max(box.width * bmp.width, box.height * bmp.height) * 1.7
    const x = Math.max(0, (box.x + box.width / 2) * bmp.width - side / 2)
    const y = Math.max(0, (box.y + box.height / 2) * bmp.height - side / 2)
    const width = Math.round(Math.min(side, bmp.width - x))
    const height = Math.round(Math.min(side, bmp.height - y))
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    canvas.getContext('2d')?.drawImage(bmp, x, y, width, height, 0, 0, width, height)
    return await toJpeg(canvas, 0.9)
  } finally {
    bmp.close()
  }
}
