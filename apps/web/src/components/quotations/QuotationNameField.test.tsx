import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../test/render'
import { BookingFormModal } from '../reminders/BookingModals'

// Add booking with Quotations on: suggestions on Customer name, filled only after "Yes".

const features: Record<string, boolean> = { faceRecognition: false }
vi.mock('../../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMeQuery: () => ({ data: { features } }),
  useMe: () => ({ features }),
}))

const suggestion = { id: '11111111-1111-4111-8111-111111111111', name: 'Divya Raman', phone: '+919840255555', event: 'Wedding', eventDate: '2027-02-10', location: 'Chennai', finalPricePaise: 8_100_000 }
const calls: { method: string; url: string; body: unknown }[] = []

function stubApi() {
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
      if (url.includes('/quotation-responses/search')) return json([suggestion])
      if (method === 'POST' && url.endsWith('/bookings')) return json({ id: 'b-1', customerName: 'Divya Raman' }, 201)
      if (url.includes('/link')) return json({ ...suggestion, status: 'BOOKED' })
      return json({})
    }),
  )
}

const form = () => within(screen.getByTestId('booking-form'))

beforeEach(stubApi)
afterEach(() => {
  vi.unstubAllGlobals()
  delete features.quotations
})

describe('Add booking with Quotations on', () => {
  it('shows "<name> · <phone>"; Yes fills name, phone, event, date and price; saving links the response', async () => {
    features.quotations = true
    renderPage(<BookingFormModal bookingId={null} onClose={() => undefined} />)
    const name = form().getByRole('combobox', { name: /Customer name/ })
    await userEvent.type(name, 'Div')
    const option = await screen.findByRole('option', { name: /Divya Raman · \+91 98402 55555/ })
    expect(option).toHaveTextContent('Wedding')
    expect(option).toHaveTextContent('Chennai')

    await userEvent.click(option)
    const dialog = await screen.findByRole('dialog', { name: 'Fill details from this quotation?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, fill' }))
    await waitFor(() => expect(name).toHaveValue('Divya Raman'))
    expect(form().getByLabelText(/Customer phone/)).toHaveValue('9840255555')
    expect(form().getByLabelText(/Event name/)).toHaveValue('Wedding')
    expect(form().getByLabelText(/Event date/)).toHaveValue('2027-02-10')
    expect(form().getByLabelText(/Order price/)).toHaveValue(81000)
    expect(screen.getByTestId('qt-linked')).toHaveTextContent('Filled from Divya Raman')

    await userEvent.click(screen.getByRole('button', { name: 'Add booking' }))
    await waitFor(() => expect(calls.some((c) => c.url.includes(`/quotation-responses/${suggestion.id}/link`))).toBe(true))
    const saved = calls.find((c) => c.method === 'POST' && c.url.endsWith('/bookings'))!
    expect(saved.body).toMatchObject({ customerName: 'Divya Raman', phone: '+919840255555', eventName: 'Wedding', eventDate: '2027-02-10', orderPrice: 81000 })
    expect(calls.find((c) => c.url.includes('/link'))!.body).toEqual({ bookingId: 'b-1' })
  })

  it('No keeps what was typed; nothing is linked', async () => {
    features.quotations = true
    renderPage(<BookingFormModal bookingId={null} onClose={() => undefined} />)
    const name = form().getByRole('combobox', { name: /Customer name/ })
    await userEvent.type(name, 'Divya R')
    await screen.findByRole('option', { name: /Divya Raman/ })
    await userEvent.keyboard('{ArrowDown}')
    await screen.findByRole('option', { name: /Divya Raman/, selected: true })
    await userEvent.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Fill details from this quotation?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'No' }))
    expect(name).toHaveValue('Divya R')
    expect(form().getByLabelText(/Customer phone/)).toHaveValue('')
    expect(screen.queryByTestId('qt-linked')).toBeNull()

    await userEvent.type(form().getByLabelText(/Customer phone/), '9840011111')
    await userEvent.type(form().getByLabelText(/Event name/), 'Reception')
    await userEvent.type(form().getByLabelText(/Event date/), '2027-03-01')
    await userEvent.type(form().getByLabelText(/Order price/), '5000')
    await userEvent.click(screen.getByRole('button', { name: 'Add booking' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/bookings'))).toBe(true))
    expect(calls.some((c) => c.url.includes('/link'))).toBe(false)
  })
})

describe('Add booking with Quotations off', () => {
  it('is the plain form: no suggestions, no searches', async () => {
    renderPage(<BookingFormModal bookingId={null} onClose={() => undefined} />)
    const name = form().getByLabelText(/Customer name/)
    expect(name).not.toHaveAttribute('role', 'combobox')
    await userEvent.type(name, 'Divya')
    expect(name).toHaveValue('Divya')
    await new Promise((r) => setTimeout(r, 400))
    expect(calls.some((c) => c.url.includes('/quotation-responses'))).toBe(false)
    expect(screen.queryByRole('option')).toBeNull()
  })
})
