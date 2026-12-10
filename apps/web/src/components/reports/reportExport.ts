// The Reports page as an Excel file (.xlsx: a zip of XML parts) or a PDF (drawn on A4 pages). No libraries.
import type { ReportOverviewDto } from '@weddyzone/shared'
import { formatDate, formatMoney } from '../../utils/format'
import { pagesToPdf } from '../billing/invoicePdf'
import { margin, slotTitle } from './period'

/** Text, a count, or an amount in paise. */
export type Cell = string | number | { paise: number }
export interface ReportTable {
  name: string
  columns: string[]
  rows: Cell[][]
}

const rs = (paise: number): Cell => ({ paise })

/** Everything the page shows for the period, as tables. */
export function reportTables(d: ReportOverviewDto, period: string): ReportTable[] {
  const q = d.quotations
  return [
    {
      name: 'Summary',
      columns: ['Measure', period],
      rows: [
        ['Revenue collected', rs(d.revenue.collectedPaise)],
        ['Revenue outstanding (not yet due)', rs(d.revenue.outstandingPaise)],
        ['Overdue', rs(d.revenue.overduePaise)],
        ['Expenses (paid and pending)', rs(d.expenses.totalPaise)],
        ['Expenses paid', rs(d.expenses.paidPaise)],
        ['Expenses pending', rs(d.expenses.pendingPaise)],
        ['Profit', rs(d.profitPaise)],
        ['Margin', margin(d.revenue.collectedPaise, d.profitPaise)],
        ['Bookings', d.bookings],
        ['Quotations', q.total],
        ['Quotations that became a booking', q.booked],
        ['Quotation to booking', q.total ? `${Math.round((q.booked / q.total) * 100)}%` : '—'],
      ],
    },
    {
      name: 'Profit over time',
      columns: ['Period', 'Revenue', 'Expenses', 'Profit', 'Margin'],
      rows: d.trend.map((s) => [slotTitle(s, d.step), rs(s.revenuePaise), rs(s.expensePaise), rs(s.revenuePaise - s.expensePaise), margin(s.revenuePaise, s.revenuePaise - s.expensePaise)]),
    },
    {
      name: 'Expenses by category',
      columns: ['Category', 'Total', 'Paid', 'Pending'],
      rows: d.byCategory.map((c) => [c.name, rs(c.totalPaise), rs(c.paidPaise), rs(c.pendingPaise)]),
    },
    {
      name: 'Expenses by customer',
      columns: ['Customer', 'Total', 'Paid', 'Pending'],
      rows: d.byCustomer.map((c) => [c.name, rs(c.totalPaise), rs(c.paidPaise), rs(c.pendingPaise)]),
    },
    {
      name: 'Bookings and events',
      columns: ['Date', 'Customer', 'Event', 'Collected', 'Outstanding', 'Overdue', 'Expenses', 'Profit'],
      rows: d.jobs.map((j) => [formatDate(j.date), j.customer, j.name, rs(j.collectedPaise), rs(j.outstandingPaise), rs(j.overduePaise), rs(j.expensePaise), rs(j.profitPaise)]),
    },
  ]
}

// ---------------------------------------------------------------- Excel

const xml = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const NS = 'http://schemas.openxmlformats.org'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

/** Cell styles: 0 plain, 1 money (#,##0.00), 2 bold heading. */
const STYLES = `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

function sheet(table: ReportTable) {
  const cell = (c: Cell, ref: string, heading: boolean) => {
    if (typeof c === 'number') return `<c r="${ref}"><v>${c}</v></c>`
    if (typeof c === 'object') return `<c r="${ref}" s="1"><v>${c.paise / 100}</v></c>`
    // Text is stored as text, so a name starting with "=" is never run as a formula.
    return `<c r="${ref}" t="inlineStr"${heading ? ' s="2"' : ''}><is><t xml:space="preserve">${xml(c)}</t></is></c>`
  }
  const rows = [table.columns as Cell[], ...table.rows].map((row, r) => `<row r="${r + 1}">${row.map((c, i) => cell(c, `${String.fromCharCode(65 + i)}${r + 1}`, r === 0)).join('')}</row>`).join('')
  const cols = table.columns.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 ? 34 : 20}" customWidth="1"/>`).join('')
  return `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Uint8Array) => (bytes.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0

/** A zip with its files stored as they are (no compression): all an .xlsx needs. */
function zip(files: [string, string][]) {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  const record = (size: number, fields: [number, number, 2 | 4][]) => {
    const bytes = new Uint8Array(size)
    const view = new DataView(bytes.buffer)
    for (const [at, value, width] of fields) if (width === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    return bytes
  }
  for (const [path, text] of files) {
    const name = encoder.encode(path)
    const data = encoder.encode(text)
    const crc = crc32(data)
    // Version 2.0, names in UTF-8, stored, dated 1 January 1980.
    const local = record(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]])
    directory.push(record(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]]), name)
    parts.push(local, name, data)
    offset += local.length + name.length + data.length
  }
  const size = directory.reduce((t, d) => t + d.length, 0)
  const end = record(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]])
  const out = new Uint8Array(offset + size + end.length)
  let at = 0
  for (const p of [...parts, ...directory, end]) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** One sheet per table. */
export function buildXlsx(tables: ReportTable[]) {
  const each = (f: (i: number) => string) => tables.map((_, i) => f(i + 1)).join('')
  const rel = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${NS}/officeDocument/2006/relationships/${type}" Target="${target}"/>`
  const rels = (list: string) => `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${list}</Relationships>`
  return zip([
    [
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${each((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${TYPE}.worksheet+xml"/>`)}</Types>`,
    ],
    ['_rels/.rels', rels(rel(1, 'officeDocument', 'xl/workbook.xml'))],
    [
      'xl/workbook.xml',
      `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${tables.map((t, i) => `<sheet name="${xml(t.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    ],
    ['xl/_rels/workbook.xml.rels', rels(each((i) => rel(i, 'worksheet', `worksheets/sheet${i}.xml`)) + rel(tables.length + 1, 'styles', 'styles.xml'))],
    ['xl/styles.xml', STYLES],
    ...tables.map((t, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheet(t)]),
  ])
}

// ---------------------------------------------------------------- PDF

const PAGE_W = 1240
const PAGE_H = 1754
const M = 70
const FONT = "Manrope, 'Segoe UI', sans-serif"
const ROW = 32

async function picture(svg: SVGSVGElement) {
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`
  await image.decode()
  return image
}

/** The report on A4 pages: the figures, the charts as they are on screen, then the tables. */
export async function buildPdf(title: string, period: string, tables: ReportTable[], charts: { title: string; svg: SVGSVGElement }[]) {
  const drawings = await Promise.all(charts.map(async (c) => ({ title: c.title, image: await picture(c.svg) })))
  await document.fonts?.ready
  const canvases: HTMLCanvasElement[] = []
  let ctx!: CanvasRenderingContext2D
  let y = M
  const newPage = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: PAGE_W, height: PAGE_H })
    canvases.push(canvas)
    ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, PAGE_W, PAGE_H)
    y = M
  }
  const write = (text: string, x: number, at: number, size: number, { bold = false, colour = '#1f1a1c', right = false, width = 1000 } = {}) => {
    ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`
    ctx.fillStyle = colour
    ctx.textAlign = right ? 'right' : 'left'
    ctx.textBaseline = 'top'
    let t = text
    while (t.length > 1 && ctx.measureText(t).width > width) t = `${t.slice(0, -2)}…`
    ctx.fillText(t, x, at)
  }
  const heading = (text: string, needed: number) => {
    if (y + needed > PAGE_H - M) newPage()
    write(text, M, y, 24, { bold: true, colour: '#561229' })
    y += 42
  }
  const show = (c: Cell) => (typeof c === 'object' ? formatMoney(c.paise) : String(c))

  const table = (t: ReportTable) => {
    // The first columns are words and wider; numbers sit on the right of theirs.
    const wide = t.columns.length > 6 ? [1.1, 1.3, 1.3] : [2.2]
    const weights = t.columns.map((_, i) => wide[i] ?? 1)
    const unit = (PAGE_W - 2 * M) / weights.reduce((a, b) => a + b, 0)
    const size = t.columns.length > 6 ? 15 : 18
    const isNumber = t.columns.map((_, i) => i >= (t.columns.length > 6 ? 3 : 1))
    const line = (cells: Cell[], bold: boolean) => {
      let x = M
      cells.forEach((c, i) => {
        const w = unit * weights[i]
        write(show(c), isNumber[i] ? x + w - 8 : x, y, size, { bold, right: isNumber[i], width: w - 10 })
        x += w
      })
      ctx.fillStyle = '#e6ddd2'
      ctx.fillRect(M, y + ROW - 7, PAGE_W - 2 * M, 1)
      y += ROW
    }
    heading(t.name, 42 + ROW * 3)
    line(t.columns, true)
    for (const row of t.rows) {
      if (y + ROW > PAGE_H - M) {
        newPage()
        line(t.columns, true)
      }
      line(row, false)
    }
    if (!t.rows.length) {
      write('Nothing in this period.', M, y, 17, { colour: '#6f6367' })
      y += ROW
    }
    y += 28
  }

  newPage()
  write(title, M, y, 36, { bold: true, colour: '#561229' })
  y += 52
  write(period, M, y, 21, { colour: '#6f6367' })
  y += 52
  table(tables[0])
  for (const d of drawings) {
    const width = PAGE_W - 2 * M
    const height = (d.image.height / d.image.width) * width
    heading(d.title, 42 + height)
    ctx.drawImage(d.image, M, y, width, height)
    y += height + 28
  }
  tables.slice(1).forEach(table)

  const pages = await Promise.all(
    canvases.map(async (canvas) => {
      const blob = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('Could not draw the page'))), 'image/jpeg', 0.92))
      return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height }
    }),
  )
  return pagesToPdf(pages)
}

export const reportFileName = (period: string, extension: 'pdf' | 'xlsx') => `Report-${period.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}.${extension}`

export function download(data: Blob | Uint8Array, name: string) {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: `${TYPE}.sheet` })
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
