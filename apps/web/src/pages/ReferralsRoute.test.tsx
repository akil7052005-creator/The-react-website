import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReferralsRoute } from './ReferralsRoute'
import { navSections } from '../nav'

let features: Record<string, boolean> = {}
vi.mock('../auth/AuthProvider', () => ({ useMe: () => ({ features }) }))

function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/refer-and-earn']}>
      <Routes>
        <Route path="/" element={<p>Dashboard</p>} />
        <Route path="/refer-and-earn" element={<ReferralsRoute><p>Refer page</p></ReferralsRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Refer & Earn is off unless the server says it is on', () => {
  beforeEach(() => {
    features = {}
  })

  it('sends an old link to the dashboard when the switch is off', () => {
    renderAt()
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.queryByText('Refer page')).not.toBeInTheDocument()
  })

  it('shows the page when the switch is on', () => {
    features = { referrals: true }
    renderAt()
    expect(screen.getByText('Refer page')).toBeInTheDocument()
  })

  it('has its menu item behind the same switch', () => {
    const item = navSections.flatMap((s) => s.items).find((i) => i.to === '/refer-and-earn')
    expect(item?.serverFlag).toBe('referrals')
  })
})
