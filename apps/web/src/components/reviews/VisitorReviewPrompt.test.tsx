import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { VISITOR_PROMPT_AFTER_MS, VISITOR_PROMPT_KEY, VisitorReviewPrompt, visitorAlreadyAsked } from './VisitorReviewPrompt'

vi.mock('../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../lib/api')>()), api: { post: vi.fn() } }))

const show = (enabled = true) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <VisitorReviewPrompt enabled={enabled} />
    </QueryClientProvider>,
  )
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const card = () => screen.queryByRole('complementary', { name: 'Enjoying the site?' })

describe('visitor review prompt (Home page, once per browser)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.localStorage.clear()
    vi.mocked(api.post).mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('is quiet for the first 3 minutes, then appears, and remembers it was shown', () => {
    show()
    wait(VISITOR_PROMPT_AFTER_MS - 1000)
    expect(card()).toBeNull()
    wait(2000)
    expect(card()).toBeInTheDocument()
    expect(visitorAlreadyAsked()).toBe(true)
    expect(window.localStorage.getItem(VISITOR_PROMPT_KEY)).not.toBeNull()
  })

  it('is not a blocking pop-up: no dialog, no focus taken', () => {
    show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(card()!.contains(document.activeElement)).toBe(false)
  })

  it('closing with ✕ is the answer: it never comes back in this browser, even on a later visit', () => {
    const first = show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(card()).toBeNull()
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
    first.unmount()
    show() // a later visit
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
  })

  it('"No thanks" and Esc count the same', () => {
    const a = show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }))
    expect(card()).toBeNull()
    a.unmount()
    window.localStorage.clear()
    show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    fireEvent.keyDown(card()!, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(visitorAlreadyAsked()).toBe(true)
  })

  it('a visitor who ignores it is not asked again either: leaving the page and coming back shows nothing', () => {
    const a = show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    expect(card()).toBeInTheDocument()
    a.unmount() // left the page without answering
    show()
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
  })

  it('leaving before 3 minutes asks nothing, and the clock starts again next visit', () => {
    const a = show()
    wait(VISITOR_PROMPT_AFTER_MS - 5000)
    a.unmount()
    expect(visitorAlreadyAsked()).toBe(false)
    show()
    wait(VISITOR_PROMPT_AFTER_MS - 5000)
    expect(card()).toBeNull()
  })

  it('does nothing when it is switched off (Reviews off, or signed in)', () => {
    show(false)
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
    expect(visitorAlreadyAsked()).toBe(false)
  })

  it('only time with the page in view counts', () => {
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    show()
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
    vis.mockReturnValue('visible')
    wait(VISITOR_PROMPT_AFTER_MS - 5000)
    expect(card()).toBeNull()
    wait(10_000)
    expect(card()).toBeInTheDocument()
  })

  it('a browser that will not keep the flag is never asked (so nobody is asked twice)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    show()
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    show()
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
  })

  it('checks the form before sending, then sends rating, name and text and says thank you', async () => {
    vi.mocked(api.post).mockResolvedValue({ ok: true })
    show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }))
    expect(screen.getByText('Choose a rating')).toBeInTheDocument()
    expect(screen.getByText('Enter your name')).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Priya  Raman ' } })
    fireEvent.change(screen.getByLabelText('Your review (optional)'), { target: { value: 'Easy to use' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }))
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(api.post).toHaveBeenCalledWith('/public/app-reviews', { name: 'Priya Raman', rating: 5, text: 'Easy to use' })
    expect(await screen.findByText('Thank you!')).toBeInTheDocument()

    // It closes by itself, and stays closed.
    wait(8000)
    await waitFor(() => expect(card()).toBeNull())
    expect(screen.queryByText('Thank you!')).toBeNull()
  })

  it('a bot that fills the hidden field is passed on to the server as it is (the server ignores it)', async () => {
    vi.mocked(api.post).mockResolvedValue({ ok: true })
    show()
    wait(VISITOR_PROMPT_AFTER_MS + 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Rate 4 out of 5' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Bot' } })
    fireEvent.change(document.getElementById('rv-visit-site')!, { target: { value: 'http://spam.example' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }))
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.post).mock.calls[0]![1]).toMatchObject({ website: 'http://spam.example' })
  })
})

describe('Write a review button (opens the same card at once)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.localStorage.clear()
    vi.mocked(api.post).mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // `press(n)` is the nth press of the button.
  const mount = (enabled = true) => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const ui = (n: number) => (
      <QueryClientProvider client={client}>
        <VisitorReviewPrompt enabled={enabled} openRequest={n} />
      </QueryClientProvider>
    )
    const r = render(ui(0))
    return { press: (n: number) => r.rerender(ui(n)) }
  }

  it('opens the card straight away, with the keyboard on the first star', () => {
    const { press } = mount()
    expect(card()).toBeNull()
    press(1)
    expect(card()).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rate 1 out of 5' }))
  })

  it('counts as the answer: the 3-minute card does not come on top of it, or after it', () => {
    const { press } = mount()
    press(1)
    expect(visitorAlreadyAsked()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    wait(10 * VISITOR_PROMPT_AFTER_MS)
    expect(card()).toBeNull()
  })

  it('opens again on every press, even in a browser that was already asked', () => {
    window.localStorage.setItem(VISITOR_PROMPT_KEY, 'earlier')
    const { press } = mount()
    press(1)
    expect(card()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }))
    expect(card()).toBeNull()
    press(2)
    expect(card()).toBeInTheDocument()
  })

  it('sends the review the same way as the 3-minute card', async () => {
    vi.mocked(api.post).mockResolvedValue({ ok: true })
    const { press } = mount()
    press(1)
    fireEvent.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Meena' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }))
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/app-reviews', { name: 'Meena', rating: 5 }))
    expect(await screen.findByText('Thank you!')).toBeInTheDocument()
  })

  it('does nothing when reviews are off or a studio is signed in (enabled is false)', () => {
    const { press } = mount(false)
    press(1)
    expect(card()).toBeNull()
    expect(visitorAlreadyAsked()).toBe(false)
  })
})
