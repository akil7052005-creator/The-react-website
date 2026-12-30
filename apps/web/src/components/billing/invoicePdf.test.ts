import type { InvoiceDetailDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
import { invoiceImageHtml, invoiceImageName } from './invoiceImage'
import { invoiceFileName, invoiceSheet, pagesToPdf } from './invoicePdf'
import { isPhoneOrTablet } from './InvoiceSendModal'

const inv = {
  id: 'i1',
  number: 'INV/26-27/0001',
  status: 'PENDING',
  issueDate: '2026-12-01',
  dueDate: '2026-12-16',
  supplyType: 'INTRA',
  placeOfSupply: '33',
  subtotalPaise: 8474576,
  cgstPaise: 762712,
  sgstPaise: 762712,
  igstPaise: 0,
  totalPaise: 10000000,
  amountPaidPaise: 2000000,
  balancePaise: 8000000,
  notes: 'UPI: studio@upi',
  client: { name: 'Divya Menon', phone: '+919840012345', email: null, city: 'Chennai', stateCode: '33' },
  event: { title: 'Wedding', code: 'EV-1' },
  occasion: { name: 'Wedding', date: '2027-01-04', endDate: '2027-01-05', location: 'Mahal Hall, Madurai' },
  studio: { name: 'Moon Studio', addressLine1: '1 Main Road', addressLine2: null, city: 'Chennai', stateCode: '33', pincode: '600001', phone: '+919840099999', email: 'hi@moon.test', logoUrl: null },
  items: [{ id: 'l1', description: 'Wedding photography', sac: '998383', qty: 1, ratePaise: 8474576, taxablePaise: 8474576, gstRate: 18, taxPaise: 1525424, totalPaise: 10000000 }],
  milestones: [],
  payments: [{ id: 'p1', paidOn: '2026-12-01', method: 'UPI', reference: 'abc', amountPaise: 2000000 }],
} as unknown as InvoiceDetailDto

describe('the invoice PDF says what the printed invoice says', () => {
  it('studio, bill to, supply details, words, payments, totals and balance due; no items table or tax lines', () => {
    const d = invoiceSheet(inv)
    expect(d.studioName).toBe('Moon Studio')
    expect(d.studioLines).toEqual(['1 Main Road', 'Chennai, Tamil Nadu, 600001', '+919840099999 · hi@moon.test'])
    expect(d.meta.map((m) => m[0])).toEqual(['Invoice no.', 'Invoice date', 'Due date', 'Status'])
    expect(d.billTo).toEqual(['Divya Menon', '+919840012345', 'Chennai, Tamil Nadu'])
    expect(d.supply).toEqual(['Place of supply: Tamil Nadu (33)', 'Tax type: Intra-state (CGST + SGST)', 'Event: Wedding (EV-1)', 'Event date: 4 Jan 2027 – 5 Jan 2027', 'Location: Mahal Hall, Madurai'])
    // A booking's invoice has no event record: the booking's own name, date and place.
    const booked = invoiceSheet({ ...inv, event: null, occasion: { name: 'Reception', date: '2027-01-04', endDate: null, location: null } })
    expect(booked.supply.slice(2)).toEqual(['Event: Reception', 'Event date: 4 Jan 2027'])
    expect(d).not.toHaveProperty('columns')
    expect(d).not.toHaveProperty('rows')
    expect(JSON.stringify(d)).not.toMatch(/998383|Taxable value/)
    expect(d.words).toMatch(/Rupees/)
    expect(d.payments[0]).toContain('UPI (abc)')
    expect(d.notes).toBe('UPI: studio@upi')
    expect(d.totals.map((t) => t[0])).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
    expect(d.totals[0][1]).toContain('1,00,000')
    expect(d.totals[1][1]).toContain('20,000')
    expect(d.totals.at(-1)![1]).toContain('80,000')
    expect(d.watermark).toBeNull()
    expect(d.footer).toEqual({ note: 'This is a computer-generated invoice.', for: 'For Moon Studio', sign: 'Authorised signatory' })
  })

  it('a fully paid invoice has no balance due row; paid and cancelled invoices are stamped', () => {
    const d = invoiceSheet({ ...inv, supplyType: 'INTER', status: 'PAID', event: null, occasion: null, amountPaidPaise: 10000000, balancePaise: 0 })
    expect(d.totals.map((t) => t[0])).toEqual(['Invoice total', 'Amount paid'])
    expect(d.supply).toHaveLength(2)
    expect(d.watermark).toBe('PAID')
    expect(invoiceSheet({ ...inv, status: 'CANCELLED' }).watermark).toBe('CANCELLED')
  })

  it('writes a PDF with one page per picture, and a safe file name', async () => {
    const pdf = pagesToPdf([
      { jpeg: new Uint8Array([1, 2, 3]), width: 10, height: 14 },
      { jpeg: new Uint8Array([4]), width: 10, height: 14 },
    ])
    expect(pdf.type).toBe('application/pdf')
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader() // this test DOM has no Blob.text()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(pdf)
    })
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Count 2')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(invoiceFileName(inv.number)).toBe('INV-26-27-0001.pdf')
  })

  it('the image page says what the invoice says, with text kept as text', () => {
    const html = invoiceImageHtml(invoiceSheet({ ...inv, client: { ...inv.client, name: 'Divya <b>' } }), '', null)
    for (const part of ['Moon Studio', '<h2>INVOICE</h2>', 'Divya &lt;b&gt;', 'Invoice total', 'Amount paid', 'Balance due', 'Rupees', 'Location: Mahal Hall, Madurai']) expect(html).toContain(part)
    expect(html).not.toMatch(/tax invoice/i)
    expect(html).not.toMatch(/<table|998383|Taxable value/)
    expect(invoiceImageName(inv.number)).toBe('INV-26-27-0001.png')
  })

  describe('tax on the invoice (Settings → Billing & tax)', () => {
    const on = { ...inv, supplierGstin: '33AAAAA0000A1Z9' } as InvoiceDetailDto
    const other = { ...on, supplyType: 'INTER', cgstPaise: 0, sgstPaise: 0, igstPaise: 1525424 } as InvoiceDetailDto

    it('tax off (no GSTIN on the invoice): the PDF and the image show no tax lines and no GSTIN, as before', () => {
      const d = invoiceSheet({ ...inv, supplierGstin: null })
      expect(d.totals.map((t) => t[0])).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
      expect(d.studioLines).toEqual(['1 Main Road', 'Chennai, Tamil Nadu, 600001', '+919840099999 · hi@moon.test'])
      const html = invoiceImageHtml(d, '', null)
      // No tax lines or GSTIN. (The 'Tax type' line under Supply details is as it always was.)
      expect(html).not.toMatch(/Taxable value|GSTIN|(CGST|SGST|IGST) \(/)
      expect(d.supply).toContain('Tax type: Intra-state (CGST + SGST)')
    })

    it('made with tax off: the PDF and the image have no Tax type line and no tax words at all', () => {
      const d = invoiceSheet({ ...inv, supplierGstin: null, createdAt: '2026-12-26T10:00:00.000Z' } as InvoiceDetailDto)
      expect(d.supply).toEqual(['Place of supply: Tamil Nadu (33)', 'Event: Wedding (EV-1)', 'Event date: 4 Jan 2027 – 5 Jan 2027', 'Location: Mahal Hall, Madurai'])
      expect(d.totals.map((t) => t[0])).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
      expect(invoiceImageHtml(d, '', null)).not.toMatch(/Tax type|Taxable value|GSTIN|CGST|SGST|IGST|SAC/)
    })

    it('made before the tax switch existed: the Tax type line stays, as it always was', () => {
      const d = invoiceSheet({ ...inv, supplierGstin: null, createdAt: '2026-12-01T10:00:00.000Z' } as InvoiceDetailDto)
      expect(d.supply).toContain('Tax type: Intra-state (CGST + SGST)')
    })

    it('made with tax on: Tax type stays, whatever the studio setting is now', () => {
      const d = invoiceSheet({ ...on, createdAt: '2026-12-26T10:00:00.000Z' } as InvoiceDetailDto)
      expect(d.supply).toContain('Tax type: Intra-state (CGST + SGST)')
    })

    it('same state: Taxable value, CGST and SGST above the total, and the studio GSTIN under its address; no IGST', () => {
      const d = invoiceSheet(on)
      expect(d.totals.map((t) => t[0])).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
      expect(d.totals[0][1]).toContain('84,745.76')
      expect(d.totals[1][1]).toContain('7,627.12')
      expect(d.totals[2][1]).toContain('7,627.12')
      expect(d.totals[3]).toEqual(['Invoice total', expect.stringContaining('1,00,000'), 'grand'])
      expect(d.studioLines.at(-1)).toBe('GSTIN: 33AAAAA0000A1Z9')
      const html = invoiceImageHtml(d, '', null)
      for (const part of ['Taxable value', 'CGST (9%)', 'SGST (9%)', 'GSTIN: 33AAAAA0000A1Z9']) expect(html).toContain(part)
      expect(html).not.toContain('IGST')
    })

    it('another state: Taxable value and one IGST line; no CGST or SGST', () => {
      const d = invoiceSheet(other)
      expect(d.totals.map((t) => t[0])).toEqual(['Taxable value', 'IGST (18%)', 'Invoice total', 'Amount paid', 'Balance due'])
      expect(d.totals[1][1]).toContain('15,254.24')
      const html = invoiceImageHtml(d, '', null)
      expect(html).toContain('IGST (18%)')
      expect(html).not.toMatch(/CGST|SGST/)
    })
  })

  it('tells a phone or tablet from a computer', () => {
    expect(isPhoneOrTablet('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', 5)).toBe(true)
    expect(isPhoneOrTablet('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true)
    expect(isPhoneOrTablet('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5)).toBe(true) // iPad
    expect(isPhoneOrTablet('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 0)).toBe(false)
    expect(isPhoneOrTablet('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', 0)).toBe(false)
  })
})
