import { screen, within } from '@testing-library/react'
import type { BookingDto } from '@weddyzone/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../test/render'
import { BookingInvoiceModal } from './BookingInvoiceModal'

vi.mock('../../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMe: () => ({
    user: { id: 'u1', name: 'Arjun Mehta', email: 'a@b.com', phone: null, role: 'OWNER' },
    studio: { id: 's1', name: 'Golden Hour Studios', stateCode: '33', plan: { code: 'PRO', name: 'Pro' } },
    features: { faceRecognition: false },
  }),
}))

afterEach(() => vi.unstubAllGlobals())

// Only the fields the form reads.
const booking = {
  id: 'b1',
  customerName: 'Priya Raman',
  phone: '9876543210',
  eventName: 'Wedding',
  eventDate: '2027-02-14',
  endDate: null,
  orderPricePaise: 10_000_000,
  paidPaise: 0,
} as unknown as BookingDto

/** Fake API: Settings → Billing & tax answers with `tax`. */
function stubTax(tax: { enabled: boolean; gstin: string | null } | { status: number }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!String(url).includes('/settings/tax')) return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
      const failed = 'status' in tax
      return new Response(JSON.stringify(failed ? { error: { code: 'X', message: 'x' } } : tax), { status: failed ? tax.status : 200, headers: { 'Content-Type': 'application/json' } })
    }),
  )
}

const totals = () => screen.getByTestId('booking-invoice-totals')

describe('Create invoice from a booking: the totals box follows "Enable tax on invoices"', () => {
  it('tax on: Taxable value and CGST + SGST above the total', async () => {
    stubTax({ enabled: true, gstin: '33AAAAA0000A1Z9' })
    renderPage(<BookingInvoiceModal booking={booking} onClose={() => {}} onCreated={() => {}} />)
    expect(await within(totals()).findByText('Taxable value')).toBeInTheDocument()
    expect(within(totals()).getByText('CGST')).toBeInTheDocument()
    expect(within(totals()).getByText('SGST')).toBeInTheDocument()
    expect(within(totals()).getByText('Total (incl. GST)')).toBeInTheDocument()
    expect(screen.getByTestId('booking-invoice-total')).toHaveTextContent('₹1,00,000')
  })

  it('tax off: only the total, with the same amount', async () => {
    stubTax({ enabled: false, gstin: null })
    renderPage(<BookingInvoiceModal booking={booking} onClose={() => {}} onCreated={() => {}} />)
    expect(await within(totals()).findByText('Total')).toBeInTheDocument()
    expect(within(totals()).queryByText('Taxable value')).toBeNull()
    expect(within(totals()).queryByText(/CGST|SGST|IGST/)).toBeNull()
    expect(screen.getByTestId('booking-invoice-total')).toHaveTextContent('₹1,00,000')
  })

  it('tax off with money already received: Received and Balance still show', async () => {
    stubTax({ enabled: false, gstin: null })
    renderPage(<BookingInvoiceModal booking={{ ...booking, paidPaise: 2_500_000 } as BookingDto} onClose={() => {}} onCreated={() => {}} />)
    expect(await within(totals()).findByText('Received')).toBeInTheDocument()
    expect(screen.getByTestId('booking-invoice-balance')).toHaveTextContent('₹75,000')
    expect(within(totals()).queryByText('Taxable value')).toBeNull()
  })

  it('if the setting cannot be loaded the tax box stays hidden and the total still shows', async () => {
    stubTax({ status: 500 })
    renderPage(<BookingInvoiceModal booking={booking} onClose={() => {}} onCreated={() => {}} />)
    expect(await screen.findByTestId('booking-invoice-total')).toHaveTextContent('₹1,00,000')
    expect(within(totals()).queryByText('Taxable value')).toBeNull()
  })
})
