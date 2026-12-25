import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { renderPage } from '../../test/render'
import { TaxSettingsCard } from './TaxSettings'

vi.mock('../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../lib/api')>()), api: { get: vi.fn(), put: vi.fn() } }))
vi.mock('../../auth/AuthProvider', () => ({
  ME_KEY: ['me'],
  useMe: () => ({ user: { id: 'u1', name: 'Arjun', role: 'OWNER' }, studio: { id: 's1', name: 'Golden Hour', stateCode: '33' }, features: {} }),
}))

afterEach(() => vi.resetAllMocks())

const GSTIN = '33AAAAA0000A1Z9' // Tamil Nadu, the same state as the studio above
const toggle = () => screen.findByRole('checkbox', { name: 'Enable tax on invoices' })
const form = () => screen.getByRole('dialog', { name: 'Add your GSTIN' })

describe('Settings → Billing & tax: Enable tax on invoices', () => {
  it('starts ON for a studio that has a GSTIN on file', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: true, gstin: GSTIN })
    renderPage(<TaxSettingsCard />)
    expect(await toggle()).toBeChecked()
    expect(screen.getByText(/Taxable value and CGST \+ SGST/)).toBeInTheDocument()
    expect(screen.getByTestId('tax-gstin-on-file')).toHaveTextContent(GSTIN)
  })

  it('starts OFF for a studio with no GSTIN', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    expect(await toggle()).not.toBeChecked()
    expect(screen.getByText('New invoices show only the total, with no tax lines.')).toBeInTheDocument()
    expect(screen.queryByTestId('tax-gstin-on-file')).toBeNull()
  })

  it('a studio with a GSTIN can switch it off and on again, and is never asked for the GSTIN', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: true, gstin: GSTIN })
    vi.mocked(api.put).mockResolvedValueOnce({ enabled: false, gstin: GSTIN }).mockResolvedValueOnce({ enabled: true, gstin: GSTIN })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/settings/tax', { enabled: false }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).not.toBeChecked())
    await userEvent.click(screen.getByRole('checkbox', { name: 'Enable tax on invoices' }))
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/settings/tax', { enabled: true }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).toBeChecked())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says that invoices already made are not changed', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    expect(await screen.findByText('Invoices you have already made are not changed.')).toBeInTheDocument()
  })

  it('turning it on with no GSTIN opens a form with just the GSTIN; saving it turns tax on in the same step', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    vi.mocked(api.put).mockResolvedValue({ enabled: true, gstin: GSTIN })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    expect(within(form()).getAllByRole('textbox')).toHaveLength(1)
    expect(api.put).not.toHaveBeenCalled()
    // The page behind the open form is hidden from the accessibility tree, so look for the toggle there too.
    expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices', hidden: true })).not.toBeChecked()

    await userEvent.type(within(form()).getByLabelText(/GSTIN/), '33aaaaa0000a1z9')
    await userEvent.click(within(form()).getByRole('button', { name: 'Save and turn tax on' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/settings/tax', { enabled: true, gstin: GSTIN }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).toBeChecked()
    expect(screen.getByTestId('tax-gstin-on-file')).toHaveTextContent(GSTIN)
  })

  it('closing the form without a GSTIN leaves tax OFF and saves nothing', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    await userEvent.type(within(form()).getByLabelText(/GSTIN/), '33AAAAA')
    await userEvent.click(within(form()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).not.toBeChecked()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('a GSTIN that is not valid shows what is wrong and is not sent', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    await userEvent.click(within(form()).getByRole('button', { name: 'Save and turn tax on' }))
    expect(await within(form()).findByText('Enter your GSTIN')).toBeInTheDocument()
    await userEvent.type(within(form()).getByLabelText(/GSTIN/), '33AAAAA0000A1Z8')
    await userEvent.click(within(form()).getByRole('button', { name: 'Save and turn tax on' }))
    expect(await within(form()).findByText(/check the last character/)).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })

  it("a GSTIN from another state than the studio's says so, and points to Studio details", async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    await userEvent.type(within(form()).getByLabelText(/GSTIN/), '29AAAAA0000A1ZY') // Karnataka
    await userEvent.click(within(form()).getByRole('button', { name: 'Save and turn tax on' }))
    expect(await within(form()).findByText(/registered in Karnataka, but your studio's state is Tamil Nadu/)).toBeInTheDocument()
    expect(within(form()).getByRole('link', { name: 'Open Studio details' })).toHaveAttribute('href', '/settings/studio')
    expect(api.put).not.toHaveBeenCalled()
  })

  it('Change saves only the GSTIN; the toggle stays as it is', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: GSTIN })
    vi.mocked(api.put).mockResolvedValue({ enabled: false, gstin: '33ABCDE1234F1Z7' })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    const change = screen.getByRole('dialog', { name: 'Change your GSTIN' })
    await userEvent.type(within(change).getByLabelText(/GSTIN/), '33ABCDE1234F1Z7')
    await userEvent.click(within(change).getByRole('button', { name: 'Save GSTIN' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/settings/tax', { gstin: '33ABCDE1234F1Z7' }))
    await waitFor(() => expect(screen.getByTestId('tax-gstin-on-file')).toHaveTextContent('33ABCDE1234F1Z7'))
    expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).not.toBeChecked()
  })
})
