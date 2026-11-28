import { useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { navSections, type NavItem } from '../nav'
import FeatureTooltip from './FeatureTooltip'
import { useMe } from '../auth/AuthProvider'
import { liveFeatureInfo } from '../lib/liveFeatures'

const planTag: Record<string, string> = { STARTER: 'STARTER', PRO: 'PRO', STUDIO: 'STUDIO', ALL_ACCESS: 'VIP' }

/** A collapsible item (Reminders ▾): open while one of its pages is showing, or when clicked. */
function NavGroup({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const { pathname } = useLocation()
  const inside = pathname === item.to || pathname.startsWith(`${item.to}/`)
  const [open, setOpen] = useState(inside)
  const shown = open || inside
  const id = `nav-group-${item.featureKey}`
  return (
    <div className="nav-group">
      <button type="button" className={`nav-link nav-group-toggle${inside ? ' has-active' : ''}`} aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!shown)}>
        <i className={`bi bi-${item.icon}`} />
        <span>{item.label}</span>
        <i className={`bi bi-chevron-${shown ? 'up' : 'down'} nav-group-caret`} aria-hidden="true" />
      </button>
      <div id={id} className="nav-sub" hidden={!shown}>
        {item.children?.map((c) => (
          <NavLink key={c.to} to={c.to} className="nav-link nav-sublink" onClick={onNavigate}>
            <i className={`bi bi-${c.icon}`} />
            <span>{c.label}</span>
          </NavLink>
        ))}
      </div>
    </div>
  )
}

function Sidebar({ onNavigate }: { onNavigate: () => void }) {
  const me = useMe()
  const { studio } = me
  const features = liveFeatureInfo(me)

  return (
    <aside className="sidebar">
      <Link to="/" className="brand" onClick={onNavigate}>
        <span className="brand-mark">W</span>
        <div className="brand-info">
          <span className="brand-name">Wedmanage</span>
          <span className="brand-sub">Studio OS</span>
        </div>
        <span className="brand-pro-tag">{planTag[studio.plan.code] ?? 'PRO'}</span>
      </Link>

      <nav className="nav">
        {navSections.map((section) => (
          <div className="nav-section" key={section.label}>
            <p className="nav-label">{section.label}</p>
            {section.items.map((item) => {
              if (item.children) return <NavGroup key={item.to} item={item} onNavigate={onNavigate} />
              const feat = features[item.featureKey]
              const link = (
                <NavLink to={item.to} end={item.to === '/'} className="nav-link" onClick={onNavigate}>
                  <i className={`bi bi-${item.icon}`} />
                  <span>{item.label}</span>
                  {item.badge && <span className="nav-badge">{item.badge}</span>}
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
