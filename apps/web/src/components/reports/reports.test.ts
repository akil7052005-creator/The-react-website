import type { ReportOverviewDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
import { margin, periodOf, slotLabel } from './period'
import { buildXlsx, reportFileName, reportTables } from './reportExport'
import { axisTicks, shortMoney } from './TrendChart'

const url = { mode: 'month', month: '2026-02', year: '2025', from: '', to: '' }

describe('report period', () => {
  it('monthly is that whole month, yearly that whole year, custom the dates given', () => {
    expect(periodOf(url, '2026-12-10')).toEqual({ from: '2026-02-01', to: '2026-02-28', label: 'February 2026' })
    expect(periodOf({ ...url, mode: 'year' }, '2026-12-10')).toEqual({ from: '2025-01-01', to: '2025-12-31', label: '2025' })
    expect(periodOf({ ...url, mode: 'custom' }, '2026-12-10')).toEqual({ from: '', to: '', label: 'All time' })
    expect(periodOf({ ...url, mode: 'custom', from: '2026-01-05' }, '2026-12-10').label).toMatch(/^From 5 Jan/)
  })

  it('a broken month or year in the address falls back to today’s', () => {
    expect(periodOf({ ...url, month: '2026-13' }, '2026-12-10').from).toBe('2026-12-01')
    expect(periodOf({ ...url, mode: 'year', year: 'abc' }, '2026-12-10').from).toBe('2026-01-01')
  })

  it('writes margins and chart labels', () => {
    expect([margin(1000, 250), margin(1000, -500), margin(0, -500)]).toEqual(['25%', '-50%', '—'])
    expect(slotLabel({ from: '2026-03-01', to: '2026-03-31' }, 'month', false)).toBe('Mar')
  })
})

describe('report chart axis', () => {
  it('covers every value in round steps, below zero too', () => {
    for (const [low, high] of [[0, 5_000_000], [-70_000, 0], [-120_000, 900_000], [0, 0]]) {
      const ticks = axisTicks(low, high)
      expect(ticks[0]).toBeLessThanOrEqual(low)
      expect(ticks.at(-1)!).toBeGreaterThanOrEqual(high)
      expect(ticks.length).toBeGreaterThan(1)
      expect(ticks).toContain(0)
    }
    expect([shortMoney(12_345_00), shortMoney(-150_000_00), shortMoney(0)]).toEqual(['₹12.3K', '−₹1.5L', '₹0'])
  })
})

const data: ReportOverviewDto = {
  revenue: { collectedPaise: 5000000, outstandingPaise: 5000000, overduePaise: 0 },
  expenses: { totalPaise: 670000, paidPaise: 570000, pendingPaise: 100000 },
  profitPaise: 4330000,
  bookings: 2,
  quotations: { total: 2, booked: 1 },
  step: 'month',
  trend: [{ from: '2026-01-01', to: '2026-01-31', revenuePaise: 5000000, expensePaise: 670000 }],
  byCategory: [{ name: '=HYPERLINK("x") <Food>', totalPaise: 670000, paidPaise: 570000, pendingPaise: 100000 }],
  byCustomer: [],
  jobs: [],
}

describe('report download', () => {
  it('has a sheet for each part, with money as numbers and names as plain text', () => {
    const tables = reportTables(data, '2026')
    expect(tables.map((t) => t.name)).toEqual(['Summary', 'Profit over time', 'Expenses by category', 'Expenses by customer', 'Bookings and events'])
    const bytes = buildXlsx(tables)
    // A zip: local file header first, "end of central directory" last, saying how many files it holds.
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    expect(view.getUint32(bytes.length - 22, true)).toBe(0x06054b50)
    expect(view.getUint16(bytes.length - 12, true)).toBe(5 + tables.length)
    const text = new TextDecoder().decode(bytes)
    expect(text).toContain('<c r="B2" s="1"><v>50000</v></c>')
    expect(text).toContain('=HYPERLINK(&quot;x&quot;) &lt;Food&gt;</t>')
    expect(text).not.toContain('<f>')
    expect(reportFileName('1 Jan 2026 to 31 Mar 2026', 'pdf')).toBe('Report-1-Jan-2026-to-31-Mar-2026.pdf')
  })
})
