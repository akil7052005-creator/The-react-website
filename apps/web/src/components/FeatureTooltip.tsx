import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

export interface FeatureInfo {
  title?: string
  badge?: string
  icon?: string
  summary?: string
  description?: string
  highlights?: string[]
  metric?: string
  tip?: string
}

interface FeatureTooltipProps extends FeatureInfo {
  feature?: FeatureInfo
  position?: 'top' | 'bottom' | 'left' | 'right'
  delay?: number
  children: ReactNode
  className?: string
  width?: number
  /**
   * For a scrolling container such as the sidebar: the card is placed on the screen (position: fixed, beside the
   * link, always on its right) instead of inside the container, so it is not cut off and never makes the container
   * wider, add a sideways scrollbar or scroll. Not shown on phones and tablets (where the menu is a drawer).
   */
  fixed?: boolean
}

const DRAWER_QUERY = '(max-width: 1024px)'

/** The right edge of the menu holding the link (its nearest scrolling parent), or of the link itself outside a menu. */
function cardEdge(el: HTMLElement): number {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p.getBoundingClientRect().right
  }
  return el.getBoundingClientRect().right
}

/**
 * FeatureTooltip - Renders a sleek, luxurious floating info popover
 * whenever the user's cursor hovers over the wrapped children.
 */
export function FeatureTooltip({
  feature,
  title,
  badge,
  icon,
  summary,
  highlights,
  metric,
  tip,
  position = 'right',
  delay = 120,
  children,
  className = '',
  width = 320,
  fixed = false,
}: FeatureTooltipProps) {
  const [visible, setVisible] = useState(false)
  /** Fixed card: where it sits (measured from the link when it opens). */
  const [place, setPlace] = useState<{ left: number; centre: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Allow passing either a feature object or individual props
  const feat = feature || {}
  const cardTitle = title || feat.title
  const cardBadge = badge || feat.badge
  const cardIcon = icon || feat.icon
  const cardSummary = summary || feat.summary || feat.description
  const cardHighlights = highlights || feat.highlights
  const cardMetric = metric || feat.metric
  const cardTip = tip || feat.tip

  const handleMouseEnter = () => {
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (fixed) {
        const box = wrapRef.current?.getBoundingClientRect()
        if (!box || window.matchMedia?.(DRAWER_QUERY).matches) return
        setPlace({ left: Math.max(box.right, cardEdge(wrapRef.current!)) + 12, centre: box.top + box.height / 2 })
      }
      setVisible(true)
    }, delay)
  }

  const handleMouseLeave = () => {
    clearTimeout(timerRef.current)
    setVisible(false)
  }

  useEffect(() => {
    return () => clearTimeout(timerRef.current)
  }, [])

  // A fixed card does not move with the page or the menu: it closes when either scrolls or the window changes size.
  useEffect(() => {
    if (!fixed || !visible) return
    const close = () => setVisible(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [fixed, visible])

  if (!cardTitle && !cardSummary) {
    return <>{children}</>
  }

  const cardStyle: CSSProperties = fixed && place ? { width: `${width}px`, left: place.left, top: place.centre } : { width: `${width}px` }
  /** A fixed card is centred on its link, then moved just enough to sit fully inside the window; its arrow still points at the link. */
  const pin = (el: HTMLDivElement | null) => {
    if (!el || !fixed || !place) return
    const half = el.offsetHeight / 2 + 8
    const top = Math.min(Math.max(place.centre, half), window.innerHeight - half)
    el.style.top = `${top}px`
    el.style.setProperty('--fhp-arrow', `calc(50% + ${place.centre - top}px)`)
  }

  return (
    <div
      ref={wrapRef}
      className={`feature-tooltip-wrapper ${className}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleMouseEnter}
      onBlur={handleMouseLeave}
    >
      {children}
      {visible && (!fixed || place) && (
        <div
          ref={pin}
          className={fixed ? 'feature-hover-popover is-fixed' : `feature-hover-popover pos-${position}`}
          style={cardStyle}
          role="tooltip"
          aria-hidden={!visible}
        >
          <div className="fhp-arrow" />

          <div className="fhp-header">
            {cardIcon && (
              <span className="fhp-icon">
                <i className={`bi bi-${cardIcon}`} />
              </span>
            )}
            <div className="fhp-titles">
              <div className="fhp-title-row">
                <h4 className="fhp-title">{cardTitle}</h4>
                {cardBadge && <span className="fhp-badge">{cardBadge}</span>}
              </div>
            </div>
          </div>

          {cardSummary && <p className="fhp-summary">{cardSummary}</p>}

          {cardHighlights && cardHighlights.length > 0 && (
            <ul className="fhp-highlights">
              {cardHighlights.map((item, idx) => (
                <li key={idx}>
                  <i className="bi bi-check2-circle" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}

          {(cardMetric || cardTip) && (
            <div className="fhp-footer">
              {cardMetric && (
                <div className="fhp-metric">
                  <i className="bi bi-lightning-charge-fill" />
                  <span>{cardMetric}</span>
                </div>
              )}
              {cardTip && (
                <div className="fhp-tip">
                  <i className="bi bi-lightbulb" />
                  <span>
                    <strong>Tip:</strong> {cardTip}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * FeatureInfoBadge - An interactive pill / icon you can put next to any label
 * that reveals feature details when the cursor points on it.
 */
export function FeatureInfoBadge({
  feature,
  label,
  position = 'top',
}: {
  feature?: FeatureInfo
  label?: string
  position?: FeatureTooltipProps['position']
}) {
  return (
    <FeatureTooltip feature={feature} position={position} width={280}>
      <span className="feature-info-badge" tabIndex={0} role="button" aria-label="Feature info">
        {label && <span className="fib-label">{label}</span>}
        <i className="bi bi-info-circle-fill" />
      </span>
    </FeatureTooltip>
  )
}

export default FeatureTooltip
