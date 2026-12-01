// The quotation's A4 PDF: its JPEG on one A4 page (scaled to fit, centred at the top), so the PDF
// always matches the image. A tiny PDF written by hand (one page, one DCTDecode image): no libraries.

const A4_W = 595.28
const A4_H = 841.89
const MARGIN = 24

/** UTF-16BE hex string, so any name (Tamil too) shows in the PDF's title. */
const pdfText = (s: string) => `<FEFF${Buffer.from(s, 'utf16le').swap16().toString('hex').toUpperCase()}>`

export function jpegToPdf(jpeg: Buffer, width: number, height: number, opts: { title?: string; gray?: boolean } = {}): Buffer {
  const scale = Math.min((A4_W - 2 * MARGIN) / width, (A4_H - 2 * MARGIN) / height)
  const w = width * scale
  const h = height * scale
  const x = (A4_W - w) / 2
  const y = A4_H - MARGIN - h
  const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`

  const parts: Buffer[] = []
  const offsets: number[] = []
  let pos = 0
  const push = (b: Buffer | string) => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b
    parts.push(buf)
    pos += buf.length
  }
  const obj = (n: number, ...body: (Buffer | string)[]) => {
    offsets[n] = pos
    push(`${n} 0 obj\n`)
    body.forEach(push)
    push('\nendobj\n')
  }

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  obj(
    4,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${opts.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    jpeg,
    '\nendstream',
  )
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  obj(6, `<< /Title ${pdfText(opts.title ?? 'Quotation')} /Producer (Wedmanage) >>`)
  const xref = pos
  push(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`)
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return Buffer.concat(parts)
}
