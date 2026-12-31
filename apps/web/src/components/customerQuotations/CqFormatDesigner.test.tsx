import { CQ_COLOUR_THEMES, CQ_DEFAULT_FORMAT, type CqDefaultsDto, type CqFormatConfig, type CqFormatDto } from '@weddyzone/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../../lib/api'
import { renderPage } from '../../test/render'
import { CqFormatDesigner } from './CqFormatDesigner'

vi.mock('../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../lib/api')>()), api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
vi.mock('./renderQuote', () => ({ renderQuoteJpeg: vi.fn() }))

afterEach(() => vi.resetAllMocks())

const DEFAULTS: CqDefaultsDto = {
  studioName: 'Golden Hour Studios',
  hasLogo: false,
  branding: { brandColour: '#0C447C', tagline: 'Capturing your special moments' } as CqDefaultsDto['branding'],
  contact: { name: 'Arjun Mehta', role: 'Owner', phone: '+919876543210', email: 'hello@goldenhour.studio', website: 'goldenhour.studio' },
  formats: [],
}
const fmt = (id: string, name: string, config: Partial<CqFormatConfig> = {}, isDefault = false): CqFormatDto => ({ id, name, isDefault, config: { ...CQ_DEFAULT_FORMAT, ...config }, updatedAt: '2026-12-30T00:00:00.000Z' })

function serve(formats: CqFormatDto[]) {
  vi.mocked(api.get).mockImplementation(async (url: string) => (url.endsWith('/formats') ? formats : DEFAULTS) as never)
}
const html = () => screen.getByTitle('Quotation preview').getAttribute('srcdoc') ?? ''
const save = () => screen.getByRole('button', { name: /Save (template|changes)/ })

describe('Quotations → Customize format', () => {
  it('opens on the default template, with Save off until something changes', async () => {
    serve([fmt('f1', 'Wine premium', { labels: { description: 'Services' } }, true), fmt('f2', 'Plain')])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    expect(await screen.findByLabelText('Template name')).toHaveValue('Wine premium')
    expect(screen.getByLabelText('Template')).toHaveValue('f1')
    expect(screen.getByLabelText('Title: Descriptions column')).toHaveValue('Services')
    expect(save()).toBeDisabled()
    // The sample quotation is drawn with the studio's own name and the template's own wording.
    expect(html()).toContain('Golden Hour Studios')
    expect(html()).toContain('SERVICES')
  })

  it('Classic is built in: read-only, with a note and nothing to save', async () => {
    serve([fmt('f1', 'Wine premium', {}, true)])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await userEvent.selectOptions(await screen.findByLabelText('Template'), 'classic')
    expect(screen.getByText(/This is the original design/)).toBeInTheDocument()
    expect(screen.getByLabelText('Title: Total')).toBeDisabled()
    expect(screen.getByRole('button', { name: /Use the Wine colours/ }).closest('fieldset')).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Save (template|changes|as new)/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Delete template/ })).toBeNull()
  })

  it('a theme, a heading, the order and a hidden part are saved together on the same template', async () => {
    serve([fmt('f1', 'Wine premium', {}, true)])
    vi.mocked(api.put).mockImplementation(async (_u: string, body: unknown) => ({ ...fmt('f1', 'Wine premium', {}, true), config: (body as { config: CqFormatConfig }).config }) as never)
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')

    await userEvent.click(screen.getByRole('button', { name: 'Use the Wine colours' }))
    await userEvent.type(screen.getByLabelText('Title: Items to be delivered'), 'Deliverables')
    await userEvent.click(screen.getByRole('button', { name: 'Move Descriptions up' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show Contact footer' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Quantity column/ }))

    // The preview follows every change before anything is saved.
    expect(html()).toContain('Deliverables')
    expect(html()).not.toContain('QUANTITY')
    expect(api.put).not.toHaveBeenCalled()

    await userEvent.click(save())
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    const [url, body] = vi.mocked(api.put).mock.calls[0] as [string, { name: string; config: CqFormatConfig }]
    expect(url).toBe('/customer-quotations/formats/f1')
    expect(body.name).toBe('Wine premium')
    const wine = CQ_COLOUR_THEMES.find((t) => t.name === 'Wine')!
    expect(body.config.colours).toEqual(wine.colours)
    expect(body.config.labels).toEqual({ items: 'Deliverables' })
    expect(body.config.order).toEqual(['title', 'table', 'details', 'bottom'])
    expect(body.config.hidden).toEqual(['footer'])
    expect(body.config.showQuantity).toBe(false)
    expect(await screen.findByText(/Template “Wine premium” saved/)).toBeInTheDocument()
  })

  it('a colour typed as a code is used once it is complete, and Auto clears it', async () => {
    serve([fmt('f1', 'Plain', {}, true)])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    const code = await screen.findByLabelText('Main colour: code')
    await userEvent.type(code, '#112233')
    expect(code).toHaveValue('#112233')
    expect(html().toLowerCase()).toContain('#112233')
    await userEvent.click(screen.getByRole('button', { name: 'Main colour: back to automatic' }))
    expect(code).toHaveValue('')
    expect(html().toLowerCase()).not.toContain('#112233')
  })

  it('warns when the main colour is too light for the white text on it', async () => {
    serve([fmt('f1', 'Plain', {}, true)])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    expect(screen.queryByText(/too light for the white text/)).toBeNull()
    await userEvent.type(await screen.findByLabelText('Main colour: code'), '#F5F5A0')
    expect(await screen.findByText(/too light for the white text/)).toBeInTheDocument()
  })

  it('New template makes a copy of what is on screen and saves it as a new one, as the default if asked', async () => {
    serve([fmt('f1', 'Wine premium', { labels: { total: 'GRAND TOTAL' } }, true)])
    vi.mocked(api.post).mockImplementation(async (_u: string, body: unknown) => ({ ...fmt('f9', (body as { name: string }).name), config: (body as { config: CqFormatConfig }).config }) as never)
    vi.mocked(api.put).mockResolvedValue({} as never)
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    await userEvent.click(screen.getByRole('button', { name: /New template/ }))
    const name = screen.getByLabelText('Template name')
    expect(name).toHaveValue('Template 2')
    expect(screen.getByLabelText('Title: Total')).toHaveValue('GRAND TOTAL')
    await userEvent.clear(name)
    await userEvent.type(name, 'Reception')
    await userEvent.click(screen.getByRole('checkbox', { name: /Use this template for new quotations/ }))
    await userEvent.click(save())
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    const [url, body] = vi.mocked(api.post).mock.calls[0] as [string, { name: string; config: CqFormatConfig }]
    expect(url).toBe('/customer-quotations/formats')
    expect(body.name).toBe('Reception')
    expect(body.config.labels).toEqual({ total: 'GRAND TOTAL' })
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/customer-quotations/formats/default', { formatId: 'f9' }))
  })

  it('a name that is already used is shown on the Name box, and nothing is saved', async () => {
    serve([fmt('f1', 'Wine premium', {}, true)])
    vi.mocked(api.post).mockRejectedValue(new ApiError(409, 'CONFLICT', 'You already have a template with this name', { name: 'You already have a template with this name' }))
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    await userEvent.click(screen.getByRole('button', { name: /New template/ }))
    const name = screen.getByLabelText('Template name')
    await userEvent.clear(name)
    await userEvent.type(name, 'wine PREMIUM')
    await userEvent.click(save())
    expect(await screen.findByText('You already have a template with this name')).toBeInTheDocument()
    expect(name).toHaveAttribute('aria-invalid', 'true')
    // Typing a different name clears the message.
    await userEvent.type(name, ' 2')
    expect(screen.queryByText('You already have a template with this name')).toBeNull()
  })

  it('with no templates yet it opens a blank new one; looking at Classic and back does not ask, but a change does', async () => {
    serve([])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    expect(await screen.findByLabelText('Template name')).toHaveValue('My template')
    expect(save()).toBeEnabled()
    await userEvent.selectOptions(screen.getByLabelText('Template'), 'classic')
    expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull()
    expect(screen.getByText(/This is the original design/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /New template/ }))
    await userEvent.type(screen.getByLabelText('Title: Total'), 'SUM')
    await userEvent.selectOptions(screen.getByLabelText('Template'), 'classic')
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
  })

  it('an open template is renamed by Save changes, but Save as new template keeps it and adds another', async () => {
    serve([fmt('f1', 'Wine premium', { labels: { total: 'GRAND TOTAL' } }, true), fmt('f2', 'Plain')])
    vi.mocked(api.put).mockImplementation(async (_u: string, body: unknown) => ({ ...fmt('f1', (body as { name: string }).name), config: (body as { config: CqFormatConfig }).config }) as never)
    vi.mocked(api.post).mockImplementation(async (_u: string, body: unknown) => ({ ...fmt('f9', (body as { name: string }).name), config: (body as { config: CqFormatConfig }).config }) as never)
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    const name = await screen.findByLabelText('Template name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Emerald')
    // Typing a new name over a saved template says what Save changes would do.
    expect(screen.getByTestId('cqd-rename-hint')).toHaveTextContent('This renames “Wine premium”')
    await userEvent.click(screen.getByRole('button', { name: /Save as new template/ }))
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(api.put).not.toHaveBeenCalled() // the open template is untouched, and the copy is not the default too
    const [url, body] = vi.mocked(api.post).mock.calls[0] as [string, { name: string; config: CqFormatConfig }]
    expect(url).toBe('/customer-quotations/formats')
    expect(body.name).toBe('Emerald')
    expect(body.config.labels).toEqual({ total: 'GRAND TOTAL' })
    expect(await screen.findByText(/Saved as a new template “Emerald”/)).toBeInTheDocument()
  })

  it('Save as new template with the same name makes a free one (“… copy”) instead of failing', async () => {
    serve([fmt('f1', 'Wine premium', {}, true)])
    vi.mocked(api.post).mockImplementation(async (_u: string, body: unknown) => fmt('f9', (body as { name: string }).name))
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    await userEvent.click(screen.getByRole('button', { name: /Save as new template/ }))
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect((vi.mocked(api.post).mock.calls[0] as [string, { name: string }])[1].name).toBe('Wine premium copy')
  })

  it('a studio keeps at most 3 templates: the count shows, and at 3 nothing new can be added', async () => {
    serve([fmt('f1', 'One', {}, true), fmt('f2', 'Two')])
    const { unmount } = renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    expect(screen.getByTestId('cqd-count')).toHaveTextContent('2 of 3 templates')
    expect(screen.getByRole('button', { name: /Save as new template/ })).toBeEnabled()
    unmount()

    serve([fmt('f1', 'One', {}, true), fmt('f2', 'Two'), fmt('f3', 'Three')])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    expect(screen.getByTestId('cqd-count')).toHaveTextContent('3 of 3 templates · delete one to add another')
    expect(screen.getByRole('button', { name: /Save as new template/ })).toBeDisabled()
    // New template says why it cannot, and stays on the open template.
    await userEvent.click(screen.getByRole('button', { name: /New template/ }))
    expect(screen.getByLabelText('Template')).toHaveValue('f1')
    // Saving changes to an open one is still fine.
    await userEvent.type(screen.getByLabelText('Title: Total'), 'Sum')
    expect(save()).toBeEnabled()
  })

  it('opened from the quotation form to add one: a new template (a copy of the picked one), nothing is replaced, and the form is told which was saved', async () => {
    serve([fmt('f1', 'Wine premium', { labels: { total: 'GRAND TOTAL' } }, true), fmt('f2', 'Plain')])
    vi.mocked(api.post).mockImplementation(async (_u: string, body: unknown) => ({ ...fmt('f9', (body as { name: string }).name), config: (body as { config: CqFormatConfig }).config }) as never)
    const onSaved = vi.fn()
    renderPage(<CqFormatDesigner onClose={() => undefined} startNew={{ fromId: 'f1' }} onSaved={onSaved} />)
    expect(await screen.findByLabelText('Template name')).toHaveValue('Template 3')
    expect(screen.getByLabelText('Template')).toHaveValue('new')
    expect(screen.getByLabelText('Title: Total')).toHaveValue('GRAND TOTAL')
    // An untouched new template can be saved as it is; it is created, never put over another.
    await userEvent.click(save())
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(api.put).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'f9', name: 'Template 3' }))
  })

  it('opened to add one from Classic (nothing picked): the new template starts as the original design', async () => {
    serve([fmt('f1', 'Wine premium', { labels: { total: 'GRAND TOTAL' } }, true)])
    renderPage(<CqFormatDesigner onClose={() => undefined} startNew={{}} />)
    expect(await screen.findByLabelText('Template name')).toHaveValue('Template 2')
    expect(screen.getByLabelText('Title: Total')).toHaveValue('')
  })

  it('leaving a template with unsaved changes asks first', async () => {
    serve([fmt('f1', 'Wine premium', {}, true), fmt('f2', 'Plain')])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await userEvent.type(await screen.findByLabelText('Title: Total'), 'SUM')
    await userEvent.selectOptions(screen.getByLabelText('Template'), 'f2')
    const ask = await screen.findByRole('dialog', { name: 'Leave without saving?' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(screen.getByLabelText('Template name')).toHaveValue('Plain'))
    expect(screen.getByLabelText('Title: Total')).toHaveValue('')
  })

  it('Delete asks first, then removes the template and moves to another', async () => {
    serve([fmt('f1', 'Wine premium', {}, true), fmt('f2', 'Plain')])
    vi.mocked(api.delete).mockResolvedValue(undefined as never)
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await userEvent.click(await screen.findByRole('button', { name: /Delete template/ }))
    const ask = await screen.findByRole('dialog', { name: /Delete “Wine premium”/ })
    expect(api.delete).not.toHaveBeenCalled()
    await userEvent.click(within(ask).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/customer-quotations/formats/f1'))
  })

  it('shows one event or two in the preview', async () => {
    serve([fmt('f1', 'Plain', {}, true)])
    renderPage(<CqFormatDesigner onClose={() => undefined} />)
    await screen.findByLabelText('Template name')
    expect(html()).not.toContain('Engagement')
    await userEvent.click(screen.getByRole('button', { name: 'Two events' }))
    expect(html()).toContain('Engagement')
    expect(html()).toContain('Wedding')
  })
})
