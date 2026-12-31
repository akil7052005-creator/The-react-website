// /reports: money in, money out and profit for a month, a year or any dates. Read only: every figure comes
// from what Billing, Expenses and Bookings already hold.
import { useQuery } from '@tanstack/react-query'
import { INVOICE_STATUS_LABELS, todayIST, type ReportJobDetailDto, type ReportJobDto, type ReportOverviewDto } from '@weddyzone/shared'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Modal } from '../components/Modal'
import { margin, periodOf, slotLabel, slotTitle } from '../components/reports/period'
import { buildPdf, buildXlsx, download, reportFileName, reportTables } from '../components/reports/reportExport'
import { SERIES_COLOURS, TrendChart } from '../components/reports/TrendChart'
import { Card, ErrorState, Spinner, StatCard, StatusPill, TableSkeleton } from '../components/ui'
import { useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'
import { formatDate, formatMoney } from '../utils/format'

const MODES = [
  ['month', 'Monthly'],
  ['year', 'Yearly'],
  ['custom', 'Custom'],
] as const

const TABS = [
  ['bookings', 'Bookings and events'],
  ['expenses', 'Expenses'],
  ['margin', 'Profit & margin'],
  ['revenue', 'Revenue'],
] as const

/** What each card's figure counts, shown on hovering it. */
const about = (title: string, icon: string, summary: string) => ({ title, icon, summary })
const ABOUT = {
  collected: about('Revenue collected', 'check2-circle', 'Money received in the period, on the invoices the Billing page counts. Money noted on a booking with no invoice is not in it.'),
  outstanding: about('Revenue outstanding', 'hourglass-split', 'Billing’s “Outstanding” for invoices issued in the period: everything still owed, including any past its due date (shown as “of which … overdue”).'),
  expenses: about('Expenses', 'wallet2', 'The Expenses page’s total (paid and pending) for entries dated in the period.'),
  profit: about('Profit', 'graph-up-arrow', 'Revenue collected minus expenses, paid and pending.'),
  bookings: about('Bookings', 'journal-bookmark', 'Bookings whose event date is in the period.'),
  conversion: about('Quotation to booking', 'arrow-left-right', 'Of the quotations sent or received in the period, how many became a booking. Drafts are not counted.'),
}

const Figure = ({ label, value }: { label: string; value: string }) => (
  <div className="rp-figure">
    <span>{label}</span>
    <strong>{value}</strong>
  </div>
)

/** A table of words then amounts. */
function Money({ columns, rows, empty, testid }: { columns: string[]; rows: { key: string; cells: ReactNode[] }[]; empty: string; testid: string }) {
  if (!rows.length) return <p className="muted rp-empty">{empty}</p>
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testid}>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c} className={i ? 'num' : undefined}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((c, i) => (
                <td key={i} className={i ? 'num' : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One booking or event: its money and every invoice Billing has for it. */
function JobModal({ job, onClose }: { job: string; onClose: () => void }) {
  const [kind, id] = job.split(':')
  const q = useQuery({
    queryKey: ['reports', 'job', job],
    queryFn: () => api.get<ReportJobDetailDto>(`/reports/${kind === 'event' ? 'events' : 'bookings'}/${id}`),
    enabled: Boolean(id),
    staleTime: 0,
  })
  const d = q.data
  return (
    <Modal open onClose={onClose} size="lg" icon="bar-chart-line" title={d ? `${d.customer} · ${d.name}` : 'Booking'} subtitle={d ? `${formatDate(d.date)} · all money for this ${d.kind}, whenever it was paid` : undefined}>
      {q.isPending ? (
        <Spinner label="Loading" />
      ) : q.isError || !d ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="stack" data-testid="report-job">
          <div className="rp-figures">
            <Figure label="Revenue collected" value={formatMoney(d.collectedPaise)} />
            <Figure label="Not yet due" value={formatMoney(d.outstandingPaise)} />
            <Figure label="Overdue" value={formatMoney(d.overduePaise)} />
            <Figure label="Expenses" value={formatMoney(d.expensePaise)} />
            <Figure label="Profit" value={formatMoney(d.profitPaise)} />
          </div>
          {d.expensePaise > 0 && (
            <p className="muted">
              Expenses: {formatMoney(d.expensePaidPaise)} paid, {formatMoney(d.expensePendingPaise)} pending.
            </p>
          )}
          {d.invoices.length === 0 ? (
            <p className="muted">No invoice yet. Money noted on the booking is counted here once it is on an invoice.</p>
          ) : (
            <div className="table-wrap">
              <table className="table" data-testid="report-invoices">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Issued</th>
                    <th>Due</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {d.invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="mono">
                        <Link className="link-plain" to={`/billing?invoice=${i.id}`}>
                          {i.number}
                        </Link>
                        {i.replacedBy && <div className="muted">Replaced by {i.replacedBy}</div>}
                      </td>
                      <td>{formatDate(i.issueDate)}</td>
                      <td>{formatDate(i.dueDate)}</td>
                      <td className="num">{formatMoney(i.amountPaise)}</td>
                      <td>
                        <StatusPill status={INVOICE_STATUS_LABELS[i.status]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

function Reports() {
  const today = todayIST()
  const [url, setUrl] = useUrlState({ mode: 'month', month: today.slice(0, 7), year: today.slice(0, 4), from: '', to: '', job: '', tab: 'bookings' })
  const period = periodOf(url, today)
  const tab = TABS.some(([key]) => key === url.tab) ? url.tab : 'bookings'
  // Every section is drawn and only the open one shown, so the PDF still gets both charts at their full width.
  const panel = (key: (typeof TABS)[number][0]) => ({ id: `rp-${key}`, role: 'tabpanel', 'aria-labelledby': `rp-tab-${key}`, className: tab === key ? undefined : 'rp-off' })
  const q = useQuery({
    queryKey: ['reports', 'overview', period.from, period.to],
    queryFn: () => api.get<ReportOverviewDto>('/reports/overview', { from: period.from, to: period.to }),
    placeholderData: (prev) => prev,
    // Money changes on other pages: ask again every time this one is opened.
    staleTime: 0,
  })
  const [numbers, setNumbers] = useState(false)
  const [exporting, setExporting] = useState(false)
  const d = q.data
  const money = (paise: number | undefined) => (paise === undefined ? '—' : formatMoney(paise))

  const manyYears = d ? d.trend[0]?.from.slice(0, 4) !== d.trend.at(-1)?.to.slice(0, 4) : false
  const labels = d?.trend.map((s) => slotLabel(s, d.step, manyYears)) ?? []
  const titles = d?.trend.map((s) => slotTitle(s, d.step)) ?? []
  const revenue = { name: 'Revenue', color: SERIES_COLOURS.revenue, type: 'bar' as const, values: d?.trend.map((s) => s.revenuePaise) ?? [] }
  const spend = { name: 'Expenses', color: SERIES_COLOURS.expenses, type: 'bar' as const, values: d?.trend.map((s) => s.expensePaise) ?? [] }
  const profit = { name: 'Profit', color: SERIES_COLOURS.profit, type: 'line' as const, values: d?.trend.map((s) => s.revenuePaise - s.expensePaise) ?? [] }
  const years = Array.from({ length: 8 }, (_, i) => String(Number(today.slice(0, 4)) + 1 - i))
  const rate = d?.quotations.total ? `${Math.round((d.quotations.booked / d.quotations.total) * 100)}%` : '—'

  const save = async (kind: 'xlsx' | 'pdf') => {
    if (!d) return
    setExporting(true)
    try {
      const tables = reportTables(d, period.label)
      if (kind === 'xlsx') download(buildXlsx(tables), reportFileName(period.label, kind))
      else {
        const charts = [...document.querySelectorAll<HTMLElement>('[data-report-chart]')].map((el) => ({ title: el.dataset.reportChart!, svg: el.querySelector('svg')! }))
        download(await buildPdf('Reports', period.label, tables, charts), reportFileName(period.label, kind))
      }
    } catch {
      toast.error('Could not make the file. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const jobRow = (j: ReportJobDto) => {
    const key = `${j.kind}:${j.id}`
    return {
      key,
      cells: [
        <button type="button" className="rp-job link-plain" onClick={() => setUrl({ job: key })}>
          <strong>{j.customer}</strong>
          <small>
            {j.name} · {formatDate(j.date)}
          </small>
        </button>,
        formatMoney(j.collectedPaise),
        formatMoney(j.outstandingPaise + j.overduePaise),
        formatMoney(j.expensePaise),
        <span className={j.profitPaise < 0 ? 'rp-loss' : undefined}>{formatMoney(j.profitPaise)}</span>,
      ],
    }
  }

  return (
    <div className="stack rp-page">
      {/* PageHeader's layout, with the section tabs beside the title. */}
      <header className="page-header">
        <div>
          <div className="eyebrow-row">
            <p className="eyebrow">Business Suite</p>
          </div>
          <div className="rp-title">
            <h1 className="page-title">Reports</h1>
            <div className="tabs rp-tabs" role="tablist" aria-label="Report sections">
              {TABS.map(([key, label]) => (
                <button key={key} type="button" role="tab" id={`rp-tab-${key}`} aria-controls={`rp-${key}`} aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setUrl({ tab: key })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="page-subtitle">Money in, money out and profit for the period you choose.</p>
        </div>
        <div className="page-actions">
          <div className="rp-actions">
            <button className="btn btn-ghost" disabled={!d || exporting || q.isPlaceholderData} onClick={() => void save('xlsx')}>
              <i className="bi bi-file-earmark-spreadsheet" /> Excel
            </button>
            <button className="btn btn-ghost" disabled={!d || exporting || q.isPlaceholderData} onClick={() => void save('pdf')}>
              <i className="bi bi-file-earmark-pdf" /> PDF
            </button>
          </div>
        </div>
      </header>

      <div className="rp-filter">
        <div className="tabs" role="tablist" aria-label="Period">
          {MODES.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={url.mode === key} className={url.mode === key ? 'on' : ''} onClick={() => setUrl({ mode: key })}>
              {label}
            </button>
          ))}
        </div>
        {url.mode === 'year' ? (
          <label className="ex-date">
            <span>Year</span>
            <select aria-label="Year" value={period.from.slice(0, 4)} onChange={(e) => setUrl({ year: e.target.value })}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
        ) : url.mode === 'custom' ? (
          <>
            <label className="ex-date">
              <span>From</span>
              <input type="date" value={url.from} max={url.to || undefined} onChange={(e) => setUrl({ from: e.target.value })} aria-label="From date" />
            </label>
            <label className="ex-date">
              <span>To</span>
              <input type="date" value={url.to} min={url.from || undefined} onChange={(e) => setUrl({ to: e.target.value })} aria-label="To date" />
            </label>
          </>
        ) : (
          <label className="ex-date">
            <span>Month</span>
            <input type="month" value={period.from.slice(0, 7)} onChange={(e) => setUrl({ month: e.target.value })} aria-label="Month" />
          </label>
        )}
        <span className="muted" data-testid="report-period">
          {period.label}
        </span>
      </div>

      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-3" data-testid="report-kpis">
            <StatCard icon="check2-circle" label="Revenue collected" value={money(d?.revenue.collectedPaise)} tone="green" tooltip={ABOUT.collected} />
            <StatCard
              icon="hourglass-split"
              label="Revenue outstanding"
              value={money(d ? d.revenue.outstandingPaise + d.revenue.overduePaise : undefined)}
              sub={d && d.revenue.overduePaise > 0 ? `of which ${money(d.revenue.overduePaise)} overdue` : undefined}
              tone="gold"
              tooltip={ABOUT.outstanding}
            />
            <StatCard icon="wallet2" label="Expenses (paid + pending)" value={money(d?.expenses.totalPaise)} tone="wine" tooltip={ABOUT.expenses} />
            <StatCard icon="graph-up-arrow" label="Profit" value={money(d?.profitPaise)} tone="green" tooltip={ABOUT.profit} />
            <StatCard icon="journal-bookmark" label="Bookings" value={d ? d.bookings : '—'} tone="wine" tooltip={ABOUT.bookings} />
            <StatCard icon="arrow-left-right" label={d?.quotations.total ? `Quotation to booking (${d.quotations.booked} of ${d.quotations.total})` : 'Quotation to booking'} value={rate} tone="gold" tooltip={ABOUT.conversion} />
          </div>

          {!d ? (
            <TableSkeleton rows={6} cols={5} />
          ) : (
            <div>
              <div {...panel('revenue')}>
                <Card title="Revenue" subtitle="Collected counts money on the day it was received. Not yet due and overdue count invoices issued in the period; together they are Outstanding.">
                  <div className="rp-figures">
                    <Figure label="Collected" value={formatMoney(d.revenue.collectedPaise)} />
                    <Figure label="Not yet due" value={formatMoney(d.revenue.outstandingPaise)} />
                    <Figure label="Overdue" value={formatMoney(d.revenue.overduePaise)} />
                  </div>
                  <TrendChart label="Revenue collected" labels={labels} titles={titles} series={[{ ...revenue, name: 'Collected' }]} />
                </Card>
              </div>

              <div {...panel('margin')}>
                <Card
                  title="Profit & margin"
                  subtitle={`Margin ${margin(d.revenue.collectedPaise, d.profitPaise)} for ${period.label}`}
                  action={
                    <button type="button" className="btn btn-sm btn-ghost" aria-expanded={numbers} onClick={() => setNumbers(!numbers)}>
                      <i className="bi bi-table" /> {numbers ? 'Hide numbers' : 'Show numbers'}
                    </button>
                  }
                >
                  <TrendChart
                    label="Revenue, expenses and profit"
                    labels={labels}
                    titles={titles}
                    series={[revenue, spend, profit]}
                    note={(i) => `Margin ${margin(revenue.values[i], profit.values[i])}`}
                  />
                  {numbers && (
                    <Money
                      testid="report-numbers"
                      columns={['Period', 'Revenue', 'Expenses', 'Profit', 'Margin']}
                      empty="Nothing in this period."
                      rows={d.trend.map((s, i) => ({ key: s.from, cells: [titles[i], formatMoney(s.revenuePaise), formatMoney(s.expensePaise), formatMoney(profit.values[i]), margin(s.revenuePaise, profit.values[i])] }))}
                    />
                  )}
                </Card>
              </div>

              <div {...panel('expenses')}>
                <Card title="Expenses" subtitle="Entries dated in the period.">
                  <div className="rp-figures">
                    <Figure label="Total" value={formatMoney(d.expenses.totalPaise)} />
                    <Figure label="Paid" value={formatMoney(d.expenses.paidPaise)} />
                    <Figure label="Pending" value={formatMoney(d.expenses.pendingPaise)} />
                  </div>
                  <div className="grid grid-2">
                    <div>
                      <h4 className="rp-sub">By category</h4>
                      <Money
                        testid="report-categories"
                        columns={['Category', 'Total', 'Pending']}
                        empty="No expenses in this period."
                        rows={d.byCategory.map((c) => ({ key: c.name, cells: [c.name, formatMoney(c.totalPaise), formatMoney(c.pendingPaise)] }))}
                      />
                    </div>
                    <div>
                      <h4 className="rp-sub">By customer</h4>
                      <Money
                        testid="report-customers"
                        columns={['Customer', 'Total', 'Pending']}
                        empty="No expenses in this period."
                        rows={d.byCustomer.map((c) => ({
                          key: c.customerId,
                          cells: [
                            <Link className="link-plain" to={`/expenses/customer/${c.customerId}`}>
                              {c.name}
                            </Link>,
                            formatMoney(c.totalPaise),
                            formatMoney(c.pendingPaise),
                          ],
                        }))}
                      />
                    </div>
                  </div>
                </Card>
              </div>

              <div {...panel('bookings')}>
                <Card
                  title="Bookings and events"
                  subtitle="Dated in the period. Each row is all the money of that booking or event, whenever it was paid, so rows need not add up to the cards above."
                >
                  <Money testid="report-jobs" columns={['Booking / event', 'Collected', 'To collect', 'Expenses', 'Profit']} empty="No bookings or events in this period." rows={d.jobs.map(jobRow)} />
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      {/^(booking|event):[0-9a-f-]{36}$/.test(url.job) && <JobModal job={url.job} onClose={() => setUrl({ job: '' })} />}
    </div>
  )
}

export default Reports
