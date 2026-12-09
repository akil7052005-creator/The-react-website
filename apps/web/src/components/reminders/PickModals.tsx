import { useQuery } from '@tanstack/react-query'
import type { BookingDto, Paginated, SelectionDto } from '@weddyzone/shared'
import { useState, type ReactNode } from 'react'
import { useDebounced } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { formatDate } from '../../utils/format'
import { Modal } from '../Modal'
import { ErrorState, TableSkeleton } from '../ui'
import { useTeamAssignments } from '../team/teamApi'
import { selectionWasSent } from './SelectionReminder'

const LIMIT = 8

interface Row {
  id: string
  name: string
  sub: string
  /** Why it can't be chosen (shown instead of Choose). */
  blocked: string | null
}

/** A search box and the matching bookings or projects, each with Choose: the first step of a Reminders tab's Add reminder. */
function PickModal({ title, label, rows, pending, error, retry, search, onSearch, onChoose, onClose, empty }: {
  title: string
  label: string
  rows: Row[]
  pending: boolean
  error: unknown
  retry: () => void
  search: string
  onSearch: (v: string) => void
  onChoose: (id: string) => void
  onClose: () => void
  empty: ReactNode
}) {
  return (
    <Modal open onClose={onClose} title={title} icon="bell" size="lg" className="rm-modal">
      <div className="list-toolbar rm-toolbar">
        <label className="search">
          <i className="bi bi-search" />
          <input type="search" autoFocus placeholder={label} value={search} onChange={(e) => onSearch(e.target.value)} aria-label={label} />
        </label>
      </div>
      {pending ? (
        <TableSkeleton rows={4} cols={3} />
      ) : error ? (
        <ErrorState error={error} onRetry={retry} />
      ) : rows.length === 0 ? (
        <p className="muted rm-empty-line">{empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="table rm-table" data-testid="pick-table">
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong className="rm-name">{r.name}</strong>
                    <span className="rm-sub">{r.sub}</span>
                  </td>
                  <td className="rm-c-act rm-nowrap">
                    {r.blocked ? (
                      <span className="muted">{r.blocked}</span>
                    ) : (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => onChoose(r.id)} aria-label={`Choose ${r.name}`}>
                        Choose
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}

/** Choose a booking (Customer and Team tabs). `needTeam`: only bookings with an assigned team can be chosen. */
export function PickBookingModal({ title, needTeam = false, onPick, onClose }: { title: string; needTeam?: boolean; onPick: (b: BookingDto) => void; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const list = useQuery({
    queryKey: ['reminders', 'bookings', { search: q, status: '', page: 1, limit: LIMIT }],
    queryFn: () => api.get<Paginated<BookingDto>>('/bookings', { search: q, status: '', page: 1, limit: LIMIT }),
    placeholderData: (prev) => prev,
  })
  const bookings = list.data?.data ?? []
  const team = useTeamAssignments(needTeam ? bookings.map((b) => b.id) : [])
  const rows: Row[] = bookings.map((b) => ({
    id: b.id,
    name: b.customerName,
    sub: `${b.eventName} · ${formatDate(b.eventDate)}`,
    blocked: needTeam && !team.assigned.has(b.id) ? 'No team yet' : null,
  }))
  return (
    <PickModal
      title={title}
      label="Search name or phone"
      rows={rows}
      pending={list.isPending}
      error={list.isError ? list.error : null}
      retry={() => void list.refetch()}
      search={search}
      onSearch={setSearch}
      onChoose={(id) => onPick(bookings.find((b) => b.id === id)!)}
      onClose={onClose}
      empty={q ? 'No bookings match.' : 'No bookings yet.'}
    />
  )
}

/** Choose a project (Photo Selection tab); its photos must have been sent. */
export function PickProjectModal({ title, onPick, onClose }: { title: string; onPick: (s: SelectionDto) => void; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const list = useQuery({
    queryKey: ['selections', { search: q, status: '', page: 1, sort: '', limit: LIMIT }],
    queryFn: () => api.get<Paginated<SelectionDto>>('/selections', { search: q, page: 1, limit: LIMIT }),
    placeholderData: (prev) => prev,
  })
  const projects = list.data?.data ?? []
  const rows: Row[] = projects.map((s) => ({
    id: s.id,
    name: s.client.name,
    sub: s.eventDate ? `${s.event.title} · ${formatDate(s.eventDate)}` : s.event.title,
    blocked: selectionWasSent(s) ? null : 'Send the photos first',
  }))
  return (
    <PickModal
      title={title}
      label="Search name, phone or event"
      rows={rows}
      pending={list.isPending}
      error={list.isError ? list.error : null}
      retry={() => void list.refetch()}
      search={search}
      onSearch={setSearch}
      onChoose={(id) => onPick(projects.find((s) => s.id === id)!)}
      onClose={onClose}
      empty={q ? 'No projects match.' : 'No projects yet.'}
    />
  )
}
