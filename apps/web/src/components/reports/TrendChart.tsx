// Bars and lines on one money axis, drawn as SVG (no chart library). Colours and fonts are written on the
// elements themselves, so the PDF export can copy the picture as it is.
import { useEffect, useRef, useState } from 'react'
import { formatMoney } from '../../utils/format'

export interface ChartSeries {
  name: string
  color: string
  type: 'bar' | 'line'
  /** Paise, one per slot. */
  values: number[]
}

export const SERIES_COLOURS = { revenue: '#1f8a5f', expenses: '#c4871a', profit: '#a8234f' }

const H = 260
const LEFT = 62
const RIGHT = 10
const BOTTOM = 26
const INK = '#6f6367'
const GRID = '#ece5da'
const FONT = "Manrope, 'Segoe UI', sans-serif"

/** ₹1.2L, ₹45K: short enough for the axis. */
export function shortMoney(paise: number) {
  const r = Math.abs(paise) / 100
  const n = (v: number) => String(Number(v.toFixed(1)))
  const text = r >= 1e7 ? `${n(r / 1e7)}Cr` : r >= 1e5 ? `${n(r / 1e5)}L` : r >= 1e3 ? `${n(r / 1e3)}K` : n(r)
  return `${paise < 0 ? '−' : ''}₹${text}`
}

/** Round steps (1, 2, 2.5, 5 × a power of ten) covering the lowest value to the highest. */
export function axisTicks(min: number, max: number) {
  const span = max - min || 100_000
  const rough = span / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= rough)!
  const ticks: number[] = []
  for (let t = Math.floor(min / step) * step; t <= Math.ceil((max || (min ? 0 : span)) / step) * step; t += step) ticks.push(t)
  return ticks
}

/** A bar with its data end rounded and its foot square on the baseline. */
function bar(x: number, width: number, from: number, to: number) {
  const r = Math.min(4, width / 2, Math.abs(from - to))
  const up = to < from ? 1 : -1
  return `M${x} ${from}V${to + r * up}Q${x} ${to} ${x + r} ${to}H${x + width - r}Q${x + width} ${to} ${x + width} ${to + r * up}V${from}Z`
}

export function TrendChart({ label, labels, titles, series, note }: { label: string; labels: string[]; titles: string[]; series: ChartSeries[]; note?: (i: number) => string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))))
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [])

  const n = labels.length
  const legend = series.length > 1
  const top = legend ? 30 : 10
  const values = series.flatMap((s) => s.values)
  const ticks = axisTicks(Math.min(0, ...values), Math.max(0, ...values))
  const [low, high] = [ticks[0], ticks.at(-1)!]
  const y = (v: number) => top + ((high - v) / (high - low || 1)) * (H - top - BOTTOM)
  const band = (width - LEFT - RIGHT) / Math.max(1, n)
  const middle = (i: number) => LEFT + band * (i + 0.5)
  const bars = series.filter((s) => s.type === 'bar')
  // On a narrow screen with many days the bars of one day touch, so they stay wide enough to see.
  const gap = band < 14 ? 0 : 2
  const barWidth = Math.max(1, Math.min(24, (band * 0.8 - (bars.length - 1) * gap) / Math.max(1, bars.length)))
  const group = bars.length * barWidth + (bars.length - 1) * gap
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - LEFT) / 52))))

  const point = (clientX: number) => {
    const x = clientX - (box.current?.getBoundingClientRect().left ?? 0)
    setHover(x < LEFT || x > width - RIGHT ? null : Math.min(n - 1, Math.floor((x - LEFT) / band)))
  }

  return (
    <div className="rp-chart" ref={box} data-report-chart={label}>
      <svg xmlns="http://www.w3.org/2000/svg" width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={label} onPointerMove={(e) => point(e.clientX)} onPointerDown={(e) => point(e.clientX)} onPointerLeave={() => setHover(null)}>
        {legend &&
          series.map((s, i) => (
            <g key={s.name} transform={`translate(${LEFT + i * 96} 10)`}>
              {s.type === 'bar' ? <rect y={-5} width={10} height={10} rx={2} fill={s.color} /> : <path d="M-1 0H13" stroke={s.color} strokeWidth={2} />}
              <text x={18} y={4} fontSize={12} fontFamily={FONT} fill={INK}>
                {s.name}
              </text>
            </g>
          ))}
        {ticks.map((t) => (
          <g key={t}>
            <path d={`M${LEFT} ${y(t)}H${width - RIGHT}`} stroke={t === 0 ? '#bfb3a4' : GRID} strokeWidth={1} />
            <text x={LEFT - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fontFamily={FONT} fill={INK}>
              {shortMoney(t)}
            </text>
          </g>
        ))}
        {hover !== null && <rect x={LEFT + band * hover} y={top} width={band} height={H - top - BOTTOM} fill="#000" opacity={0.05} />}
        {bars.map((s, j) =>
          s.values.map((v, i) => (v ? <path key={`${s.name}${i}`} d={bar(middle(i) - group / 2 + j * (barWidth + gap), barWidth, y(0), y(v))} fill={s.color} /> : null)),
        )}
        {series
          .filter((s) => s.type === 'line')
          .map((s) => (
            <g key={s.name}>
              <polyline points={s.values.map((v, i) => `${middle(i)},${y(v)}`).join(' ')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
              {s.values.map((v, i) => (n <= 24 || hover === i ? <circle key={i} cx={middle(i)} cy={y(v)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} /> : null))}
            </g>
          ))}
        {labels.map((text, i) =>
          i % every === 0 ? (
            <text key={i} x={middle(i)} y={H - 8} textAnchor="middle" fontSize={11} fontFamily={FONT} fill={INK}>
              {text}
            </text>
          ) : null,
        )}
      </svg>
      {hover !== null && (
        <div className="rp-tip" style={{ left: Math.min(Math.max(middle(hover), 90), width - 90) }} role="status">
          <strong>{titles[hover]}</strong>
          {series.map((s) => (
            <span key={s.name}>
              <i style={{ background: s.color }} />
              {s.name}
              <b>{formatMoney(s.values[hover])}</b>
            </span>
          ))}
          {note && <small>{note(hover)}</small>}
        </div>
      )}
    </div>
  )
}
