import type { InvoiceDetailDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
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
  studio: { name: 'Moon Studio', addressLine1: '1 Main Road', addressLine2: null, city: 'Chennai', stateCode: '33', pincode: '600001', phone: '+919840099999', email: 'hi@moon.test', logoUrl: null },
  items: [{ id: 'l1', description: 'Wedding photography', sac: '998383', qty: 1, ratePaise: 8474576, taxablePaise: 8474576, gstRate: 18, taxPaise: 1525424, totalPaise: 10000000 }],
  milestones: [],
  payments: [{ id: 'p1', paidOn: '2026-12-01', method: 'UPI', reference: 'abc', amountPaise: 2000000 }],
} as unknown as InvoiceDetailDto

describe('the invoice PDF says what the printed invoice says', () => {
  it('studio, bill to, supply details, lines with SAC and GST, words, payments, totals and balance due', () => {
    const d = invoiceSheet(inv)
    expect(d.studioName).toBe('Moon Studio')
    expect(d.studioLines).toEqual(['1 Main Road', 'Chennai, Tamil Nadu, 600001', '+919840099999 · hi@moon.test'])
    expect(d.meta.map((m) => m[0])).toEqual(['Invoice no.', 'Invoice date', 'Due date', 'Status'])
    expect(d.billTo).toEqual(['Divya Menon', '+919840012345', 'Chennai, Tamil Nadu'])
    expect(d.supply).toEqual(['Place of supply: Tamil Nadu (33)', 'Tax type: Intra-state (CGST + SGST)', 'Event: Wedding (EV-1)'])
    expect(d.columns).toEqual(['#', 'Description', 'SAC', 'Qty', 'Rate', 'Taxable value', 'GST', 'Tax', 'Amount'])
    expect(d.rows[0].slice(0, 4)).toEqual(['1', 'Wedding photography', '998383', '1'])
    expect(d.words).toMatch(/Rupees/)
    expect(d.payments[0]).toContain('UPI (abc)')
    expect(d.notes).toBe('UPI: studio@upi')
    expect(d.totals.map((t) => t[0])).toEqual(['Taxable value', 'CGST', 'SGST', 'Invoice total', 'Amount paid', 'Balance due'])
    expect(d.totals.at(-1)![1]).toContain('80,000')
    expect(d.watermark).toBeNull()
    expect(d.footer).toEqual({ note: 'This is a computer-generated invoice.', for: 'For Moon Studio', sign: 'Authorised signatory' })
  })

  it('inter-state shows IGST; paid and cancelled invoices are stamped', () => {
    const d = invoiceSheet({ ...inv, supplyType: 'INTER', status: 'PAID', event: null })
    expect(d.totals.map((t) => t[0])).toEqual(['Taxable value', 'IGST', 'Invoice total', 'Amount paid', 'Balance due'])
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

  it('shares from phones and tablets only', () => {
    expect(isPhoneOrTablet('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', 5)).toBe(true)
    expect(isPhoneOrTablet('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true)
    expect(isPhoneOrTablet('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5)).toBe(true) // iPad
    expect(isPhoneOrTablet('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 0)).toBe(false)
    expect(isPhoneOrTablet('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', 0)).toBe(false)
  })
})
