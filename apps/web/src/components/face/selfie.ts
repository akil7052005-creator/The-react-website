// Face Recognition: the guest's selfie, prepared on the phone before it is sent. Rotation applied,
// resized to 1600 px JPEG at 85% (re-encoding drops EXIF, GPS included); iPhone HEIC converted first.
// A quick brightness and sharpness check here gives the guest an instant "retake"; the server then
// checks for exactly one clear, large-enough face.

import { FACE_SELFIE_EDGE_PX, FACE_SELFIE_MAX_BYTES, SELFIE_PROBLEM_TEXT } from '@weddyzone/shared'

export class SelfieError extends Error {}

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

function check(bmp: ImageBitmap) {
  const w = 160
  const h = Math.max(1, Math.round((bmp.height / bmp.width) * w))
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.drawImage(bmp, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const gray = new Uint8ClampedArray(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  const q = brightnessAndSharpness(gray, w, h)
  if (q.brightness < DARK_BELOW) throw new SelfieError(SELFIE_PROBLEM_TEXT.DARK)
  if (q.sharpness < BLURRY_BELOW) throw new SelfieError(SELFIE_PROBLEM_TEXT.BLURRY)
}

/** The selfie to send, or SelfieError with what to fix. */
export async function prepareSelfie(file: Blob & { name?: string }): Promise<Blob> {
  if (file.size > FACE_SELFIE_MAX_BYTES) throw new SelfieError('This photo is larger than 10 MB. Please take a new selfie.')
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
    check(bmp)
    const scale = Math.min(1, FACE_SELFIE_EDGE_PX / Math.max(bmp.width, bmp.height))
    const width = Math.round(bmp.width * scale)
    const height = Math.round(bmp.height * scale)
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new SelfieError(SELFIE_PROBLEM_TEXT.NOT_IMAGE)
    ctx.drawImage(bmp, 0, 0, width, height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new SelfieError(SELFIE_PROBLEM_TEXT.NOT_IMAGE))), 'image/jpeg', 0.85))
  } finally {
    bmp.close()
  }
}
