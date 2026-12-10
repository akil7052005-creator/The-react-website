// The Reports page's Monthly / Yearly / Custom filter, and how its dates and chart slots are written.
import type { ReportSlot, ReportStep } from '@weddyzone/shared'
import { formatDate } from '../../utils/format'

export type ReportMode = 'month' | 'year' | 'custom'
export interface PeriodInput {
  mode: string
  month: string
  year: string
  from: string
  to: string
}

const on = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', options)

/** The dates the filter stands for ('' = open end), and its name for headings and file names. */
export function periodOf(p: PeriodInput, today: string): { from: string; to: string; label: string } {
  if (p.mode === 'year') {
    const year = /^\d{4}$/.test(p.year) ? p.year : today.slice(0, 4)
    return { from: `${year}-01-01`, to: `${year}-12-31`, label: year }
  }
  if (p.mode === 'custom') {
    const { from, to } = p
    const label = from && to ? `${formatDate(from)} to ${formatDate(to)}` : from ? `From ${formatDate(from)}` : to ? `Up to ${formatDate(to)}` : 'All time'
    return { from, to, label }
  }
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.month) ? p.month : today.slice(0, 7)
  const [y, m] = month.split('-').map(Number)
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${days}`, label: on(`${month}-01`, { month: 'long', year: 'numeric' }) }
}

/** Under the chart's bar: short. */
export function slotLabel(slot: ReportSlot, step: ReportStep, manyYears: boolean) {
  if (step === 'year') return slot.from.slice(0, 4)
  if (step === 'month') return on(slot.from, manyYears ? { month: 'short', year: '2-digit' } : { month: 'short' })
  return on(slot.from, { day: 'numeric', month: 'short' })
}

/** In the pointer's box and the tables: in full. */
export function slotTitle(slot: ReportSlot, step: ReportStep) {
  if (step === 'year') return slot.from.slice(0, 4)
  if (step === 'month') return on(slot.from, { month: 'long', year: 'numeric' })
  return slot.from === slot.to ? formatDate(slot.from) : `${formatDate(slot.from)} to ${formatDate(slot.to)}`
}

/** Profit as a share of revenue; nothing to say without revenue. */
export const margin = (revenuePaise: number, profitPaise: number) => (revenuePaise > 0 ? `${Math.round((profitPaise / revenuePaise) * 100)}%` : '—')
