import { screen } from '@testing-library/react'
import type { InvoiceDetailDto } from '@weddyzone/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { renderPage } from '../test/render'
import InvoicePrint from './InvoicePrint'

vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { get: vi.fn() } }))

afterEach(() => vi.resetAllMocks())

const inv = {
  id: 'i1',
  number: 'INV-2026-0001',
  status: 'PENDING',
  issueDate: '2026-12-01',
  dueDate: '2026-12-16',
  supplyType: 'INTRA',
  supplierGstin: null,
  placeOfSupply: '33',
  subtotalPaise: 8474576,
  cgstPaise: 762712,
  sgstPaise: 762712,
  igstPaise: 0,
  totalPaise: 10000000,
  amountPaidPaise: 0,
  balancePaise: 10000000,
  notes: null,
  client: { name: 'Divya Menon', phone: '+919840012345', email: null, city: 'Chennai', stateCode: '33' },
  event: null,
  occasion: null,
  studio: { name: 'Moon Studio', addressLine1: null, addressLine2: null, city: 'Chennai', stateCode: '33', pincode: null, phone: '+919840099999', email: null, logoUrl: null },
  items: [{ id: 'l1', description: 'Wedding photography', sac: '998383', qty: 1, ratePaise: 8474576, taxablePaise: 8474576, gstRate: 18, taxPaise: 1525424, totalPaise: 10000000 }],
  milestones: [],
  payments: [],
} as unknown as InvoiceDetailDto

const show = async (d: InvoiceDetailDto) => {
  vi.mocked(api.get).mockResolvedValue(d)
  renderPage(<InvoicePrint />)
  await screen.findByLabelText('Invoice INV-2026-0001')
}
const totals = () => [...document.querySelectorAll('.inv-totals dt')].map((e) => e.textContent)

describe('printed invoice: tax lines follow what was saved on the invoice', () => {
  it('tax off: only the total, no tax lines and no GSTIN', async () => {
    await show(inv)
    expect(totals()).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
    expect(screen.queryByText(/GSTIN/)).toBeNull()
    expect(screen.queryByText('Taxable value')).toBeNull()
  })

  it('made with tax off: no Tax type line, no tax lines, no SAC; the total and Place of supply stay', async () => {
    await show({ ...inv, createdAt: '2026-12-26T10:00:00.000Z' } as InvoiceDetailDto)
    expect(screen.queryByText('Tax type:')).toBeNull()
    expect(screen.queryByText(/CGST|SGST|IGST|SAC/)).toBeNull()
    expect(totals()).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
    expect(screen.getByText('Place of supply:')).toBeInTheDocument()
    expect(screen.getByText('Invoice total')).toBeInTheDocument()
  })

  it('made before the tax switch existed: shown as it always was, Tax type included', async () => {
    await show({ ...inv, createdAt: '2026-12-01T10:00:00.000Z' } as InvoiceDetailDto)
    expect(screen.getByText('Tax type:')).toBeInTheDocument()
    expect(screen.getByText(/Intra-state \(CGST \+ SGST\)/)).toBeInTheDocument()
  })

  it('made with tax on, even if the studio later turned tax off: the full breakup stays', async () => {
    await show({ ...inv, createdAt: '2026-12-26T10:00:00.000Z', supplierGstin: '33AAAAA0000A1Z9' } as InvoiceDetailDto)
    expect(screen.getByText('Tax type:')).toBeInTheDocument()
    expect(totals()).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
  })

  it('tax on, same state: Taxable value, CGST and SGST, and the GSTIN; no IGST', async () => {
    await show({ ...inv, supplierGstin: '33AAAAA0000A1Z9' })
    expect(totals()).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
    expect(screen.getByText('GSTIN: 33AAAAA0000A1Z9')).toBeInTheDocument()
    expect(screen.queryByText(/IGST/)).toBeNull()
  })

  it('tax on, another state: Taxable value and IGST; no CGST or SGST', async () => {
    await show({ ...inv, supplierGstin: '33AAAAA0000A1Z9', supplyType: 'INTER', cgstPaise: 0, sgstPaise: 0, igstPaise: 1525424 })
    expect(totals()).toEqual(['Taxable value', 'IGST (18%)', 'Invoice total', 'Amount paid', 'Balance due'])
    expect(screen.queryByText(/CGST|SGST/)).toBeNull()
  })
})
