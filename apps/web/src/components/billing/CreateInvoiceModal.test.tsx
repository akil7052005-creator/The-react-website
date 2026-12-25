import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../test/render'
import { CreateInvoiceModal } from './CreateInvoiceModal'

vi.mock('../../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMe: () => ({
    user: { id: 'u1', name: 'Arjun Mehta', email: 'a@b.com', phone: null, role: 'OWNER' },
    studio: { id: 's1', name: 'Golden Hour Studios', stateCode: '33', plan: { code: 'PRO', name: 'Pro' } },
    features: { faceRecognition: false },
  }),
}))

afterEach(() => vi.unstubAllGlobals())

const dialog = () => screen.getByRole('dialog', { name: 'Create GST Invoice' })

const GSTIN = '33AAAAA0000A1Z9'
const TAX_ON = { enabled: true, gstin: GSTIN }
const TAX_OFF = { enabled: false, gstin: null }

/** Fake API: Settings → Billing & tax answers with `tax`; every other request (client / event lists) gets an empty list. */
function stubApi(tax: object | { status: number }) {
  const fn = vi.fn(async (url: string) => {
    if (String(url).includes('/settings/tax')) {
      const status = 'status' in tax ? tax.status : 200
      return new Response(JSON.stringify('status' in tax ? { error: { code: 'X', message: 'x' } } : tax), { status, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 20, total: 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('Create invoice form', () => {
  it('tax on: shows live CGST + SGST totals for an intra-state invoice', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Item 1/), 'Wedding coverage')
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    expect(await screen.findByTestId('cgst')).toHaveTextContent('₹9,000')
    expect(screen.getByTestId('sgst')).toHaveTextContent('₹9,000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,18,000')
    expect(screen.queryByTestId('igst')).toBeNull()
  })

  it('tax on: switches to IGST when the place of supply is another state', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '50000')
    await userEvent.click(within(dialog()).getByLabelText(/^Place of supply/))
    await userEvent.type(within(dialog()).getByLabelText(/^Place of supply/), 'Karnataka{enter}')
    expect(await screen.findByTestId('igst')).toHaveTextContent('₹9,000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹59,000')
    expect(screen.getByText('Different state from your studio → IGST')).toBeInTheDocument()
  })

  it('tax off: no Taxable value, CGST, SGST or IGST, only the total (same amount)', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,18,000')
    expect(screen.queryByText('Taxable value')).toBeNull()
    expect(screen.queryByTestId('cgst')).toBeNull()
    expect(screen.queryByTestId('sgst')).toBeNull()
    expect(screen.queryByTestId('igst')).toBeNull()
    // The totals box holds just the one "Total" row (the footer has its own total too).
    const box = screen.getByTestId('grand-total').closest('dl') as HTMLElement
    expect(within(box).getByText('Total')).toBeInTheDocument()
    expect(box.querySelectorAll('dt')).toHaveLength(1)
    // The place-of-supply hint no longer talks about tax lines the invoice will not have.
    expect(screen.queryByText(/CGST \+ SGST|→ IGST/)).toBeNull()
    expect(screen.getByText('Where the service is provided')).toBeInTheDocument()
  })

  it('tax off, another state: still no IGST line', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '50000')
    await userEvent.click(within(dialog()).getByLabelText(/^Place of supply/))
    await userEvent.type(within(dialog()).getByLabelText(/^Place of supply/), 'Karnataka{enter}')
    expect(await screen.findByTestId('grand-total')).toHaveTextContent('₹59,000')
    expect(screen.queryByTestId('igst')).toBeNull()
    expect(screen.queryByText('Taxable value')).toBeNull()
  })

  it('the box follows the setting: it appears once tax is on', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    expect(await screen.findByText('Taxable value')).toBeInTheDocument()
    expect(screen.getByText('Total (incl. GST)')).toBeInTheDocument()
  })

  it('if the setting cannot be loaded the tax box stays hidden and the form still works', async () => {
    stubApi({ status: 500 })
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,18,000')
    expect(screen.queryByText('Taxable value')).toBeNull()
  })

  it('reports every validation error and does not submit', async () => {
    const fetch = stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.clear(within(dialog()).getByLabelText(/^Qty/))
    await userEvent.type(within(dialog()).getByLabelText(/^Qty/), '0')
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }))
    expect(await screen.findByText('Select a client')).toBeInTheDocument()
    expect(screen.getByText('Description is required')).toBeInTheDocument()
    expect(screen.getByText('Quantity must be at least 1')).toBeInTheDocument()
    expect(screen.getByText('Amount must be greater than 0')).toBeInTheDocument()
    // Only the settings and the client/event option lists were fetched — nothing was submitted.
    const methods = (fetch.mock.calls as unknown as [string, RequestInit | undefined][]).map(([, init]) => init?.method)
    expect(methods).not.toContain('POST')
  })

  it('checks that milestones add up to the total', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    await userEvent.click(screen.getByRole('button', { name: 'Split 30/30/40' }))
    expect(screen.getByText(/Milestones ₹1,18,000 of ₹1,18,000/)).toBeInTheDocument()
    const amounts = within(dialog()).getAllByLabelText(/^Amount \(₹\)/)
    await userEvent.clear(amounts[0])
    await userEvent.type(amounts[0], '1000')
    await waitFor(() => expect(screen.getByText(/Milestones ₹83,600 of ₹1,18,000/)).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }))
    expect(await screen.findByText(/invoice total is ₹1,18,000/)).toBeInTheDocument()
  })
})
