import { useQuery } from '@tanstack/react-query'
import { INVOICE_STATUS_LABELS, taxWasOffWhenMade, type InvoiceDto, type InvoiceSummaryDto, type Paginated } from '@weddyzone/shared'
import { Fragment, useState } from 'react'
import {
  PageHeader,
  Card,
  StatCard,
  StatusPill,
  Avatar,
  FeatureTooltip,
  EmptyState,
  ErrorState,
  TableSkeleton,
  Pagination,
} from '../components/ui'
import { CreateInvoiceModal } from '../components/billing/CreateInvoiceModal'
import { useShowTaxLines } from '../components/billing/useTaxLines'
import { InvoiceDetailModal, RecordPaymentModal, useInvoiceActions } from '../components/billing/InvoiceDialogs'
import { formatDate, formatMoney } from '../utils/format'
import { featureInfo } from '../data/featureInfo'
import { useDebouncedUrlSearch, useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'

const filters: { key: string; label: string; count: keyof InvoiceSummaryDto['counts'] }[] = [
  { key: '', label: 'All', count: 'all' },
  { key: 'PENDING', label: 'Pending', count: 'pending' },
  { key: 'OVERDUE', label: 'Overdue', count: 'overdue' },
  { key: 'PAID', label: 'Paid', count: 'paid' },
]

function Billing() {
  const [url, setUrl] = useUrlState({ status: '', search: '', page: '1', invoice: '', create: '' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const [paying, setPaying] = useState<InvoiceDto | null>(null)
  /** Invoices whose "View history" is open. */
  const [history, setHistory] = useState<Set<string>>(new Set())
  const toggleHistory = (id: string) =>
    setHistory((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  // Settings → Billing & tax: the "GST Ready" badge and "(incl. GST)" only while tax is on.
  const taxOn = useShowTaxLines()
  const page = Math.max(1, Number(url.page) || 1)
  const actions = useInvoiceActions(setPaying)

  const summary = useQuery({ queryKey: ['invoices-summary'], queryFn: () => api.get<InvoiceSummaryDto>('/invoices/summary') })
  const list = useQuery({
    queryKey: ['invoices', { status: url.status, search: url.search, page }],
    queryFn: () => api.get<Paginated<InvoiceDto>>('/invoices', { status: url.status, search: url.search, page, limit: 10 }),
    placeholderData: (prev) => prev,
  })
  const s = summary.data
  const rows = list.data?.data ?? []
  const money = (paise: number | undefined) => (paise === undefined ? '—' : formatMoney(paise))
  // Outstanding is everything still owed: what is not yet due plus what is already overdue (the API keeps them apart).
  const owedPaise = s ? s.outstandingPaise + s.overduePaise : undefined

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Business Suite"
        featureBadge={taxOn ? 'GST Ready · SAC Code 9983' : undefined}
        title="Billing & Invoicing"
        subtitle="Professional GST-ready photography invoices for every wedding. Send on WhatsApp and collect payments faster."
        actions={
          <FeatureTooltip
            title={taxOn ? 'Create GST Invoice' : 'Create Invoice'}
            badge="Quick Bill"
            icon="plus-circle"
            summary={taxOn ? 'Create a printable invoice with automated GST breakdown and milestone payments.' : 'Create a printable invoice with milestone payments.'}
            position="bottom"
            width={280}
          >
            <button className="btn btn-primary" onClick={() => setUrl({ create: '1' })}>
              <i className="bi bi-plus-lg" />
              Create Invoice
            </button>
          </FeatureTooltip>
        }
      />

      <div className="grid grid-2">
        <StatCard
          icon="hourglass-split"
          label="Outstanding"
          value={money(owedPaise)}
          sub={s && s.overduePaise > 0 ? `of which ${money(s.overduePaise)} overdue` : undefined}
          tone={s && s.overduePaise > 0 ? 'wine' : 'gold'}
          tooltip={{
            title: 'Balances Awaiting Payment',
            badge: `${money(owedPaise)} Outstanding`,
            icon: 'hourglass-split',
            summary: 'Everything still owed on your invoices, including any that are past their due date.',
            highlights: [`${s?.counts.pending ?? 0} invoice(s) not yet due`, `${s?.counts.overdue ?? 0} overdue invoice(s)`],
            tip: 'Send a gentle WhatsApp nudge on an overdue invoice.',
          }}
        />
        <StatCard
          icon="check2-circle"
          label="Collected"
          value={money(s?.collectedPaise)}
          tone="green"
          tooltip={{
            title: 'Revenue Collected This Period',
            badge: `${money(s?.collectedPaise)} Collected`,
            icon: 'check2-circle',
            summary: 'Total payments successfully reconciled and verified in your studio account.',
            highlights: ['100% tax compliant', 'Ready for monthly CA filing'],
          }}
        />
      </div>

      <Card
        title="Invoice History"
        subtitle="Point cursor at status or amount for payment breakdown"
        feature={featureInfo.billing}
        flush
        action={
          <div className="tabs" role="tablist">
            {filters.map((f) => (
              <button key={f.label} role="tab" aria-selected={url.status === f.key} className={url.status === f.key ? 'on' : ''} onClick={() => setUrl({ status: f.key })}>
                {f.label}
                {s && <span className="tab-count">({s.counts[f.count]})</span>}
              </button>
            ))}
          </div>
        }
      >
        <div className="list-toolbar">
          <label className="search">
            <i className="bi bi-search" />
            <input type="search" placeholder="Search invoice number, client or event" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search invoices" />
          </label>
        </div>
        {list.isPending ? (
          <TableSkeleton rows={6} cols={7} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          url.status || url.search ? (
            <EmptyState icon="search" title="No invoices match" text="Try another tab or search." action={<button className="btn btn-ghost" onClick={() => setUrl({ status: '', search: '' })}>Clear filters</button>} />
          ) : (
            <EmptyState
              icon="receipt"
              title="No invoices yet"
              text={taxOn ? 'Create your first GST invoice — totals, CGST/SGST or IGST and numbering are automatic.' : 'Create your first invoice — totals and numbering are automatic.'}
              action={
                <button className="btn btn-primary" onClick={() => setUrl({ create: '1' })}>
                  <i className="bi bi-plus-lg" /> Create Invoice
                </button>
              }
            />
          )
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th className="num">
                    <FeatureTooltip title="Invoice Amount" summary={taxOn ? 'Total amount including GST (SAC 998386, photography services).' : 'Total amount of the invoice.'} position="top" width={240}>
                      <span className="table-th-interactive">
                        {taxOn ? 'Amount (incl. GST)' : 'Amount'} <i className="bi bi-info-circle" />
                      </span>
                    </FeatureTooltip>
                  </th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const open = !inv.replacedBy && (inv.status === 'PENDING' || inv.status === 'OVERDUE')
                  const earlier = inv.earlier ?? []
                  const showHistory = history.has(inv.id)
                  // Tax lines in the hover only for an invoice that was made with tax on (or from before the toggle existed).
                  const taxLines = !taxWasOffWhenMade(inv)
                  return (
                    <Fragment key={inv.id}>
                    <tr>
                      <td className="mono">
                        <button className="table-th-interactive link-plain" onClick={() => setUrl({ invoice: inv.id })} title="Open invoice">
                          {inv.number}
                        </button>
                        {inv.replacedBy && <div className="muted">Replaced by {inv.replacedBy.number}</div>}
                        {earlier.length > 0 && (
                          <button type="button" className="link inv-history-link" aria-expanded={showHistory} onClick={() => toggleHistory(inv.id)}>
                            {showHistory ? 'Hide history' : `View history (${earlier.length} earlier)`}
                          </button>
                        )}
                      </td>
                      <td>
                        <div className="person">
                          <Avatar name={inv.client.name} size={30} />
                          {inv.client.name}
                        </div>
                      </td>
                      <td>{formatDate(inv.issueDate)}</td>
                      <td>{formatDate(inv.dueDate)}</td>
                      <td className="num cell-main">
                        <FeatureTooltip
                          title={inv.number}
                          summary={`${taxLines ? `Taxable ${formatMoney(inv.subtotalPaise)} + ${inv.supplyType === 'INTRA' ? `CGST ${formatMoney(inv.cgstPaise)} + SGST ${formatMoney(inv.sgstPaise)}` : `IGST ${formatMoney(inv.igstPaise)}`}. ` : ''}Paid ${formatMoney(inv.amountPaidPaise)}, balance ${formatMoney(inv.balancePaise)}.`}
                          position="top"
                          width={260}
                        >
                          <span>{formatMoney(inv.totalPaise)}</span>
                        </FeatureTooltip>
                      </td>
                      <td>
                        <StatusPill status={INVOICE_STATUS_LABELS[inv.status]} />
                      </td>
                      <td className="num">
                        <div className="row-actions">
                          <button className="icon-btn" aria-label={`Print ${inv.number}`} title="View / print (Save as PDF)" onClick={() => actions.print(inv)}>
                            <i className="bi bi-download" />
                          </button>
                          {inv.status !== 'CANCELLED' && (
                            <button className="icon-btn" aria-label={`Send ${inv.number} on WhatsApp`} title="Share on WhatsApp" onClick={() => actions.whatsapp(inv)}>
                              <i className="bi bi-whatsapp" />
                            </button>
                          )}
                          {open && (
                            <button className="icon-btn" aria-label={`Record payment for ${inv.number}`} title="Record payment" onClick={() => setPaying(inv)}>
                              <i className="bi bi-cash-coin" />
                            </button>
                          )}
                          <button className="icon-btn" aria-label={`More actions for ${inv.number}`} title="Details, mark paid, cancel" onClick={() => setUrl({ invoice: inv.id })}>
                            <i className="bi bi-three-dots" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {showHistory &&
                      earlier.map((e) => (
                        <tr key={e.id} className="inv-earlier" data-testid="invoice-earlier">
                          <td className="mono">
                            <button className="table-th-interactive link-plain" onClick={() => setUrl({ invoice: e.id })} title="Open this earlier version">
                              ↳ {e.number}
                            </button>
                          </td>
                          <td className="muted">Earlier version, kept as it was</td>
                          <td>{formatDate(e.issueDate)}</td>
                          <td>{formatDate(e.dueDate)}</td>
                          <td className="num">{formatMoney(e.totalPaise)}</td>
                          <td>
                            <StatusPill status={INVOICE_STATUS_LABELS[e.status]} />
                          </td>
                          <td className="num">
                            <button className="icon-btn" aria-label={`View earlier version ${e.number}`} title="View" onClick={() => setUrl({ invoice: e.id })}>
                              <i className="bi bi-eye" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={page} limit={list.data.meta.limit} total={list.data.meta.total} onPage={(p) => setUrl({ page: String(p) })} />}
      </Card>

      <CreateInvoiceModal open={url.create === '1'} onClose={() => setUrl({ create: '' })} />
      <InvoiceDetailModal id={url.invoice || null} onClose={() => setUrl({ invoice: '' })} onPay={setPaying} />
      <RecordPaymentModal invoice={paying} onClose={() => setPaying(null)} />
      {actions.sendDialog}
    </div>
  )
}

export default Billing
