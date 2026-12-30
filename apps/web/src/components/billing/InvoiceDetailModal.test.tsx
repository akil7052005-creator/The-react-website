import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../test/render'
import { InvoiceDetailModal } from './InvoiceDialogs'

vi.mock('../../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMe: () => ({
    user: { id: 'u1', name: 'Arjun Mehta', email: 'a@b.com', phone: null, role: 'OWNER' },
    studio: { id: 's1', name: 'Golden Hour Studios', stateCode: '33', plan: { code: 'PRO', name: 'Pro' } },
    features: { faceRecognition: false },
  }),
}))

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

const detail = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  number: 'INV-2026-27-0001',
  client: { id: 'c1', name: 'Divya', phone: '98400 12345', email: null, city: null, stateCode: '33' },
  event: null,
  issueDate: '2026-12-26',
  dueDate: '2027-01-10',
  placeOfSupply: '33',
  supplyType: 'INTRA',
  supplierGstin: null,
  subtotalPaise: 10000000,
  cgstPaise: 900000,
  sgstPaise: 900000,
  igstPaise: 0,
  totalPaise: 11800000,
  amountPaidPaise: 0,
  balancePaise: 11800000,
  status: 'PENDING',
  notes: null,
  createdAt: '2026-12-26T10:00:00.000Z',
  replacedBy: null,
  items: [{ id: 'l1', description: 'Wedding coverage', sac: '998386', qty: 1, ratePaise: 10000000, taxablePaise: 10000000, gstRate: 18, taxPaise: 1800000, totalPaise: 11800000 }],
  milestones: [],
  payments: [],
  ...over,
})

async function open(inv: object) {
  vi.stubGlobal('fetch', vi.fn(async () => json(inv)))
  renderPage(<InvoiceDetailModal id="i1" onClose={() => {}} onPay={() => {}} />)
  return screen.findByRole('dialog', { name: /^Invoice INV-2026-27-0001$/ })
}

describe('invoice detail: the tax lines follow what was saved on the invoice', () => {
  it('made with tax off: no SAC or GST column, no Taxable value / CGST / SGST / IGST; the total, paid and balance stay', async () => {
    const dialog = await open(detail())
    expect(within(dialog).getByText('Wedding coverage')).toBeInTheDocument()
    expect(within(dialog).queryByRole('columnheader', { name: 'GST' })).toBeNull()
    expect(within(dialog).queryByText('18%')).toBeNull()
    expect(within(dialog).queryByText('SAC')).toBeNull()
    expect(within(dialog).queryByText('998386')).toBeNull()
    for (const word of ['Taxable value', 'CGST', 'SGST', 'IGST']) expect(within(dialog).queryByText(word)).toBeNull()
    expect(within(dialog).getByText('Total')).toBeInTheDocument()
    expect(within(dialog).getByText('Paid')).toBeInTheDocument()
    expect(within(dialog).getByText('Balance due')).toBeInTheDocument()
  })

  it('made with tax on, same state: SAC, Taxable value, CGST and SGST; no IGST', async () => {
    const dialog = await open(detail({ supplierGstin: '33AAAAA0000A1Z9' }))
    expect(within(dialog).getByRole('columnheader', { name: 'GST' })).toBeInTheDocument()
    expect(within(dialog).getByText('18%')).toBeInTheDocument()
    expect(within(dialog).getByText('SAC')).toBeInTheDocument()
    expect(within(dialog).getByText('998386')).toBeInTheDocument()
    for (const word of ['Taxable value', 'CGST', 'SGST']) expect(within(dialog).getByText(word)).toBeInTheDocument()
    expect(within(dialog).queryByText('IGST')).toBeNull()
  })

  it('made with tax on, another state: Taxable value and IGST; no CGST or SGST', async () => {
    const dialog = await open(detail({ supplierGstin: '33AAAAA0000A1Z9', supplyType: 'INTER', cgstPaise: 0, sgstPaise: 0, igstPaise: 1800000 }))
    for (const word of ['Taxable value', 'IGST']) expect(within(dialog).getByText(word)).toBeInTheDocument()
    expect(within(dialog).queryByText('CGST')).toBeNull()
    expect(within(dialog).queryByText('SGST')).toBeNull()
  })

  it('made before the tax switch existed: shown as it always was, with the full breakup', async () => {
    const dialog = await open(detail({ createdAt: '2026-12-01T10:00:00.000Z' }))
    expect(within(dialog).getByText('SAC')).toBeInTheDocument()
    for (const word of ['Taxable value', 'CGST', 'SGST']) expect(within(dialog).getByText(word)).toBeInTheDocument()
  })
})
