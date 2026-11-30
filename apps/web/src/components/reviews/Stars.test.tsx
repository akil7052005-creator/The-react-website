import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ReviewsBoundary, StarInput, Stars } from './Stars'

describe('review stars', () => {
  it('five buttons labelled "Rate N out of 5"; click and arrow keys choose', () => {
    const onChange = vi.fn()
    const { rerender } = render(<StarInput value={0} onChange={onChange} />)
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([1, 2, 3, 4, 5].map((n) => `Rate ${n} out of 5`))
    fireEvent.click(screen.getByRole('button', { name: 'Rate 4 out of 5' }))
    expect(onChange).toHaveBeenLastCalledWith(4)
    rerender(<StarInput value={4} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Rate 4 out of 5' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(screen.getByRole('button', { name: 'Rate 4 out of 5' }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith(5)
  })

  it('read-only stars say the rating', () => {
    render(<Stars value={3} />)
    expect(screen.getByRole('img', { name: '3 out of 5 stars' })).toBeInTheDocument()
  })

  it('a failing review widget renders nothing instead of breaking the page', () => {
    const Boom = () => {
      throw new Error('boom')
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <div>
        <p>Page content</p>
        <ReviewsBoundary>
          <Boom />
        </ReviewsBoundary>
      </div>,
    )
    expect(screen.getByText('Page content')).toBeInTheDocument()
    spy.mockRestore()
  })
})
