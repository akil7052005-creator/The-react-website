import { useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { navSections, type NavItem } from '../nav'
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

const groupKey = (item: NavItem) => `wz.nav.${item.featureKey}.open`
/** The open / closed state this session (sessionStorage can be blocked: then it just isn't remembered). */
function readOpen(item: NavItem): boolean | null {
  try {
    const v = sessionStorage.getItem(groupKey(item))
    return v === null ? null : v === '1'
  } catch {
    return null
  }
}
function writeOpen(item: NavItem, open: boolean) {
  try {
    sessionStorage.setItem(groupKey(item), open ? '1' : '0')
  } catch {
    /* not remembered */
  }
}

/**
 * A collapsible item (Reminders ▸). Closed by default; clicking only opens / closes it (no navigation).
 * Opens by itself on one of its pages, and remembers open / closed for the session.
 */
function NavGroup({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const { pathname } = useLocation()
  const inside = pathname === item.to || pathname.startsWith(`${item.to}/`)
  const [open, setOpen] = useState(() => inside || (readOpen(item) ?? false))
  // Arriving on one of its pages opens it (adjusted during render, not in an effect).
  const [wasInside, setWasInside] = useState(inside)
  if (inside !== wasInside) {
    setWasInside(inside)
    if (inside && !open) setOpen(true)
  }
  const toggle = () => {
    writeOpen(item, !open)
    setOpen(!open)
  }
  const id = `nav-group-${item.featureKey}`
  return (
    <div className={`nav-group${open ? ' open' : ''}`}>
      <button type="button" className={`nav-link nav-group-toggle${inside ? ' has-active' : ''}`} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <i className={`bi bi-${item.icon}`} />
        <span>{item.label}</span>
        <i className="bi bi-chevron-right nav-group-caret" aria-hidden="true" />
      </button>
      <div id={id} className="nav-sub-wrap" aria-hidden={!open}>
        <div className="nav-sub">
          {item.children?.map((c) => (
            <NavLink key={c.to} to={c.to} className="nav-link nav-sublink" onClick={onNavigate} tabIndex={open ? undefined : -1}>
              <i className={`bi bi-${c.icon}`} />
              <span>{c.label}</span>
            </NavLink>
          ))}
        </div>
      </div>
    </div>
  )
}

function Sidebar({ onNavigate }: { onNavigate: () => void }) {
  const me = useMe()
  const { studio } = me
  const features = liveFeatureInfo(me)
  // Face Recognition is VIP-only, except on a live Free trial (the server says so): then the "VIP" tag would mislead.
  const faceOpen = useFaceSummary(me.features.faceRecognitionLive === true && studio.plan.code !== 'ALL_ACCESS').data?.canEnable === true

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
        {navSections.map((section) => (
          <div className="nav-section" key={section.label}>
            <p className="nav-label">{section.label}</p>
            {section.items.map((item) => {
              if (item.serverFlag && !me.features[item.serverFlag]) return null
              if (item.hiddenByServerFlag && me.features[item.hiddenByServerFlag]) return null
              if (item.children) return <NavGroup key={item.to} item={item} onNavigate={onNavigate} />
              const feat = features[item.featureKey]
              const link = (
                <NavLink to={item.to} end={item.to === '/'} className="nav-link" onClick={onNavigate}>
                  <i className={`bi bi-${item.icon}`} />
                  <span>{item.label}</span>
                  {item.badge && <span className="nav-badge">{item.badge}</span>}
                  {item.vipBadge && studio.plan.code !== 'ALL_ACCESS' && !faceOpen && <span className="nav-badge">VIP</span>}
                </NavLink>
              )

              return feat ? (
                <FeatureTooltip key={item.to} feature={feat} position="right" width={310} delay={100}>
                  {link}
                </FeatureTooltip>
              ) : (
                <div key={item.to}>{link}</div>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        {studio.plan.code !== 'ALL_ACCESS' && (
          <FeatureTooltip feature={features.allAccess} position="right" width={320} delay={100}>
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

        <NavLink to="/logout" className="nav-link" onClick={onNavigate}>
          <i className="bi bi-box-arrow-left" />
          <span>Logout</span>
        </NavLink>
      </div>
    </aside>
  )
}

export default Sidebar
