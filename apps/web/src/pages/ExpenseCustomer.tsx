import { useQuery } from '@tanstack/react-query'
import {
  EXPENSE_PAYMENT_MODE_LABELS,
  EXPENSE_STATUS_LABELS,
  type ExpenseCustomerDetailDto,
  type ExpenseEntryDetailDto,
  type ExpenseEntryDto,
} from '@weddyzone/shared'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CategoryModal } from '../components/expenses/CategoryModal'
import { ExpenseFormModal } from '../components/expenses/ExpenseFormModal'
import { ExpenseItemsModal } from '../components/expenses/ExpenseItemsModal'
import { useRefreshExpenses } from '../components/expenses/expensesApi'
import { useConfirm } from '../components/Modal'
import { Card, EmptyState, ErrorState, PageHeader, TableSkeleton } from '../components/ui'
import { api, isApiError } from '../lib/api'
import { toastError } from '../lib/query'
import { formatDate, formatMoney } from '../utils/format'
import { ExpenseStatusCell } from './Expenses'

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Excel-ready CSV of every item of every entry, with the grand total at the end. */
async function exportCsv(d: ExpenseCustomerDetailDto) {
  const details = await Promise.all(d.entries.map((e) => api.get<ExpenseEntryDetailDto>(`/expenses/entries/${e.id}`)))
  const lines = [['Date', 'Event', 'Category', 'Note', 'Amount (₹)', 'Payment mode', 'Status']]
  for (const e of details) {
    for (const i of e.items) {
      lines.push([e.date, e.event?.title ?? 'General', i.category.name, i.note ?? '', (i.amountPaise / 100).toFixed(2), EXPENSE_PAYMENT_MODE_LABELS[e.paymentMode], EXPENSE_STATUS_LABELS[e.status]])
    }
  }
  lines.push(['', '', '', 'Total', (d.totals.totalPaise / 100).toFixed(2), '', d.totals.pendingPaise ? `${(d.totals.pendingPaise / 100).toFixed(2)} pending` : 'All paid'])
  // The BOM lets Excel read ₹ and Indian names correctly.
  const blob = new Blob(['﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `Expenses - ${d.customer.name}.csv`.replace(/[\\/:*?"<>|]+/g, '-')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** /expenses/customer/:customerId: one row per entry (oldest first) and the grand total from the server. */
function ExpenseCustomer() {
  const { customerId = '' } = useParams()
  const confirm = useConfirm()
  const refresh = useRefreshExpenses()
  const [adding, setAdding] = useState(false)
  const [addingCategory, setAddingCategory] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const q = useQuery({ queryKey: ['expenses', 'customer', customerId], queryFn: () => api.get<ExpenseCustomerDetailDto>(`/expenses/customers/${customerId}`) })

  const remove = (e: ExpenseEntryDto) =>
    confirm({
      title: 'Delete this expense entry?',
      message: `Delete this expense entry (${formatMoney(e.totalPaise)})? This can't be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/expenses/entries/${e.id}`)
          await refresh()
          toast.success('Expense entry deleted')
        } catch (err) {
          toastError(err)
          throw err
        }
      },
    })

  if (q.isPending) {
    return (
      <div className="stack ex-page">
        <TableSkeleton rows={4} cols={6} />
      </div>
    )
  }
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404
    return (
      <div className="stack ex-page">
        <Link to="/expenses" className="sw-back">
          <i className="bi bi-arrow-left" /> Expenses
        </Link>
        <Card>{missing ? <EmptyState icon="person-x" title="Customer not found" /> : <ErrorState error={q.error} onRetry={() => q.refetch()} />}</Card>
      </div>
    )
  }

  const d = q.data
  const c = d.customer
  return (
    <div className="stack ex-page">
      <PageHeader
        eyebrow={
          <Link to="/expenses" className="link" aria-label="Back to all expenses">
            <i className="bi bi-arrow-left" /> Expenses
          </Link>
        }
        title={c.name}
        subtitle={`${c.phone} · ${c.eventCount} event${c.eventCount === 1 ? '' : 's'}`}
        actions={
          <div className="ex-head-actions">
            <button
              className="btn btn-ghost"
              disabled={exporting || d.entries.length === 0}
              onClick={async () => {
                setExporting(true)
                try {
                  await exportCsv(d)
                } catch (e) {
                  toastError(e)
                } finally {
                  setExporting(false)
                }
              }}
            >
              <i className="bi bi-file-earmark-spreadsheet" /> Export
            </button>
            <button className="btn btn-ghost" onClick={() => setAddingCategory(true)}>
              <i className="bi bi-tags" /> Add category
            </button>
            <button className="btn btn-primary" onClick={() => setAdding(true)}>
              <i className="bi bi-plus-lg" /> Add expenses
            </button>
          </div>
        }
      />

      <Card flush title="Expense entries" action={d.entries.length ? <ExpenseStatusCell status={d.totals.status ?? 'PAID'} pendingPaise={d.totals.pendingPaise} /> : undefined}>
        {d.entries.length === 0 ? (
          <EmptyState
            icon="wallet2"
            title="No expenses for this customer yet"
            action={
              <button className="btn btn-primary" onClick={() => setAdding(true)}>
                <i className="bi bi-plus-lg" /> Add expenses
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table ex-table" data-testid="expense-entries">
              <thead>
                <tr>
                  <th className="ex-c-sno">S.No</th>
                  <th>Date</th>
                  <th>Event</th>
                  <th>Expenses</th>
                  <th className="num">Amount</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {d.entries.map((e, i) => (
                  <tr key={e.id}>
                    <td className="ex-c-sno">{i + 1}</td>
                    <td>{formatDate(e.date)}</td>
                    <td>{e.event?.title ?? <span className="muted">General</span>}</td>
                    <td>
                      <button className="btn btn-sm btn-ghost ex-items-btn" onClick={() => setViewing(e.id)} aria-label={`Expenses on ${formatDate(e.date)}: ${e.itemCount} item${e.itemCount === 1 ? '' : 's'}`}>
                        <i className="bi bi-list-ul" /> Expenses <span className="ex-count">{e.itemCount}</span>
                      </button>
                      {e.status === 'PENDING' && <span className="pill pill-warning ex-row-pill">Pending</span>}
                    </td>
                    <td className="num cell-main">{formatMoney(e.totalPaise)}</td>
                    <td className="num">
                      <div className="row-actions">
                        <button className="icon-btn" aria-label={`Edit expense entry of ${formatDate(e.date)}`} title="Edit" onClick={() => setEditing(e.id)}>
                          <i className="bi bi-pencil" />
                        </button>
                        <button className="icon-btn ex-danger" aria-label={`Delete expense entry of ${formatDate(e.date)}`} title="Delete" onClick={() => void remove(e)}>
                          <i className="bi bi-trash" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="ex-total-row" data-testid="expense-total-row">
                  <td />
                  <td colSpan={3}>Total</td>
                  <td className="num" data-testid="expense-grand-total">
                    {formatMoney(d.totals.totalPaise)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      {adding && <ExpenseFormModal open onClose={() => setAdding(false)} customer={{ id: c.id, name: c.name, phone: c.phone }} />}
      {editing && <ExpenseFormModal key={editing} open onClose={() => setEditing(null)} editId={editing} />}
      <ExpenseItemsModal
        entryId={viewing}
        onClose={() => setViewing(null)}
        onEdit={(id) => {
          setViewing(null)
          setEditing(id)
        }}
      />
      <CategoryModal open={addingCategory} onClose={() => setAddingCategory(false)} />
    </div>
  )
}

export default ExpenseCustomer
