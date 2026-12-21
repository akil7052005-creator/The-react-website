// Face Recognition: the QR files a studio prints or shares. A 2000 px PNG of the QR, a table card and
// an A4 standee (cover photo, couple, the QR, three steps), drawn on a canvas and wrapped in a one-page
// PDF with no library. Only the event is shown: no studio contact details.

import QRCode from 'qrcode'

const INK = '#2a1e22'
const ACCENT = '#a3123a'

export function qrDataUrl(url: string, width: number) {
  return QRCode.toDataURL(url, { width, margin: 2, errorCorrectionLevel: 'M', color: { dark: INK, light: '#ffffff' } })
}

export function saveFile(href: string, fileName: string) {
  const a = Object.assign(document.createElement('a'), { href, download: fileName })
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** "Golden Hour · Priya weds Arun" → "golden-hour-priya-weds-arun" */
export function fileSlug(...parts: string[]) {
  return (
    parts
      .join(' ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'face-qr'
  )
}

const ascii = (s: string) => new TextEncoder().encode(s)

/** A one-page PDF showing a JPEG across the whole page. Page size in points (1/72 inch). */
export function jpegToPdf(jpeg: Uint8Array, px: { width: number; height: number }, page: { width: number; height: number }): Blob {
  const W = page.width.toFixed(2)
  const H = page.height.toFixed(2)
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (b: Uint8Array) => {
    parts.push(b)
    length += b.length
  }
  const obj = (n: number, body: (Uint8Array | string)[]) => {
    offsets[n] = length
    push(ascii(`${n} 0 obj\n`))
    for (const b of body) push(typeof b === 'string' ? ascii(b) : b)
    push(ascii('\nendobj\n'))
  }
  push(ascii('%PDF-1.4\n%âãÏÓ\n'))
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'])
  obj(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`])
  obj(4, [`<< /Type /XObject /Subtype /Image /Width ${px.width} /Height ${px.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream'])
  obj(5, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`])
  const xref = length
  push(ascii(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`))
  push(ascii(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`))
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

/** Text that fits `maxWidth`, shrinking the font down to `min` and then cutting with "…". */
function fitText(ctx: CanvasRenderingContext2D, text: string, size: number, min: number, weight: string, maxWidth: number) {
  let s = size
  ctx.font = `${weight} ${s}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`
  while (ctx.measureText(text).width > maxWidth && s > min) {
    s -= 2
    ctx.font = `${weight} ${s}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`
  }
  let t = text
  while (ctx.measureText(t).width > maxWidth && t.length > 1) t = t.slice(0, -2) + '…'
  return t
}

export interface CardContent {
  url: string
  coupleName: string
  eventName: string
  studioName: string
  coverUrl: string | null
  /** The selfie booth's QR; without it, Face Recognition's. */
  booth?: boolean
}

/** What the card and the venue screen say around the QR. */
export function cardWords(c: Pick<CardContent, 'booth' | 'eventName'>) {
  return c.booth
    ? { lead: 'Selfie booth: take a photo with a filter', steps: ['① Scan', '② Pick a filter', '③ Take your selfie and save it'], alt: 'QR code of the selfie booth' }
    : { lead: `Get your photos from ${c.eventName}`, steps: ['① Scan', '② Fill the form', '③ Get your photos on WhatsApp'], alt: 'QR code to register for your photos' }
}

/** The phone's share sheet with the QR picture; WhatsApp with the words where there is none. */
export async function shareQr(qr: string | null, fileName: string, title: string, text: string) {
  try {
    if (navigator.share) {
      const files = qr ? [new File([await (await fetch(qr)).blob()], `${fileName}.png`, { type: 'image/png' })] : []
      await navigator.share({ title, text, ...(files.length && navigator.canShare?.({ files }) ? { files } : {}) })
      return
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
}

/** Draws the card on a canvas of the given pixel size. */
async function drawCard(c: CardContent, width: number, height: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.fillStyle = '#fffaf3'
  ctx.fillRect(0, 0, width, height)
  const u = width / 100 // 1% of the width
  ctx.strokeStyle = ACCENT
  ctx.lineWidth = u * 0.5
  ctx.strokeRect(u * 3, u * 3, width - u * 6, height - u * 6)
  ctx.textAlign = 'center'
  let y = u * 8
  if (c.coverUrl) {
    try {
      const img = await loadImage(c.coverUrl)
      const w = width - u * 16
      const h = Math.min(height * 0.3, (w * img.height) / img.width)
      const scale = Math.max(w / img.width, h / img.height)
      const sw = w / scale
      const sh = h / scale
      ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, u * 8, y, w, h)
      y += h + u * 6
    } catch {
      /* no cover: text only */
    }
  }
  ctx.fillStyle = ACCENT
  y += u * 5
  ctx.fillText(fitText(ctx, c.coupleName, u * 7, u * 4, '700', width - u * 16), width / 2, y)
  ctx.fillStyle = INK
  y += u * 6
  const words = cardWords(c)
  ctx.fillText(fitText(ctx, words.lead, u * 4.2, u * 2.6, '500', width - u * 16), width / 2, y)
  const qrSize = Math.min(width - u * 30, height - y - u * 34)
  const qr = await loadImage(await qrDataUrl(c.url, Math.round(qrSize)))
  y += u * 3
  ctx.drawImage(qr, (width - qrSize) / 2, y, qrSize, qrSize)
  y += qrSize + u * 6
  for (const s of words.steps) {
    ctx.fillStyle = INK
    ctx.fillText(fitText(ctx, s, u * 3.6, u * 2.4, '600', width - u * 16), width / 2, y)
    y += u * 5
  }
  ctx.fillStyle = '#6b5a60'
  ctx.fillText(fitText(ctx, c.studioName, u * 2.8, u * 2, '500', width - u * 16), width / 2, height - u * 6)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the card'))), 'image/jpeg', 0.92))
}

async function blobBytes(b: Blob) {
  return new Uint8Array(await b.arrayBuffer())
}

/** Table card: 4 × 6 inches (portrait), as a PDF. */
export async function tableCardPdf(c: CardContent) {
  const px = { width: 1200, height: 1800 }
  return jpegToPdf(await blobBytes(await drawCard(c, px.width, px.height)), px, { width: 288, height: 432 })
}

/** A4 standee, as a PDF. */
export async function standeePdf(c: CardContent) {
  const px = { width: 2480, height: 3508 }
  return jpegToPdf(await blobBytes(await drawCard(c, px.width, px.height)), px, { width: 595.28, height: 841.89 })
}
