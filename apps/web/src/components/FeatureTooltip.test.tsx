import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeatureTooltip } from './FeatureTooltip'

const feature = { title: 'Billing', summary: 'Invoices and payments in one place.' }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const hover = (el: Element, ms: number) => {
  fireEvent.mouseEnter(el)
  act(() => void vi.advanceTimersByTime(ms))
}

describe('FeatureTooltip', () => {
  it('opens in place after its delay (the normal card) and closes when the mouse leaves', () => {
    render(
      <FeatureTooltip feature={feature} position="right" delay={100}>
        <a href="/billing">Billing</a>
      </FeatureTooltip>,
    )
    const link = screen.getByRole('link')
    hover(link.parentElement!, 99)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.getByRole('tooltip')).toHaveClass('pos-right')
    fireEvent.mouseLeave(link.parentElement!)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('a fixed card (the sidebar\'s) sits on the screen, beside the link, and only opens when the mouse rests on it', () => {
    render(
      <FeatureTooltip feature={feature} position="right" delay={400} fixed>
        <a href="/billing">Billing</a>
      </FeatureTooltip>,
    )
    const wrap = screen.getByRole('link').parentElement!
    // Only passing over: the mouse is gone before the delay, nothing opens.
    hover(wrap, 200)
    fireEvent.mouseLeave(wrap)
    act(() => void vi.advanceTimersByTime(500))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // Resting on it: the card opens, as a fixed (not in-flow, not clipped by a scrolling menu) card, not a pos-* card.
    hover(wrap, 400)
    const card = screen.getByRole('tooltip')
    expect(card).toHaveClass('is-fixed')
    expect(card).not.toHaveClass('pos-right')
    expect(card.style.left).not.toBe('')
    expect(card.style.top).not.toBe('')
  })

  it('a fixed card closes when the page or the menu scrolls, and does not open on a phone or tablet', () => {
    const { unmount } = render(
      <FeatureTooltip feature={feature} delay={0} fixed>
        <a href="/billing">Billing</a>
      </FeatureTooltip>,
    )
    hover(screen.getByRole('link').parentElement!, 0)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.scroll(window)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    unmount()

    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 1024px'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }))
    render(
      <FeatureTooltip feature={feature} delay={0} fixed>
        <a href="/billing">Billing</a>
      </FeatureTooltip>,
    )
    hover(screen.getByRole('link').parentElement!, 0)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})
