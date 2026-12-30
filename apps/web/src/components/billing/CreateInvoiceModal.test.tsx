import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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

/** "Create GST Invoice" while GST is on for the invoice, "Create Invoice" while it is off. */
const dialog = () => screen.getByRole('dialog', { name: /^Create (GST )?Invoice$/ })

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

  it('tax off: no Taxable value, CGST, SGST or IGST, only the total (no GST added)', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,00,000')
    expect(screen.queryByText('Taxable value')).toBeNull()
    expect(screen.queryByTestId('cgst')).toBeNull()
    expect(screen.queryByTestId('sgst')).toBeNull()
    expect(screen.queryByTestId('igst')).toBeNull()
    // The totals box holds just the one "Total" row (the footer has its own total too).
    const box = screen.getByTestId('grand-total').closest('dl') as HTMLElement
    expect(within(box).getByText('Total')).toBeInTheDocument()
    expect(box.querySelectorAll('dt')).toHaveLength(1)
    // The Tax section is gone with its Place of supply field, so nothing talks about tax lines the invoice will not have.
    expect(screen.queryByText(/CGST \+ SGST|→ IGST/)).toBeNull()
    expect(within(dialog()).queryByLabelText(/^Place of supply/)).toBeNull()
  })

  it('tax off: no GST is added to the lines (quantity × rate is the amount), with no tax lines', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '50000')
    expect(await screen.findByTestId('grand-total')).toHaveTextContent('₹50,000')
    expect(screen.queryByTestId('igst')).toBeNull()
    expect(screen.queryByText('Taxable value')).toBeNull()
  })

  it('tax off: no SAC and no GST boxes on the line; tax on shows them (18% and the usual SAC)', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    for (const label of [/^SAC/, /^GST\b/]) expect(within(dialog()).queryByLabelText(label)).toBeNull()
    // The line still has what it needs: item, quantity, rate, amount.
    for (const label of [/^Item 1/, /^Qty/, /^Rate/]) expect(within(dialog()).getByLabelText(label)).toBeInTheDocument()
    // Switch GST on for this invoice: the boxes come back, with their usual values, and GST is added.
    await userEvent.type(within(dialog()).getByLabelText(/^Rate/), '100000')
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,00,000')
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    await userEvent.type(await screen.findByLabelText(/^GSTIN/), '33AAAAA0000A1Z9')
    await userEvent.click(screen.getByRole('button', { name: 'Save and charge GST on this invoice' }))
    expect(await screen.findByRole('dialog', { name: 'Create GST Invoice' })).toBeInTheDocument()
    expect((within(dialog()).getByLabelText(/^SAC/) as HTMLInputElement).value).toBe('998386')
    expect(within(dialog()).getByLabelText(/^GST\b/)).toBeInTheDocument()
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,18,000')
    // And off again: hidden again, the amount goes back to no GST.
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    expect(await screen.findByRole('dialog', { name: 'Create Invoice' })).toBeInTheDocument()
    expect(within(dialog()).queryByLabelText(/^SAC/)).toBeNull()
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,00,000')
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
    expect(screen.getByTestId('grand-total')).toHaveTextContent('₹1,00,000')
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
    expect(screen.getByText(/Milestones ₹1,00,000 of ₹1,00,000/)).toBeInTheDocument()
    const amounts = within(dialog()).getAllByLabelText(/^Amount \(₹\)/)
    await userEvent.clear(amounts[0])
    await userEvent.type(amounts[0], '1000')
    await waitFor(() => expect(screen.getByText(/Milestones ₹71,000 of ₹1,00,000/)).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }))
    expect(await screen.findByText(/invoice total is ₹1,00,000/)).toBeInTheDocument()
  })
})

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const field = (label: RegExp) => within(dialog()).getByLabelText(label) as HTMLInputElement
const calls = (fetch: ReturnType<typeof stubApi>) => (fetch.mock.calls as unknown as [string, RequestInit | undefined][]).map(([u, init]) => ({ url: String(u), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined }))

describe('Create invoice form: numbered sections', () => {
  it('GST on: 1 Who’s this for, 2 When it’s due, 3 Tax (with Place of supply), 4 Line items', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create GST Invoice' })
    const heads = await waitFor(() => {
      const h = within(dialog()).getAllByRole('heading', { level: 3 }).map((e) => e.textContent)
      expect(h).toHaveLength(3)
      return h
    })
    expect(heads).toEqual(["1 · Who's this for", "2 · When it's due", '3 · Tax'])
    expect(within(dialog()).getByText('4 · Line items')).toBeInTheDocument()
    expect(within(dialog()).getByLabelText(/^Place of supply/)).toBeInTheDocument()
    expect(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' })).toBeChecked()
  })

  it('GST off: no Tax section and no Place of supply, Line items is 3, the title is plain, only the switch is left', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    expect(await screen.findByRole('dialog', { name: 'Create Invoice' })).toBeInTheDocument()
    expect(within(dialog()).getAllByRole('heading', { level: 3 }).map((e) => e.textContent)).toEqual(["1 · Who's this for", "2 · When it's due"])
    expect(within(dialog()).getByText('3 · Line items')).toBeInTheDocument()
    expect(within(dialog()).queryByText(/·\s*Tax$/)).toBeNull()
    expect(within(dialog()).queryByLabelText(/^Place of supply/)).toBeNull()
    expect(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' })).not.toBeChecked()
  })

  it('every existing field is still on the form', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create GST Invoice' })
    const missing = [/^Client/, /^Event/, /^Issue date/, /^Due date/, /^Place of supply/, /^Item 1/, /^SAC/, /^Qty/, /^Rate/, /^GST/].filter((label) => within(dialog()).queryAllByLabelText(label).length === 0)
    expect(missing.map(String)).toEqual([])
  })
})

describe('Create invoice form: Net 15 / Net 30 / Custom', () => {
  it('starts on Net 15: the due date is 15 days after the issue date, with the auto-set note', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    expect(await screen.findByRole('radio', { name: 'Net 15' })).toHaveAttribute('aria-checked', 'true')
    expect(field(/^Due date/).value).toBe(addDays(field(/^Issue date/).value, 15))
    expect(screen.getByText("Auto-set from 'Net 15' above — edit the date directly to override")).toBeInTheDocument()
  })

  it('Net 30 moves the due date; editing the date by hand switches to Custom and is never overwritten', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Net 30' }))
    const issue = field(/^Issue date/).value
    expect(field(/^Due date/).value).toBe(addDays(issue, 30))
    expect(screen.getByText("Auto-set from 'Net 30' above — edit the date directly to override")).toBeInTheDocument()
    // The issue date moves: Net 30 follows it.
    fireEvent.change(field(/^Issue date/), { target: { value: '2027-02-01' } })
    await waitFor(() => expect(field(/^Due date/).value).toBe('2027-03-03'))
    // A hand edit: Custom, no auto note, and later changes to the issue date leave it alone.
    fireEvent.change(field(/^Due date/), { target: { value: '2027-03-20' } })
    expect(await screen.findByRole('radio', { name: 'Custom' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText(/Auto-set from/)).toBeNull()
    fireEvent.change(field(/^Issue date/), { target: { value: '2027-02-10' } })
    expect(field(/^Due date/).value).toBe('2027-03-20')
    // Picking Net 15 again sets it from the issue date.
    await userEvent.click(screen.getByRole('radio', { name: 'Net 15' }))
    expect(field(/^Due date/).value).toBe('2027-02-25')
  })

  it('Custom leaves the date as it is, fully editable', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    const before = field(/^Due date/).value
    await userEvent.click(await screen.findByRole('radio', { name: 'Custom' }))
    expect(field(/^Due date/).value).toBe(before)
    expect(screen.queryByText(/Auto-set from/)).toBeNull()
  })
})

describe('Create invoice form: footer total', () => {
  it('GST on: "incl. CGST + SGST (intra-state)", and "incl. IGST (inter-state)" for another state', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    expect(await screen.findByTestId('foot-tax-note')).toHaveTextContent('incl. CGST + SGST (intra-state)')
    await userEvent.click(within(dialog()).getByLabelText(/^Place of supply/))
    await userEvent.type(within(dialog()).getByLabelText(/^Place of supply/), 'Karnataka{enter}')
    expect(await screen.findByText('incl. IGST (inter-state)')).toBeInTheDocument()
  })

  it('GST off: just the plain total, no tax sub-line', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    expect(screen.queryByTestId('foot-tax-note')).toBeNull()
    expect(screen.queryByText(/incl\./)).toBeNull()
  })
})

describe('Create invoice form: "Charge GST on this invoice" is for this invoice only', () => {
  it('switching it off for one invoice hides the tax parts and never writes to Billing settings', async () => {
    const fetch = stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    const sw = await within(await screen.findByRole('dialog', { name: 'Create GST Invoice' })).findByRole('checkbox', { name: 'Charge GST on this invoice' })
    await userEvent.click(sw)
    expect(await screen.findByRole('dialog', { name: 'Create Invoice' })).toBeInTheDocument()
    expect(within(dialog()).queryByLabelText(/^Place of supply/)).toBeNull()
    expect(screen.queryByText('Taxable value')).toBeNull()
    expect(screen.queryByTestId('foot-tax-note')).toBeNull()
    expect(within(dialog()).getByText('3 · Line items')).toBeInTheDocument()
    // Switch it back on: everything returns.
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    expect(await screen.findByRole('dialog', { name: 'Create GST Invoice' })).toBeInTheDocument()
    expect(within(dialog()).getByLabelText(/^Place of supply/)).toBeInTheDocument()
    expect(calls(fetch).filter((c) => c.url.includes('/settings/tax') && c.method !== 'GET')).toHaveLength(0)
  })

  it('with a GSTIN on file, switching it on for one invoice needs nothing else and changes no setting', async () => {
    const fetch = stubApi({ enabled: false, gstin: GSTIN })
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    expect(await screen.findByRole('dialog', { name: 'Create GST Invoice' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: /Add your GSTIN/ })).toBeNull()
    expect(within(dialog()).getByLabelText(/^Place of supply/)).toBeInTheDocument()
    expect(calls(fetch).filter((c) => c.url.includes('/settings/tax') && c.method !== 'GET')).toHaveLength(0)
  })

  it('with no GSTIN, switching it on asks for the GSTIN right here; only the GSTIN is saved (the Billing setting stays off) and then GST is on for this invoice', async () => {
    const fetch = stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    const ask = await screen.findByRole('dialog', { name: 'Add your GSTIN' })
    expect(within(ask).getByText(/Your Billing settings stay as they are/)).toBeInTheDocument()
    await userEvent.type(within(ask).getByLabelText(/^GSTIN/), GSTIN)
    await userEvent.click(within(ask).getByRole('button', { name: 'Save and charge GST on this invoice' }))
    expect(await screen.findByRole('dialog', { name: 'Create GST Invoice' })).toBeInTheDocument()
    const writes = calls(fetch).filter((c) => c.url.includes('/settings/tax') && c.method !== 'GET')
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: 'PUT', body: { gstin: GSTIN, enabled: false } })
  })

  it('closing the GSTIN form leaves GST off and saves nothing', async () => {
    const fetch = stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    const ask = await screen.findByRole('dialog', { name: 'Add your GSTIN' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add your GSTIN' })).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Create Invoice' })).toBeInTheDocument()
    expect(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' })).not.toBeChecked()
    expect(calls(fetch).filter((c) => c.url.includes('/settings/tax') && c.method !== 'GET')).toHaveLength(0)
  })
})

describe('Create invoice form: payment method and a simple note', () => {
  it('shows the five payment methods, none ticked, and a plain optional Note box', async () => {
    stubApi(TAX_OFF)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    const group = within(dialog()).getByRole('group', { name: 'Payment method' })
    const names = within(group).getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual(['UPI', 'Cash', 'Bank transfer', 'Card', 'Cheque'])
    within(group).getAllByRole('button').forEach((b) => expect(b).toHaveAttribute('aria-pressed', 'false'))
    expect(within(dialog()).getByLabelText('Note')).toBeInTheDocument()
    expect(within(dialog()).queryByLabelText(/Notes on invoice/)).toBeNull()
  })

  it('any number of methods can be ticked and unticked; they stay when GST is switched', async () => {
    stubApi(TAX_ON)
    renderPage(<CreateInvoiceModal open onClose={() => {}} />)
    await screen.findByRole('dialog', { name: 'Create GST Invoice' })
    const group = () => within(dialog()).getByRole('group', { name: 'Payment method' })
    await userEvent.click(within(group()).getByRole('button', { name: 'UPI' }))
    await userEvent.click(within(group()).getByRole('button', { name: 'Bank transfer' }))
    expect(within(group()).getByRole('button', { name: 'UPI' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(group()).getByRole('button', { name: 'Bank transfer' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(group()).getByRole('button', { name: 'UPI' }))
    expect(within(group()).getByRole('button', { name: 'UPI' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Charge GST on this invoice' }))
    await screen.findByRole('dialog', { name: 'Create Invoice' })
    expect(within(group()).getByRole('button', { name: 'Bank transfer' })).toHaveAttribute('aria-pressed', 'true')
  })
})
