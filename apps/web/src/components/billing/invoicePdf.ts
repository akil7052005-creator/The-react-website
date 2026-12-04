// The invoice as a PDF file, to attach on WhatsApp. "Print / Save as PDF" is the browser's own print
// window and can't give the app a file, so this draws the same tax invoice (the same fields, in the same
// order as pages/InvoicePrint.tsx) on A4 pages and wraps them in a PDF. No libraries. When InvoicePrint
// changes what it shows, change invoiceSheet() too.

import { amountInWords, INVOICE_STATUS_LABELS, PAYMENT_METHOD_LABELS, stateName, type InvoiceDetailDto } from '@weddyzone/shared'
import { fileUrl } from '../../lib/env'
import { formatDate, formatMoney } from '../../utils/format'
import { QUOTE_FACES } from '../customerQuotations/quoteFonts'

/** Everything the invoice says, as text. */
export function invoiceSheet(inv: InvoiceDetailDto) {
  const s = inv.studio
  const intra = inv.supplyType === 'INTRA'
  const text = (parts: (string | null | undefined | false)[], sep = ', ') => parts.filter(Boolean).join(sep)
  return {
    watermark: inv.status === 'CANCELLED' ? 'CANCELLED' : inv.status === 'PAID' ? 'PAID' : null,
    studioName: s.name,
    studioLines: [text([s.addressLine1, s.addressLine2]), text([s.city, stateName(s.stateCode), s.pincode]), `${s.phone ?? ''}${s.email ? ` · ${s.email}` : ''}`].filter(Boolean),
    meta: [
      ['Invoice no.', inv.number],
      ['Invoice date', formatDate(inv.issueDate)],
      ['Due date', formatDate(inv.dueDate)],
      ['Status', INVOICE_STATUS_LABELS[inv.status]],
    ] as [string, string][],
    billTo: [inv.client.name, inv.client.phone, inv.client.email, text([inv.client.city, stateName(inv.client.stateCode)])].filter((v): v is string => Boolean(v)),
    supply: [
      `Place of supply: ${stateName(inv.placeOfSupply)} (${inv.placeOfSupply})`,
      `Tax type: ${intra ? 'Intra-state (CGST + SGST)' : 'Inter-state (IGST)'}`,
      ...(inv.event ? [`Event: ${inv.event.title} (${inv.event.code})`] : []),
    ],
    columns: ['#', 'Description', 'SAC', 'Qty', 'Rate', 'Taxable value', 'GST', 'Tax', 'Amount'],
    rows: inv.items.map((it, i) => [String(i + 1), it.description, it.sac, String(it.qty), formatMoney(it.ratePaise), formatMoney(it.taxablePaise), `${it.gstRate}%`, formatMoney(it.taxPaise), formatMoney(it.totalPaise)]),
    words: amountInWords(inv.totalPaise),
    schedule: inv.milestones.map((m) => `${m.label} — ${formatMoney(m.amountPaise)} by ${formatDate(m.dueDate)}${m.paidAt ? ' (paid)' : ''}`),
    payments: inv.payments.map((p) => `${formatDate(p.paidOn)} · ${PAYMENT_METHOD_LABELS[p.method]}${p.reference ? ` (${p.reference})` : ''} — ${formatMoney(p.amountPaise)}`),
    notes: inv.notes ?? '',
    totals: [
      ['Taxable value', formatMoney(inv.subtotalPaise)],
      ...(intra
        ? [
            ['CGST', formatMoney(inv.cgstPaise)],
            ['SGST', formatMoney(inv.sgstPaise)],
          ]
        : [['IGST', formatMoney(inv.igstPaise)]]),
      ['Invoice total', formatMoney(inv.totalPaise), 'grand'],
      ['Amount paid', formatMoney(inv.amountPaidPaise)],
      ['Balance due', formatMoney(inv.balancePaise), 'grand'],
    ] as [string, string, 'grand'?][],
    footer: { note: 'This is a computer-generated invoice.', for: `For ${s.name}`, sign: 'Authorised signatory' },
  }
}

export const invoiceFileName = (number: string) => `${number.replace(/[^\w-]+/g, '-').replace(/-+/g, '-') || 'invoice'}.pdf`

// ---------------------------------------------------------------- PDF

/** One JPEG per A4 page. */
export function pagesToPdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Blob {
  const ascii = (t: string) => new TextEncoder().encode(t)
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? ascii(b) : b
    parts.push(bytes)
    length += bytes.length
  }
  const obj = (n: number, ...body: (Uint8Array | string)[]) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    body.forEach(push)
    push('\nendobj\n')
  }
  const W = 595.28
  const H = 841.89
  // Objects: 1 catalog, 2 page list, then three per page (page, image, content).
  const pageObj = (i: number) => 3 + i * 3
  push('%PDF-1.4\n%âãÏÓ\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  pages.forEach((p, i) => {
    const n = pageObj(i)
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`)
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream')
    obj(n + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  const size = 3 + pages.length * 3
  const xref = length
  push(`xref\n0 ${size}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`)
  push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}

// ---------------------------------------------------------------- drawing

const PAGE_W = 1240
const PAGE_H = 1754
const M = 72
const INK = '#1f1a1c'
const MUTED = '#6f6367'
const WINE = '#6b0f2b'
const LINE = '#e6ddd2'

/** The vendored Noto fonts (Latin, Latin Extended with ₹, Tamil), under names of their own. */
async function loadFonts(text: string) {
  const tamil = /[஀-௿]/.test(text)
  const wanted = QUOTE_FACES.filter((f) => f.family.startsWith('Noto Sans') && (!f.tamil || tamil))
  await Promise.all(
    wanted.map(async (f) => {
      const family = f.tamil ? 'InvTamil' : f.url.includes('latin-ext') ? 'InvExt' : 'InvLatin'
      try {
        const face = new FontFace(family, `url(${f.url})`, { weight: String(f.weight), style: f.style })
        document.fonts.add(await face.load())
      } catch {
        /* the system font is used instead */
      }
    }),
  )
}
const font = (size: number, weight = 400) => `${weight} ${size}px InvLatin, InvExt, InvTamil, sans-serif`

async function loadLogo(url: string | null | undefined) {
  if (!url) return null
  try {
    const res = await fetch(fileUrl(url)!, { credentials: 'include' })
    if (!res.ok) return null
    return await createImageBitmap(await res.blob())
  } catch {
    return null
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= width) {
        line = next
        continue
      }
      if (line) out.push(line)
      // A single word wider than the column is cut.
      while (ctx.measureText(word).width > width && word.length > 1) {
        let n = word.length - 1
        while (n > 1 && ctx.measureText(word.slice(0, n)).width > width) n--
        out.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = word
    }
    out.push(line)
  }
  return out
}

/** Column widths (the description takes what is left) and which are right-aligned. */
const COLS = [38, 0, 78, 52, 126, 138, 60, 108, 132]
const RIGHT = new Set([3, 4, 5, 6, 7, 8])

export async function renderInvoicePdf(inv: InvoiceDetailDto): Promise<Blob> {
  const d = invoiceSheet(inv)
  await loadFonts(JSON.stringify(d))
  const logo = await loadLogo(inv.studio.logoUrl)

  const canvases: HTMLCanvasElement[] = []
  let ctx!: CanvasRenderingContext2D
  let y = M
  const newPage = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: PAGE_W, height: PAGE_H })
    canvases.push(canvas)
    ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, PAGE_W, PAGE_H)
    ctx.textBaseline = 'top'
    if (d.watermark) {
      ctx.save()
      ctx.translate(PAGE_W / 2, PAGE_H * 0.42)
      ctx.rotate((-24 * Math.PI) / 180)
      ctx.font = font(150, 700)
      ctx.textAlign = 'center'
      ctx.fillStyle = d.watermark === 'PAID' ? 'rgba(47,125,91,0.10)' : 'rgba(179,38,30,0.09)'
      ctx.fillText(d.watermark, 0, 0)
      ctx.restore()
    }
    y = M
  }
  /** Starts a new page when `height` doesn't fit on this one. */
  const need = (height: number) => {
    if (y + height <= PAGE_H - M) return false
    newPage()
    return true
  }
  const write = (t: string, x: number, atY: number, size: number, weight = 400, colour = INK, align: CanvasTextAlign = 'left') => {
    ctx.font = font(size, weight)
    ctx.fillStyle = colour
    ctx.textAlign = align
    ctx.fillText(t, x, atY)
    ctx.textAlign = 'left'
  }
  const rule = (atY: number, colour = LINE, thick = 1.5) => {
    ctx.fillStyle = colour
    ctx.fillRect(M, atY, PAGE_W - 2 * M, thick)
  }
  const lines = (t: string, width: number, size: number, weight = 400) => {
    ctx.font = font(size, weight)
    return wrap(ctx, t, width)
  }
  newPage()
  const right = PAGE_W - M

  // Header: studio on the left, "Tax Invoice" on the right.
  let left = M
  if (logo) {
    const scale = Math.min(110 / logo.width, 110 / logo.height)
    ctx.drawImage(logo, M, M, logo.width * scale, logo.height * scale)
    left = M + 132
  }
  let ly = M
  for (const l of lines(d.studioName, 640 - left, 38, 600)) {
    write(l, left, ly, 38, 600)
    ly += 48
  }
  for (const group of d.studioLines) {
    for (const l of lines(group, 660 - left, 20)) {
      write(l, left, ly, 20, 400, MUTED)
      ly += 29
    }
  }
  write('TAX INVOICE', right, M, 36, 700, WINE, 'right')
  let ry = M + 56
  for (const [label, value] of d.meta) {
    write(label, right - 250, ry, 20, 400, MUTED, 'right')
    write(value, right, ry, 20, 600, INK, 'right')
    ry += 30
  }
  y = Math.max(ly, ry, logo ? M + 110 : 0) + 20
  rule(y, WINE, 3)
  y += 28

  // Bill to / Supply details.
  const half = (PAGE_W - 2 * M - 40) / 2
  const column = (title: string, items: string[], x: number, strongFirst: boolean) => {
    let cy = y
    write(title.toUpperCase(), x, cy, 17, 700, MUTED)
    cy += 30
    items.forEach((item, i) => {
      const weight = strongFirst && i === 0 ? 600 : 400
      for (const l of lines(item, half, 20, weight)) {
        write(l, x, cy, 20, weight)
        cy += 29
      }
    })
    return cy
  }
  y = Math.max(column('Bill to', d.billTo, M, true), column('Supply details', d.supply, M + half + 40, false)) + 24

  // Items.
  const widths = COLS.map((w) => w || PAGE_W - 2 * M - COLS.reduce((a, b) => a + b, 0))
  const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0))
  const cell = (t: string, i: number, atY: number, size: number, weight: number, colour: string) =>
    RIGHT.has(i) ? write(t, xs[i] + widths[i] - 6, atY, size, weight, colour, 'right') : write(t, xs[i] + 6, atY, size, weight, colour)
  const tableHead = () => {
    ctx.fillStyle = '#f6efe6'
    ctx.fillRect(M, y, PAGE_W - 2 * M, 40)
    d.columns.forEach((c, i) => cell(c, i, y + 12, 15, 700, MUTED))
    y += 40
  }
  tableHead()
  for (const row of d.rows) {
    const desc = lines(row[1], widths[1] - 12, 18)
    const height = Math.max(1, desc.length) * 26 + 20
    if (need(height)) tableHead()
    row.forEach((value, i) => {
      if (i === 1) desc.forEach((l, k) => write(l, xs[1] + 6, y + 12 + k * 26, 18))
      else {
        // A long amount is drawn smaller rather than running into the next column.
        ctx.font = font(18)
        const size = Math.min(18, Math.floor((18 * (widths[i] - 8)) / Math.max(1, ctx.measureText(value).width)))
        cell(value, i, y + 12, size, 400, INK)
      }
    })
    y += height
    rule(y - 1)
  }
  y += 28

  // Amount in words, schedule, payments and notes on the left; totals on the right.
  const totalsX = right - 420
  const wordsW = totalsX - M - 40
  need(d.totals.length * 38 + 40)
  const topPage = canvases.length - 1
  let ty = y
  for (const [label, value, grand] of d.totals) {
    const size = grand ? 24 : 20
    if (grand) {
      ctx.fillStyle = LINE
      ctx.fillRect(totalsX, ty - 6, right - totalsX, 1.5)
    }
    write(label, totalsX, ty + 4, size, grand ? 700 : 400, grand ? INK : MUTED)
    write(value, right, ty + 4, size, grand ? 700 : 600, INK, 'right')
    ty += grand ? 46 : 34
  }
  const section = (title: string, items: string[]) => {
    if (!items.length) return
    need(30 + 28)
    write(title.toUpperCase(), M, y, 17, 700, MUTED)
    y += 30
    for (const item of items) {
      for (const l of lines(item, wordsW, 19)) {
        need(28)
        write(l, M, y, 19)
        y += 28
      }
    }
    y += 16
  }
  section('Amount in words', [d.words])
  section('Payment schedule', d.schedule)
  section('Payments received', d.payments)
  section('Notes', d.notes ? [d.notes] : [])
  if (canvases.length - 1 === topPage) y = Math.max(y, ty)

  // Footer.
  need(150)
  y += 40
  write(d.footer.note, M, y + 62, 17, 400, MUTED)
  write(d.footer.for, right, y, 19, 600, INK, 'right')
  ctx.fillStyle = INK
  ctx.fillRect(right - 260, y + 78, 260, 1.5)
  write(d.footer.sign, right, y + 88, 17, 400, MUTED, 'right')

  const pages = await Promise.all(
    canvases.map(async (c) => {
      const blob = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The invoice PDF could not be made'))), 'image/jpeg', 0.92))
      return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height }
    }),
  )
  return pagesToPdf(pages)
}
