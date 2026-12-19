import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { PublicAppReviewsDto } from '@weddyzone/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePublicAppReviews } from './reviewsApi'
import { HomeReviewsSection } from './ReviewWidgets'

vi.mock('./reviewsApi', async (orig) => ({ ...(await orig<typeof import('./reviewsApi')>()), usePublicAppReviews: vi.fn() }))

const answer = (d: PublicAppReviewsDto | null | undefined) => vi.mocked(usePublicAppReviews).mockReturnValue({ data: d } as ReturnType<typeof usePublicAppReviews>)
const one = { audience: 'visitor', studioName: 'Wedmanage', studioLogoUrl: null, customerName: 'Priya', rating: 5, text: 'Easy to use' } as const
const show = (onWrite?: () => void) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HomeReviewsSection onWrite={onWrite} />
    </QueryClientProvider>,
  )

describe('Home page reviews section', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  })

  it('no review yet: an invitation box with a Write a review button that calls onWrite', () => {
    answer({ on: true, average: null, total: 0, reviews: [] })
    const onWrite = vi.fn()
    show(onWrite)
    expect(screen.getByRole('region', { name: 'What people say' })).toBeInTheDocument()
    expect(screen.getByText('Be the first to review')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Write a review' }))
    expect(onWrite).toHaveBeenCalledTimes(1)
  })

  it('no review yet and the visitor cannot write one (signed in): nothing is shown, as before', () => {
    answer({ on: true, average: null, total: 0, reviews: [] })
    const { container } = show()
    expect(container).toBeEmptyDOMElement()
  })

  it('reviews are off: nothing is shown, even with the button wired up', () => {
    answer({ on: false, average: null, total: 0, reviews: [] })
    const { container } = show(vi.fn())
    expect(container).toBeEmptyDOMElement()
    answer(null)
    expect(show(vi.fn()).container).toBeEmptyDOMElement()
  })

  it('with reviews: the row, and a Write a review button under it for visitors only', () => {
    answer({ on: true, average: 5, total: 1, reviews: [one] })
    const onWrite = vi.fn()
    const a = show(onWrite)
    expect(screen.getByText('Easy to use')).toBeInTheDocument()
    expect(screen.queryByText('Be the first to review')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Write a review' }))
    expect(onWrite).toHaveBeenCalledTimes(1)
    a.unmount()
    show() // signed in: no button
    expect(screen.getByText('Easy to use')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull()
  })
})
