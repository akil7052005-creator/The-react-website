import { useQuery } from '@tanstack/react-query'
import type { ExpenseCustomerRowDto, ExpenseSummaryDto, Paginated } from '@weddyzone/shared'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CategoryModal } from '../components/expenses/CategoryModal'
import { ExpenseFormModal } from '../components/expenses/ExpenseFormModal'
import { eventLabel } from '../components/expenses/expensesApi'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, StatCard, TableSkeleton } from '../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'
import { formatMoney } from '../utils/format'

const PAGE_SIZES = ['10', '25', '50']
const STATUS_TABS: [string, string][] = [
  ['', 'All'],
  ['PAID', 'Paid'],
  ['PENDING', 'Pending'],
]

/** "Paid" (green) or "Pending" (amber) with the amount still to pay. */
export function ExpenseStatusCell({ status, pendingPaise }: { status: 'PAID' | 'PENDING'; pendingPaise: number }) {
  return status === 'PAID' ? (
    <span className="pill pill-success">Paid</span>
  ) : (
    <span className="ex-status">
      <span className="pill pill-warning">Pending</span>
      <small>{formatMoney(pendingPaise)} pending</small>
    </span>
  )
}

/** /expenses: every customer with expenses, with their latest event, status and grand total. */
function Expenses() {
  const [url, setUrl] = useUrlState({ search: '', status: '', from: '', to: '', page: '1', limit: '10' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const [adding, setAdding] = useState(false)
  const [addingCategory, setAddingCategory] = useState(false)
  const page = Math.max(1, Number(url.page) || 1)
  const limit = PAGE_SIZES.includes(url.limit) ? Number(url.limit) : 10
  const range = { from: url.from, to: url.to }

  const summary = useQuery({ queryKey: ['expenses', 'summary', range], queryFn: () => api.get<ExpenseSummaryDto>('/expenses/summary', range) })
  const list = useQuery({
    queryKey: ['expenses', 'customers', { search: url.search, status: url.status, ...range, page, limit }],
    queryFn: () => api.get<Paginated<ExpenseCustomerRowDto>>('/expenses/customers', { search: url.search, status: url.status, ...range, page, limit }),
    placeholderData: (prev) => prev,
  })
  const rows = list.data?.data ?? []
  const s = summary.data
  const money = (p: number | undefined) => (p === undefined ? '—' : formatMoney(p))
  const filtered = Boolean(url.search || url.status || url.from || url.to)

  const addButtons = (
    <div className="ex-head-actions">
      <button className="btn btn-ghost" onClick={() => setAddingCategory(true)}>
        <i className="bi bi-tags" /> Add category
      </button>
      <button className="btn btn-primary" onClick={() => setAdding(true)}>
        <i className="bi bi-plus-lg" /> Add expenses
      </button>
    </div>
  )

  return (
    <div className="stack ex-page">
      <PageHeader eyebrow="Business Suite" title="Expenses" subtitle="Track what each event costs: photographer salaries, travel, food and more, per customer." actions={addButtons} />

      <div className="grid grid-3" data-testid="expense-summary">
        <StatCard icon="wallet2" label={url.from || url.to ? 'Total expenses (selected period)' : 'Total expenses'} value={money(s?.totalPaise)} tone="wine" />
        <StatCard icon="check2-circle" label="Paid" value={money(s?.paidPaise)} tone="green" />
        <StatCard icon="hourglass-split" label="Pending" value={money(s?.pendingPaise)} tone="gold" />
      </div>

      <Card
        title="Customers"
        flush
        action={
          <div className="tabs" role="tablist" aria-label="Filter by status">
            {STATUS_TABS.map(([key, label]) => (
              <button key={label} role="tab" aria-selected={url.status === key} className={url.status === key ? 'on' : ''} onClick={() => setUrl({ status: key })}>
                {label}
              </button>
            ))}
          </div>
        }
      >
        <div className="list-toolbar ex-toolbar">
          <label className="search">
            <i className="bi bi-search" />
            <input type="search" placeholder="Search customer name or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customer name or phone" />
          </label>
          <label className="ex-date">
            <span>From</span>
            <input type="date" value={url.from} max={url.to || undefined} onChange={(e) => setUrl({ from: e.target.value })} aria-label="From date" />
          </label>
          <label className="ex-date">
            <span>To</span>
            <input type="date" value={url.to} min={url.from || undefined} onChange={(e) => setUrl({ to: e.target.value })} aria-label="To date" />
          </label>
          <label className="ex-size">
            <select aria-label="Entries per page" value={String(limit)} onChange={(e) => setUrl({ limit: e.target.value })}>
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span>per page</span>
          </label>
        </div>

        {list.isPending ? (
          <TableSkeleton rows={5} cols={6} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              icon="search"
              title="No customers match"
              text="Try another name, status or dates."
              action={
                <button className="btn btn-ghost" onClick={() => setUrl({ search: '', status: '', from: '', to: '' })}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              icon="wallet2"
              title="No expenses yet. Add your first expense."
              action={
                <button className="btn btn-primary" onClick={() => setAdding(true)}>
                  <i className="bi bi-plus-lg" /> Add expenses
                </button>
              }
            />
          )
        ) : (
          <div className="table-wrap">
            <table className="table ex-table" data-testid="expense-customers">
              <thead>
                <tr>
                  <th className="ex-c-sno">S.No</th>
                  <th>Name</th>
                  <th>Events</th>
                  <th>Status</th>
                  <th className="num">Total</th>
                  <th className="num">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.customer.id}>
                    <td className="ex-c-sno">{(page - 1) * limit + i + 1}</td>
                    <td>
                      <strong className="ex-name">{r.customer.name}</strong>
                      <small className="ex-sub">{r.customer.phone}</small>
                    </td>
                    <td>{r.latestEvent ? eventLabel(r.latestEvent) : <span className="muted">—</span>}</td>
                    <td>
                      <ExpenseStatusCell status={r.status} pendingPaise={r.pendingPaise} />
                    </td>
                    <td className="num cell-main">{formatMoney(r.totalPaise)}</td>
                    <td className="num">
                      <Link className="btn btn-sm btn-ghost ex-view" to={`/expenses/customer/${r.customer.id}`} aria-label={`View expenses for ${r.customer.name}`}>
                        View <i className="bi bi-chevron-right" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.meta.total} onPage={(p) => setUrl({ page: String(p) })} />}
      </Card>

      {adding && <ExpenseFormModal open onClose={() => setAdding(false)} />}
      <CategoryModal open={addingCategory} onClose={() => setAddingCategory(false)} />
    </div>
  )
}

export default Expenses
