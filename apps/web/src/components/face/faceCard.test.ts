import { describe, expect, it } from 'vitest'
import { cardWords, fileSlug, jpegToPdf } from './faceCard'

const bytesOf = (b: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const r = new FileReader()
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer))
    r.readAsArrayBuffer(b)
  })

describe('face QR card', () => {
  it('wraps a JPEG in a one-page PDF with a correct cross-reference table', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
    const pdf = jpegToPdf(jpeg, { width: 100, height: 140 }, { width: 419.53, height: 595.28 })
    expect(pdf.type).toBe('application/pdf')
    const bytes = await bytesOf(pdf)
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 419.53 595.28]')
    expect(text).toContain('/Width 100 /Height 140')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    // Every xref offset points at its "n 0 obj".
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(xrefAt, xrefAt + 4)).toBe('xref')
    const offsets = [...text.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
    expect(offsets).toHaveLength(5)
    offsets.forEach((o, i) => expect(text.slice(o, o + 7)).toBe(`${i + 1} 0 obj`))
    // The image bytes are inside, unchanged.
    expect(text).toContain(new TextDecoder('latin1').decode(jpeg))
  })

  it('makes file names from the event', () => {
    expect(fileSlug('Face QR', 'Priya weds Arun!')).toBe('face-qr-priya-weds-arun')
    expect(fileSlug('', '')).toBe('face-qr')
  })
})

describe('the words around a QR', () => {
  it('says what each QR is for', () => {
    expect(cardWords({ eventName: 'Wedding' }).lead).toBe('Get your photos from Wedding')
    expect(cardWords({ eventName: 'Wedding', booth: true }).lead).toContain('Selfie booth')
    expect(cardWords({ eventName: 'Wedding', booth: true }).steps).toHaveLength(3)
  })
})
