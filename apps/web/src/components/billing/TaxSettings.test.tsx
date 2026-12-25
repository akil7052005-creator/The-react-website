import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { renderPage } from '../../test/render'
import { TaxSettingsCard } from './TaxSettings'

vi.mock('../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../lib/api')>()), api: { get: vi.fn(), put: vi.fn() } }))

afterEach(() => vi.resetAllMocks())

const toggle = () => screen.findByRole('checkbox', { name: 'Enable tax on invoices' })

describe('Settings → Billing & tax: Enable tax on invoices', () => {
  it('starts ON for a studio that has a GSTIN on file', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: true, gstin: '33AAACP0165G1ZT' })
    renderPage(<TaxSettingsCard />)
    expect(await toggle()).toBeChecked()
    expect(screen.getByText(/Taxable value and CGST \+ SGST/)).toBeInTheDocument()
  })

  it('starts OFF for a studio with no GSTIN', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    expect(await toggle()).not.toBeChecked()
    expect(screen.getByText('New invoices show only the total, with no tax lines.')).toBeInTheDocument()
  })

  it('a studio with a GSTIN can switch it off and on again', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: true, gstin: '33AAACP0165G1ZT' })
    vi.mocked(api.put).mockResolvedValueOnce({ enabled: false, gstin: '33AAACP0165G1ZT' }).mockResolvedValueOnce({ enabled: true, gstin: '33AAACP0165G1ZT' })
    renderPage(<TaxSettingsCard />)
    await userEvent.click(await toggle())
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/settings/tax', { enabled: false }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).not.toBeChecked())
    await userEvent.click(screen.getByRole('checkbox', { name: 'Enable tax on invoices' }))
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/settings/tax', { enabled: true }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable tax on invoices' })).toBeChecked())
  })

  it('says that invoices already made are not changed', async () => {
    vi.mocked(api.get).mockResolvedValue({ enabled: false, gstin: null })
    renderPage(<TaxSettingsCard />)
    expect(await screen.findByText('Invoices you have already made are not changed.')).toBeInTheDocument()
  })
})
