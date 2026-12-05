import { QUOTE_WIDTH, quoteHtml, type CqRenderData } from '@weddyzone/shared'
import { QUOTE_FACES, type QuoteFace } from './quoteFonts'

// Draws the quotation image in the browser. The shared HTML design is laid out in a hidden frame (to measure
// it, with its fonts embedded), then drawn through an SVG <foreignObject> onto a canvas at 2× and saved as a
// JPEG (quality 0.9). Nothing is fetched while drawing: the logo and fonts are inlined as data URIs.

const SCALE = 2
/** Below iOS Safari's largest canvas (16.7 MP): very long quotations are drawn a little smaller. */
const MAX_PIXELS = 16_000_000
const THANKS = 'Thank you for choosing us!'

const fontCache = new Map<string, Promise<string>>()

function fontDataUri(url: string): Promise<string> {
  let p = fontCache.get(url)
  if (!p) {
    p = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error('A font could not be loaded. Check the connection and try again.')
      const bytes = new Uint8Array(await r.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return `data:font/woff2;base64,${btoa(bin)}`
    })
    p.catch(() => fontCache.delete(url))
    fontCache.set(url, p)
  }
  return p
}

/** Whether `text` has a character in a CSS unicode-range ("U+0000-00FF,U+0131,…"). */
function usesRange(range: string, text: string) {
  const spans = range.split(',').map((r) => {
    const [a, b] = r.trim().replace(/^U\+/i, '').split('-')
    return [parseInt(a, 16), parseInt(b ?? a, 16)] as const
  })
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    if (spans.some(([lo, hi]) => c >= lo && c <= hi)) return true
  }
  return false
}

/** @font-face rules for only the font files this image needs (Tamil only with Tamil text). */
async function fontCss(d: CqRenderData) {
  const all = `${JSON.stringify({ ...d, logoDataUri: null })} Quotation Prepared for — S T U D I O — Items to be delivered Price includes GST`
  const textFor = (f: QuoteFace) => (f.family === 'Noto Serif' ? (d.tagline ?? '') : f.family === 'Dancing Script' ? THANKS : all)
  const faces = QUOTE_FACES.filter((f) => (f.tamil ? /[஀-௿]/.test(all) : usesRange(f.range, textFor(f))))
  return fontFaceCss(faces)
}

/** @font-face rules with the font files inlined (also used by the invoice image). */
export async function fontFaceCss(faces: readonly QuoteFace[]) {
  const rules = await Promise.all(
    faces.map(async (f) => `@font-face{font-family:'${f.family}';font-style:${f.style};font-weight:${f.weight};font-display:block;src:url(${await fontDataUri(f.url)}) format('woff2');unicode-range:${f.range}}`),
  )
  return rules.join('\n')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The quotation image (JPEG, 2160px wide) for the data the API gave. */
export async function renderQuoteJpeg(d: CqRenderData): Promise<Blob> {
  return htmlToImage(quoteHtml(d, await fontCss(d)), QUOTE_WIDTH, 'image/jpeg')
}

/** Draws an HTML page (its `.page` element, `width` CSS px wide) as one picture at up to 2×. */
export async function htmlToImage(html: string, width: number, type: 'image/jpeg' | 'image/png'): Promise<Blob> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.tabIndex = -1
  Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: `${width}px`, height: '1200px', border: '0', visibility: 'hidden' })
  const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }))
  frame.srcdoc = html
  document.body.appendChild(frame)
  const canvas = document.createElement('canvas')
  try {
    await loaded
    const doc = frame.contentDocument
    const page = doc?.querySelector<HTMLElement>('.page')
    if (!doc || !page) throw new Error('The image could not be made.')
    page.getBoundingClientRect() // lays it out, so the fonts it uses load
    await doc.fonts.ready
    await Promise.all([...doc.images].map((i) => i.decode().catch(() => undefined)))
    const height = Math.ceil(page.getBoundingClientRect().height)

    const scale = Math.min(SCALE, Math.sqrt(MAX_PIXELS / (width * height)))
    const w = Math.round(width * scale)
    const h = Math.round(height * scale)
    const xhtml = new XMLSerializer().serializeToString(doc.documentElement)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`
    const img = new Image()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await img.decode()

    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser could not make the image.')
    const paint = () => {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
    }
    // Drawn twice: some browsers (Safari) finish the SVG's fonts just after the first draw.
    paint()
    await sleep(120)
    paint()
    return await new Promise<Blob>((resolve, reject) => {
      try {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser could not make the image.'))), type, 0.9)
      } catch {
        reject(new Error('This browser could not make the image. Please try in Chrome.'))
      }
    })
  } finally {
    frame.remove()
    canvas.width = 0
    canvas.height = 0
  }
}
