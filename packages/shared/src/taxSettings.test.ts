import { describe, expect, it } from 'vitest'
import { invoiceTaxRows, supplierGstinFor, TAX_TOGGLE_LIVE_AT, taxIsOn, taxSettingsSchema, taxWasOffWhenMade } from './taxSettings'

describe('Enable tax on invoices: the default follows the GSTIN, the studio can change it', () => {
  it('a studio that never chose: ON with a GSTIN, OFF without one', () => {
    expect(taxIsOn({ gstin: '33AAAAA0000A1Z9', taxEnabled: null })).toBe(true)
    expect(taxIsOn({ gstin: null, taxEnabled: null })).toBe(false)
  })

  it('a studio that chose: its choice wins when it has a GSTIN', () => {
    expect(taxIsOn({ gstin: '33AAAAA0000A1Z9', taxEnabled: false })).toBe(false)
    expect(taxIsOn({ gstin: '33AAAAA0000A1Z9', taxEnabled: true })).toBe(true)
  })

  it('without a GSTIN it is never ON, whatever was chosen before', () => {
    expect(taxIsOn({ gstin: null, taxEnabled: true })).toBe(false)
    expect(taxIsOn({ gstin: '', taxEnabled: true })).toBe(false)
  })

  it('the settings body is on or off', () => {
    expect(taxSettingsSchema.parse({ enabled: false })).toEqual({ enabled: false })
    expect(taxSettingsSchema.safeParse({ enabled: 'on' }).success).toBe(false)
    expect(taxSettingsSchema.safeParse({}).success).toBe(false)
  })
})

const base = { supplierGstin: '33AAAAA0000A1Z9', subtotalPaise: 8474576, cgstPaise: 762712, sgstPaise: 762712, igstPaise: 0, items: [{ gstRate: 18 }] }

describe('an invoice made with tax off', () => {
  const after = '2026-12-26T10:00:00.000Z'
  it('is one with no GSTIN saved on it, made after the toggle went live', () => {
    expect(taxWasOffWhenMade({ supplierGstin: null, createdAt: after })).toBe(true)
    expect(taxWasOffWhenMade({ supplierGstin: undefined, createdAt: after })).toBe(true)
    expect(taxWasOffWhenMade({ supplierGstin: null, createdAt: TAX_TOGGLE_LIVE_AT })).toBe(true)
  })

  it('is never one with a GSTIN saved on it, however old', () => {
    expect(taxWasOffWhenMade({ supplierGstin: '33AAAAA0000A1Z9', createdAt: after })).toBe(false)
    expect(taxWasOffWhenMade({ supplierGstin: '33AAAAA0000A1Z9', createdAt: '2026-01-01T00:00:00.000Z' })).toBe(false)
  })

  it('is not one from before the toggle existed: those keep the look they always had', () => {
    expect(taxWasOffWhenMade({ supplierGstin: null, createdAt: '2026-12-20T10:00:00.000Z' })).toBe(false)
    expect(taxWasOffWhenMade({ supplierGstin: null, createdAt: '2026-12-25T07:29:59.000Z' })).toBe(false)
  })

  it('does not depend on the studio setting at all (only on what the invoice says)', () => {
    // A studio that turns tax on later does not change an invoice already made with it off.
    expect(taxWasOffWhenMade({ supplierGstin: null, createdAt: after })).toBe(true)
  })
})

describe('the tax lines on an invoice', () => {
  it('same state: Taxable value, CGST and SGST; never IGST', () => {
    const rows = invoiceTaxRows({ ...base, supplyType: 'INTRA' })
    expect(rows).toEqual([
      { label: 'Taxable value', amountPaise: 8474576 },
      { label: 'CGST (9%)', amountPaise: 762712 },
      { label: 'SGST (9%)', amountPaise: 762712 },
    ])
    expect(rows.some((r) => r.label.startsWith('IGST'))).toBe(false)
  })

  it('another state: Taxable value and one IGST line; never CGST or SGST', () => {
    const rows = invoiceTaxRows({ ...base, supplyType: 'INTER', cgstPaise: 0, sgstPaise: 0, igstPaise: 1525424 })
    expect(rows).toEqual([
      { label: 'Taxable value', amountPaise: 8474576 },
      { label: 'IGST (18%)', amountPaise: 1525424 },
    ])
    expect(rows.some((r) => /CGST|SGST/.test(r.label))).toBe(false)
  })

  it('tax off when the invoice was made (no GSTIN on it): no tax lines at all', () => {
    expect(invoiceTaxRows({ ...base, supplierGstin: null, supplyType: 'INTRA' })).toEqual([])
    expect(invoiceTaxRows({ ...base, supplierGstin: undefined, supplyType: 'INTER' })).toEqual([])
  })

  it('the rate is named only when the whole invoice has one rate', () => {
    const mixed = invoiceTaxRows({ ...base, supplyType: 'INTRA', items: [{ gstRate: 18 }, { gstRate: 5 }] })
    expect(mixed.map((r) => r.label)).toEqual(['Taxable value', 'CGST', 'SGST'])
    expect(invoiceTaxRows({ ...base, supplyType: 'INTRA', items: [{ gstRate: 5 }] }).map((r) => r.label)).toEqual(['Taxable value', 'CGST (2.5%)', 'SGST (2.5%)'])
    expect(invoiceTaxRows({ ...base, supplyType: 'INTRA', items: undefined }).map((r) => r.label)).toEqual(['Taxable value', 'CGST', 'SGST'])
  })

  it('an invoice made now carries the GSTIN only while tax is on for the studio', () => {
    expect(supplierGstinFor({ gstin: '33AAAAA0000A1Z9', taxEnabled: null })).toBe('33AAAAA0000A1Z9')
    expect(supplierGstinFor({ gstin: '33AAAAA0000A1Z9', taxEnabled: false })).toBeNull()
    expect(supplierGstinFor({ gstin: null, taxEnabled: null })).toBeNull()
    expect(supplierGstinFor({ gstin: null, taxEnabled: true })).toBeNull()
  })
})
