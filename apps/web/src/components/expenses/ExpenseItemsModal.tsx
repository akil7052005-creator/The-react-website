import { EXPENSE_PAYMENT_MODE_LABELS, EXPENSE_STATUS_LABELS } from '@weddyzone/shared'
import { fileUrl } from '../../lib/env'
import { formatDate, formatMoney } from '../../utils/format'
import { Modal } from '../Modal'
import { ErrorState, Skeleton } from '../ui'
import { useExpenseEntry } from './expensesApi'

/** "Expenses" on a row: that entry's items in the order they were added, read-only, with its total. */
export function ExpenseItemsModal({ entryId, onClose, onEdit }: { entryId: string | null; onClose: () => void; onEdit: (id: string) => void }) {
  const q = useExpenseEntry(entryId)
  const e = q.data
  const title = e ? `${e.event?.title ?? 'General'} · ${formatDate(e.date)}` : 'Expenses'
  return (
    <Modal
      open={Boolean(entryId)}
      onClose={onClose}
      title={title}
      icon="receipt"
      size="md"
      className="ex-modal"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button className="btn btn-primary" onClick={() => entryId && onEdit(entryId)} disabled={!e}>
            <i className="bi bi-pencil" /> Edit
          </button>
        </>
      }
    >
      {q.isPending ? (
        <Skeleton height={160} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : e ? (
        <div className="stack ex-items" data-testid="expense-items">
          <div className="table-wrap">
            <table className="table ex-items-table">
              <thead>
                <tr>
                  <th className="ex-c-sno">#</th>
                  <th>Category</th>
                  <th className="num">Amount</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {e.items.map((i, n) => (
                  <tr key={i.id}>
                    <td className="ex-c-sno">{n + 1}</td>
                    <td>{i.category.name}</td>
                    <td className="num">{formatMoney(i.amountPaise)}</td>
                    <td className="ex-note">{i.note ?? <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="ex-total-row">
                  <td />
                  <td>Total</td>
                  <td className="num" data-testid="items-total">
                    {formatMoney(e.totalPaise)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <dl className="facts ex-facts">
            <dt>Payment mode</dt>
            <dd>{EXPENSE_PAYMENT_MODE_LABELS[e.paymentMode]}</dd>
            <dt>Status</dt>
            <dd>
              <span className={`pill pill-${e.status === 'PAID' ? 'success' : 'warning'}`}>{EXPENSE_STATUS_LABELS[e.status]}</span>
            </dd>
            <dt>Bills</dt>
            <dd>
              {e.attachments.length ? (
                <ul className="ex-bills">
                  {e.attachments.map((a) => (
                    <li key={a.id}>
                      <a href={fileUrl(a.fileUrl)} target="_blank" rel="noreferrer" className="link">
                        <i className={`bi bi-${a.mimeType === 'application/pdf' ? 'file-earmark-pdf' : 'file-earmark-image'}`} /> {a.fileName}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="muted">None</span>
              )}
            </dd>
          </dl>
        </div>
      ) : null}
    </Modal>
  )
}
