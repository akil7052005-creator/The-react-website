import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Sidebar from './Sidebar'

let planCode = 'PRO'
let flags: Record<string, boolean> = {}
vi.mock('../auth/AuthProvider', () => ({
  useMe: () => ({
    features: flags,
    studio: { name: 'Golden Hour', city: 'Chennai', plan: { code: planCode, name: 'Pro' }, creditBalance: 0, walletBalancePaise: 0, referralCode: 'GH1' },
  }),
}))
vi.mock('./face/faceApi', () => ({ useFaceSummary: () => ({ data: undefined }) }))

const GROUPS = ['Services', 'Business', 'Plans & Wallet']
/** The old Account group's four links: single rows of their own after the groups. */
const ACCOUNT_LINKS = ['My Profile', 'Help Center', 'Support Tickets', 'Settings']
const LINKS: Record<string, string[]> = {
  Services: ['Photo Selection'],
  Business: ['Booking & Quotation', 'Billing', 'Expenses', 'Reminders', 'Team members', 'Reports', 'Reviews', 'My Website'],
  'Plans & Wallet': ['All Subscriptions', 'My Subscription', 'VIP', 'Refer & Earn', 'WhatsApp Credit'],
}
const HREFS: Record<string, string> = {
  Dashboard: '/',
  'Photo Selection': '/photo-selection',
  'Booking & Quotation': '/booking-quotation',
  Billing: '/billing',
  Expenses: '/expenses',
  Reminders: '/reminders',
  'Team members': '/team-members',
  Reports: '/reports',
  Reviews: '/reviews',
  'My Website': '/my-website',
  'All Subscriptions': '/subscriptions',
  'My Subscription': '/my-subscription',
  VIP: '/all-access',
  'Refer & Earn': '/refer-and-earn',
  'WhatsApp Credit': '/whatsapp-credit',
  'My Profile': '/profile',
  'Help Center': '/help',
  'Support Tickets': '/support',
  Settings: '/settings',
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<Sidebar onNavigate={() => {}} />} />
      </Routes>
    </MemoryRouter>,
  )
}
const group = (name: string) => screen.getByRole('button', { name })
const open = () => GROUPS.filter((g) => group(g).getAttribute('aria-expanded') === 'true')
/** The links a group shows (the closed ones are hidden from the accessibility tree). */
const shown = (name: string) => {
  const panel = document.getElementById(group(name).getAttribute('aria-controls')!)!
  return within(panel).queryAllByRole('link').map((a) => a.textContent?.replace(/New|VIP$/, '').trim())
}

beforeEach(() => {
  planCode = 'PRO'
  flags = { reviews: true, quotations: true, referrals: true }
  sessionStorage.clear()
})

describe('Sidebar: Dashboard, three collapsible groups, then the account links', () => {
  it('Dashboard is one plain link to "/" (no chevron, nothing under it); the three groups are buttons', () => {
    renderAt('/')
    const dash = screen.getByRole('link', { name: 'Dashboard' })
    expect(dash).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: 'Dashboard' })).not.toBeInTheDocument()
    expect(dash.querySelector('.nav-group-caret')).toBeNull()
    expect(screen.getAllByRole('button').filter((b) => b.classList.contains('nav-group-toggle')).map((b) => b.textContent)).toEqual(GROUPS)
  })

  it('on the dashboard every group starts closed, and their links are hidden', () => {
    renderAt('/')
    expect(open()).toEqual([])
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument()
  })

  it('there is no Account group; My Profile, Help Center, Support Tickets and Settings are plain single links, in that order, right after Plans & Wallet', () => {
    renderAt('/')
    expect(screen.queryByRole('button', { name: /Account/ })).not.toBeInTheDocument()
    expect(document.getElementById('nav-group-account')).toBeNull()
    const rows = [...document.querySelectorAll('nav.nav > .nav-section')]
    const labels = rows.map((r) => r.querySelector('.nav-group-toggle > span, a.nav-main > span')?.textContent)
    expect(labels).toEqual(['Dashboard', 'Services', 'Business', 'Plans & Wallet', ...ACCOUNT_LINKS])
    for (const name of ACCOUNT_LINKS) {
      const a = screen.getByRole('link', { name: new RegExp(`^${name}`) })
      expect(a, name).toHaveAttribute('href', HREFS[name])
      expect(a).toHaveClass('nav-main')
      expect(a).not.toHaveClass('nav-sublink')
      expect(a.closest('.nav-group')).toBeNull()
      expect(a.closest('.nav-sub-wrap')).toBeNull()
      expect(a.querySelector('.nav-group-caret')).toBeNull()
      expect(a).not.toHaveAttribute('tabindex')
    }
  })

  it('the account links are always shown and clickable, whichever group is open', async () => {
    const user = userEvent.setup()
    renderAt('/')
    for (const g of [...GROUPS, 'Business']) {
      await user.click(group(g))
      for (const name of ACCOUNT_LINKS) expect(screen.getByRole('link', { name: new RegExp(`^${name}`) }), name).toBeVisible()
    }
  })

  it('opens a group to show exactly its links (and no others), and closes it again on a second click', async () => {
    const user = userEvent.setup()
    renderAt('/')
    for (const g of GROUPS) {
      await user.click(group(g))
      expect(open()).toEqual([g])
      expect(shown(g)).toEqual(LINKS[g])
    }
    await user.click(group('Plans & Wallet'))
    expect(open()).toEqual([])
    expect(screen.queryByRole('link', { name: 'All Subscriptions' })).not.toBeInTheDocument()
  })

  it('every link goes where it went before', async () => {
    const user = userEvent.setup()
    renderAt('/')
    for (const g of GROUPS) {
      await user.click(group(g))
      for (const name of LINKS[g]!) expect(screen.getByRole('link', { name: new RegExp(`^${name}`) }), name).toHaveAttribute('href', HREFS[name])
    }
    for (const name of ACCOUNT_LINKS) expect(screen.getByRole('link', { name: new RegExp(`^${name}`) }), name).toHaveAttribute('href', HREFS[name])
  })

  it('only one group is open at a time: opening one closes the other', async () => {
    const user = userEvent.setup()
    renderAt('/')
    await user.click(group('Business'))
    expect(open()).toEqual(['Business'])
    await user.click(group('Plans & Wallet'))
    expect(open()).toEqual(['Plans & Wallet'])
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All Subscriptions' })).toBeInTheDocument()
  })
})

describe('Sidebar: the group with the current page opens by itself', () => {
  it.each([
    ['/billing', 'Business'],
    ['/reminders/team', 'Business'],
    ['/booking-quotation/booking', 'Business'],
    ['/photo-selection/abc-123', 'Services'],
    ['/my-subscription', 'Plans & Wallet'],
  ])('on %s, %s is open and the page is highlighted', (path, name) => {
    renderAt(path)
    expect(open()).toEqual([name])
    const here = within(document.getElementById(group(name).getAttribute('aria-controls')!)!).getAllByRole('link').filter((a) => a.classList.contains('active'))
    expect(here).toHaveLength(1)
  })

  it('a page outside the groups (Dashboard) opens none and highlights Dashboard', () => {
    renderAt('/')
    expect(open()).toEqual([])
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveClass('active')
  })

  it('moving to a page in another group opens that group and closes the old one', async () => {
    const user = userEvent.setup()
    renderAt('/billing')
    expect(open()).toEqual(['Business'])
    await user.click(group('Plans & Wallet'))
    await user.click(screen.getByRole('link', { name: 'My Subscription' }))
    expect(open()).toEqual(['Plans & Wallet'])
    expect(screen.getByRole('link', { name: 'My Subscription' })).toHaveClass('active')
  })

  it.each([
    ['/profile', 'My Profile'],
    ['/help', 'Help Center'],
    ['/support', 'Support Tickets'],
    ['/support/abc-123', 'Support Tickets'],
    ['/settings', 'Settings'],
    ['/settings/billing', 'Settings'],
  ])('on %s the standalone link %s is highlighted (and only it); no group opens by itself', (path, name) => {
    renderAt(path)
    expect(open()).toEqual([])
    const active = screen.getAllByRole('link').filter((a) => a.classList.contains('active'))
    expect(active.map((a) => a.textContent?.replace(/New|VIP$/, '').trim())).toEqual([name])
  })

  it('opening an account page from inside a group leaves that group as it was, and the account link is highlighted', async () => {
    const user = userEvent.setup()
    renderAt('/billing')
    await user.click(screen.getByRole('link', { name: 'Settings' }))
    expect(open()).toEqual(['Business'])
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('active')
  })

  it('going to the dashboard leaves the open group as it was', async () => {
    const user = userEvent.setup()
    renderAt('/billing')
    await user.click(screen.getByRole('link', { name: 'Dashboard' }))
    expect(open()).toEqual(['Business'])
  })

  it('a closed group that holds the current page shows it (has-active) and reopens on the next visit', async () => {
    const user = userEvent.setup()
    renderAt('/billing')
    await user.click(group('Business'))
    expect(open()).toEqual([])
    expect(group('Business')).toHaveClass('has-active')
  })

  it('remembers the group left open when the page is not inside any group (a page reload on the dashboard)', async () => {
    const user = userEvent.setup()
    const first = renderAt('/')
    await user.click(group('Plans & Wallet'))
    first.unmount()
    renderAt('/')
    expect(open()).toEqual(['Plans & Wallet'])
  })
})

describe('Sidebar: access is unchanged', () => {
  it('Reviews and Refer & Earn still follow the server switches (/auth/me → features): on shows them, off hides them', async () => {
    const user = userEvent.setup()
    const on = renderAt('/billing')
    expect(shown('Business')).toContain('Reviews')
    await user.click(group('Plans & Wallet'))
    expect(shown('Plans & Wallet')).toContain('Refer & Earn')
    on.unmount()
    flags = {}
    renderAt('/billing')
    expect(shown('Business')).not.toContain('Reviews')
    await user.click(group('Plans & Wallet'))
    expect(shown('Plans & Wallet')).toEqual(['All Subscriptions', 'My Subscription', 'VIP', 'WhatsApp Credit'])
  })

  it('the VIP upsell card stays at the bottom for a studio that is not on VIP, and is gone on VIP', () => {
    const { unmount } = renderAt('/')
    expect(screen.getByText('Go All-Access')).toBeInTheDocument()
    unmount()
    planCode = 'ALL_ACCESS'
    renderAt('/')
    expect(screen.queryByText('Go All-Access')).not.toBeInTheDocument()
  })

  it('Logout stays at the very bottom of the sidebar, outside the groups and after the account links, whichever group is open', async () => {
    const user = userEvent.setup()
    renderAt('/')
    const logout = () => screen.getAllByRole('link').filter((a) => a.getAttribute('href') === '/logout')
    expect(logout()).toHaveLength(1)
    expect(logout()[0]).toBeVisible()
    expect(logout()[0]!.closest('.sidebar-foot')).not.toBeNull()
    expect(logout()[0]!.closest('nav')).toBeNull()
    await user.click(group('Plans & Wallet'))
    expect(shown('Plans & Wallet')).not.toContain('Logout')
    expect(logout()).toHaveLength(1)
    const all = [...document.querySelectorAll('.sidebar a')]
    expect(all.indexOf(logout()[0]!)).toBeGreaterThan(all.indexOf(screen.getByRole('link', { name: 'Settings' })))
    expect(logout()[0]!.textContent).toBe('Logout')
    expect(logout()[0]).toHaveClass('nav-link')
  })

  it('every main row, Logout included, uses the one main-row style (same size, weight and colour); only links under a group are smaller', () => {
    renderAt('/')
    const sidebar = document.querySelector('.sidebar')!
    const main = [...sidebar.querySelectorAll('.nav-link.nav-main')].map((el) => el.querySelector('span')?.textContent)
    expect(main).toEqual(['Dashboard', 'Services', 'Business', 'Plans & Wallet', 'My Profile', 'Help Center', 'Support Tickets', 'Settings', 'Logout'])
    // Nothing else outside the groups is a bare .nav-link with its own, different style.
    const bare = [...sidebar.querySelectorAll('.nav-link:not(.nav-main):not(.nav-sublink)')]
    expect(bare).toHaveLength(0)
  })
})
