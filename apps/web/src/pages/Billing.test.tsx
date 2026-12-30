import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../test/render'
import Billing from './Billing'

vi.mock('../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMe: () => ({
    user: { id: 'u1', name: 'Arjun Mehta', email: 'a@b.com', phone: null, role: 'OWNER' },
    studio: { id: 's1', name: 'Golden Hour Studios', stateCode: '33', plan: { code: 'PRO', name: 'Pro' } },
    features: { faceRecognition: false },
  }),
}))

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const invoice = (over: Record<string, unknown>) => ({
  id: 'i1',
  number: 'INV-2026-27-0001',
  client: { id: 'c1', name: 'Divya', phone: '98400 12345', email: null, city: null, stateCode: '33' },
  event: null,
  issueDate: '2026-12-20',
  dueDate: '2026-12-30',
  placeOfSupply: '33',
  supplyType: 'INTRA',
  supplierGstin: null,
  subtotalPaise: 100000,
  cgstPaise: 9000,
  sgstPaise: 9000,
  igstPaise: 0,
  totalPaise: 118000,
  amountPaidPaise: 0,
  balancePaise: 118000,
  status: 'PENDING',
  notes: null,
  createdAt: '2026-12-26T10:00:00.000Z',
  replacedBy: null,
  earlier: [],
  ...over,
})

/** Fake API: the money summary, the invoice list and Settings → Billing & tax. */
function stubApi({ summary, rows, tax = { enabled: false, gstin: null } }: { summary: object; rows: object[]; tax?: object }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url)
      if (u.includes('/settings/tax')) return json(tax)
      if (u.includes('/invoices/summary')) return json(summary)
      if (u.includes('/invoices')) return json({ data: rows, meta: { page: 1, limit: 10, total: rows.length } })
      return json({ data: [], meta: { page: 1, limit: 20, total: 0 } })
    }),
  )
}

const SUMMARY = { outstandingPaise: 300000, overduePaise: 200000, collectedPaise: 500000, counts: { all: 3, pending: 1, overdue: 1, paid: 1, cancelled: 0 } }
const GSTIN = '33AAAAA0000A1Z9'

describe('Billing list: money cards', () => {
  it('one Outstanding card (not yet due + overdue) with "of which … overdue" under it; Collected stays its own card; no separate Overdue card', async () => {
    stubApi({ summary: SUMMARY, rows: [invoice({})] })
    const { container } = renderPage(<Billing />)
    const outstanding = (await screen.findByText('Outstanding', { selector: '.stat-label' })).closest('.stat-card') as HTMLElement
    expect(await within(outstanding).findByText('₹5,000')).toBeInTheDocument()
    expect(within(outstanding).getByText('of which ₹2,000 overdue')).toBeInTheDocument()
    const collected = screen.getByText('Collected', { selector: '.stat-label' }).closest('.stat-card') as HTMLElement
    expect(within(collected).getByText('₹5,000')).toBeInTheDocument()
    expect(container.querySelectorAll('.stat-card')).toHaveLength(2)
    expect(screen.queryByText('Overdue', { selector: '.stat-label' })).toBeNull()
  })

  it('nothing overdue: the sub line is not shown', async () => {
    stubApi({ summary: { ...SUMMARY, overduePaise: 0 }, rows: [invoice({})] })
    renderPage(<Billing />)
    const outstanding = (await screen.findByText('Outstanding', { selector: '.stat-label' })).closest('.stat-card') as HTMLElement
    expect(await within(outstanding).findByText('₹3,000')).toBeInTheDocument()
    expect(within(outstanding).queryByText(/of which/)).toBeNull()
  })
})

describe('Billing list: header and Amount column follow the tax toggle', () => {
  it('tax off: no "GST Ready" badge, the column says Amount', async () => {
    stubApi({ summary: SUMMARY, rows: [invoice({})], tax: { enabled: false, gstin: null } })
    renderPage(<Billing />)
    expect(await screen.findByRole('columnheader', { name: /^Amount/ })).toHaveTextContent(/^Amount\s*$/)
    expect(screen.queryByText(/GST Ready/)).toBeNull()
    expect(screen.queryByText(/incl\. GST/)).toBeNull()
  })

  it('tax on: the badge shows and the column says Amount (incl. GST)', async () => {
    stubApi({ summary: SUMMARY, rows: [invoice({ supplierGstin: GSTIN })], tax: { enabled: true, gstin: GSTIN } })
    renderPage(<Billing />)
    expect(await screen.findByText('GST Ready · SAC Code 9983')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Amount \(incl\. GST\)/ })).toBeInTheDocument()
  })
})

describe('Billing list: one row per booking, older versions under "View history"', () => {
  const earlier = [
    { id: 'i2', number: 'INV-2026-27-0002', issueDate: '2026-12-18', dueDate: '2026-12-28', totalPaise: 100000, status: 'PENDING' },
    { id: 'i3', number: 'INV-2026-27-0001', issueDate: '2026-12-10', dueDate: '2026-12-20', totalPaise: 90000, status: 'OVERDUE' },
  ]

  it('shows only the newest invoice as a row, with a "View history (2 earlier)" link that opens the older ones', async () => {
    stubApi({ summary: SUMMARY, rows: [invoice({ id: 'i1', number: 'INV-2026-27-0003', earlier })] })
    renderPage(<Billing />)
    const link = await screen.findByRole('button', { name: 'View history (2 earlier)' })
    // Only one invoice row until the history is opened (header row + 1).
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.queryByText(/INV-2026-27-0002/)).toBeNull()
    await userEvent.click(link)
    expect(screen.getByRole('button', { name: 'Hide history' })).toHaveAttribute('aria-expanded', 'true')
    const older = screen.getAllByTestId('invoice-earlier')
    expect(older).toHaveLength(2)
    expect(older[0]).toHaveTextContent('INV-2026-27-0002')
    expect(older[1]).toHaveTextContent('INV-2026-27-0001')
    expect(older[0]).toHaveTextContent('Earlier version')
    await userEvent.click(screen.getByRole('button', { name: 'Hide history' }))
    expect(screen.queryAllByTestId('invoice-earlier')).toHaveLength(0)
  })

  it('an invoice with no earlier versions has no history link', async () => {
    stubApi({ summary: SUMMARY, rows: [invoice({})] })
    renderPage(<Billing />)
    await screen.findByText('INV-2026-27-0001')
    expect(screen.queryByText(/View history/)).toBeNull()
  })
})
