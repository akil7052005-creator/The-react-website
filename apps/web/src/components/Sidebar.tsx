import { useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { navAccountLinks, navDashboard, navSections, type NavItem } from '../nav'
import FeatureTooltip from './FeatureTooltip'
import { useMe } from '../auth/AuthProvider'
import { liveFeatureInfo } from '../lib/liveFeatures'
import { BrandMark } from './BrandMark'
import { useFaceSummary } from './face/faceApi'

/** The small plan tag under the logo: the plan's name (what an admin sets in Plans); long names keep their first word. */
const planTag = (plan: { code: string; name: string }) => {
  if (plan.code === 'ALL_ACCESS') return 'VIP'
  const name = plan.name.trim().toUpperCase()
  return name.length <= 12 ? name : (name.split(/\s+/)[0] ?? name)
}

/** Is the current address this page, or a page under it? "/" is only the dashboard itself. */
const isInside = (pathname: string, to: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`))

/** A link's hover card opens only when the mouse rests on it, not while it is just passing over the menu. */
const SIDEBAR_CARD_DELAY = 400

const OPEN_STORAGE = 'wz.nav.open'
/** The group left open earlier this session (sessionStorage can be blocked: then it just isn't remembered). */
function readOpen(): string | null {
  try {
    return sessionStorage.getItem(OPEN_STORAGE) || null
  } catch {
    return null
  }
}
function writeOpen(key: string | null) {
  try {
    if (key) sessionStorage.setItem(OPEN_STORAGE, key)
    else sessionStorage.removeItem(OPEN_STORAGE)
  } catch {
    /* not remembered */
  }
}

function Sidebar({ onNavigate }: { onNavigate: () => void }) {
  const me = useMe()
  const { studio } = me
  const { pathname } = useLocation()
  const features = liveFeatureInfo(me)
  // Face Recognition is VIP-only, except on a live Free trial (the server says so): then the "VIP" tag would mislead.
  const faceOpen = useFaceSummary(me.features.faceRecognitionLive === true && studio.plan.code !== 'ALL_ACCESS').data?.canEnable === true

  // The links this studio can see in each group (the same switches as before); a group with none is left out.
  const shown = (item: NavItem) => !(item.serverFlag && !me.features[item.serverFlag]) && !(item.hiddenByServerFlag && me.features[item.hiddenByServerFlag])
  const groups = navSections.map((g) => ({ ...g, items: g.items.filter(shown) })).filter((g) => g.items.length > 0)

  // Only one group is open at a time. The group holding the current page opens on load and on every move to one of
  // its pages (adjusted while rendering, not in an effect); on a page outside the groups (Dashboard) nothing changes.
  const current = groups.find((g) => g.items.some((i) => isInside(pathname, i.to)))?.key ?? null
  const [open, setOpen] = useState<string | null>(() => {
    const kept = readOpen()
    return current ?? (groups.some((g) => g.key === kept) ? kept : null)
  })
  const [seenPath, setSeenPath] = useState(pathname)
  if (pathname !== seenPath) {
    setSeenPath(pathname)
    if (current && current !== open) setOpen(current)
  }
  const toggle = (key: string) => {
    const next = open === key ? null : key
    writeOpen(next)
    setOpen(next)
  }

  /** One link (with its feature tooltip and badges). Links inside a closed group can't be tabbed to. */
  const link = (item: NavItem, sub: boolean, focusable = true) => {
    const feat = features[item.featureKey]
    const a = (
      <NavLink to={item.to} end={item.to === '/'} className={`nav-link ${sub ? 'nav-sublink' : 'nav-main'}`} onClick={onNavigate} tabIndex={focusable ? undefined : -1}>
        <i className={`bi bi-${item.icon}`} />
        <span>{item.label}</span>
        {item.badge && <span className="nav-badge">{item.badge}</span>}
        {item.vipBadge && studio.plan.code !== 'ALL_ACCESS' && !faceOpen && <span className="nav-badge">VIP</span>}
      </NavLink>
    )
    return feat ? (
      <FeatureTooltip key={item.to} feature={feat} position="right" width={310} delay={SIDEBAR_CARD_DELAY} fixed>
        {a}
      </FeatureTooltip>
    ) : (
      <div key={item.to}>{a}</div>
    )
  }

  return (
    <aside className="sidebar">
      <Link to="/" className="brand" onClick={onNavigate}>
        <span className="brand-mark">
          <BrandMark />
        </span>
        <div className="brand-info">
          <span className="brand-name">Wedmanage</span>
          <span className="brand-sub">Studio OS</span>
        </div>
        <span className="brand-pro-tag">{planTag(studio.plan)}</span>
      </Link>

      <nav className="nav">
        {/* Dashboard: one row, straight to the dashboard. */}
        <div className="nav-section nav-acc">{link(navDashboard, false)}</div>
        {groups.map((g) => {
          const isOpen = open === g.key
          const id = `nav-group-${g.key}`
          return (
            <div className={`nav-section nav-acc nav-group${isOpen ? ' open' : ''}`} key={g.key}>
              <button type="button" className={`nav-link nav-main nav-group-toggle${current === g.key ? ' has-active' : ''}`} aria-expanded={isOpen} aria-controls={id} onClick={() => toggle(g.key)}>
                <i className={`bi bi-${g.icon}`} aria-hidden="true" />
                <span>{g.label}</span>
                <i className="bi bi-chevron-right nav-group-caret" aria-hidden="true" />
              </button>
              <div id={id} className="nav-sub-wrap" aria-hidden={!isOpen}>
                <div className="nav-sub">{g.items.map((item) => link(item, true, isOpen))}</div>
              </div>
            </div>
          )
        })}
        {/* My Profile, Help Center, Support Tickets and Settings: one row each, straight to the page, like Dashboard. */}
        {navAccountLinks.filter(shown).map((item) => (
          <div className="nav-section nav-acc" key={item.to}>
            {link(item, false)}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        {studio.plan.code !== 'ALL_ACCESS' && (
          <FeatureTooltip feature={features.allAccess} position="right" width={320} delay={SIDEBAR_CARD_DELAY} fixed>
            <Link to="/all-access" className="upsell" onClick={onNavigate}>
              <i className="bi bi-stars" />
              <div>
                <strong>Go All-Access</strong>
                <span>Every feature, zero limits</span>
              </div>
              <span className="upsell-badge">VIP</span>
            </Link>
          </FeatureTooltip>
        )}

        {/* Logout stays at the very bottom, outside the groups, on every page. */}
        <NavLink to="/logout" className="nav-link nav-main" onClick={onNavigate}>
          <i className="bi bi-box-arrow-left" />
          <span>Logout</span>
        </NavLink>
      </div>
    </aside>
  )
}

export default Sidebar
