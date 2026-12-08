import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  PLACEHOLDER_LABELS,
  renderTeamMessage,
  TEAM_MESSAGE_LABELS,
  TEAM_PLACEHOLDERS,
  TEAM_RECIPIENT_LABELS,
  TEAM_SAMPLE_VALUES,
  teamForbiddenPlaceholders,
  type TeamMessageKind,
  type TeamTemplateDto,
} from '@weddyzone/shared'
import { useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { SubmitButton } from '../form/form'
import { Modal, useConfirm } from '../Modal'
import { ErrorState, TableSkeleton } from '../ui'
import { teamKeys, useTeamLive, useTeamTemplates } from './teamApi'

const EXTRA_LABELS: Record<string, string> = {
  customer_name: 'Customer name',
  customer_phone: 'Customer phone',
  captain_name: 'Captain name',
  captain_phone: 'Captain phone',
  member_name: 'Member name',
  category: 'Category',
  team_list: 'Team list',
}
const WHO: Record<TeamMessageKind, string> = {
  CUSTOMER: 'To the customer: the captain’s name and number only.',
  CAPTAIN: 'To the captain: the customer’s number and the team list.',
  MEMBER: 'To each member: the captain’s details (never the customer’s number).',
}

function TeamTemplateModal({ kind, initial, onSave, onClose }: { kind: TeamMessageKind; initial: string; onSave: (body: string) => Promise<unknown>; onClose: () => void }) {
  const [body, setBody] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (k: string) => {
    const el = ref.current
    const token = `{${k}}`
    const start = el?.selectionStart ?? body.length
    const end = el?.selectionEnd ?? body.length
    setBody(`${body.slice(0, start)}${token}${body.slice(end)}`)
    requestAnimationFrame(() => el?.focus())
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const bad = teamForbiddenPlaceholders(kind, body)
    if (!body.trim()) return setError('Enter the message')
    if (bad.length) return setError(`This message can’t use ${bad.map((b) => `{${b}}`).join(', ')}`)
    setBusy(true)
    try {
      await onSave(body)
      onClose()
    } catch (err) {
      setError(isApiError(err) ? (err.fields?.body ?? err.message) : 'Could not save')
      toastError(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit “${TEAM_MESSAGE_LABELS[kind]}”`}
      subtitle={WHO[kind]}
      icon="chat-square-text"
      size="lg"
      busy={busy}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <SubmitButton busy={busy} form="tm-tpl-form" icon="check2">
            Save template
          </SubmitButton>
        </>
      }
    >
      <form id="tm-tpl-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className={`field full rm-message${error ? ' has-error' : ''}`}>
          <label htmlFor="tm-tpl-body">Message</label>
          <div className="rm-chips" role="group" aria-label="Insert a value">
            {TEAM_PLACEHOLDERS[kind].map((k) => (
              <button key={k} type="button" className="rm-chip" onClick={() => insert(k)} aria-label={`Insert ${EXTRA_LABELS[k] ?? PLACEHOLDER_LABELS[k] ?? k}`}>
                {`{${k}}`}
              </button>
            ))}
          </div>
          <textarea id="tm-tpl-body" ref={ref} rows={4} maxLength={1000} value={body} onChange={(e) => (setBody(e.target.value), setError(''))} aria-invalid={Boolean(error) || undefined} />
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="rm-preview" aria-live="polite">
            <span className="rm-preview-label">
              <i className="bi bi-whatsapp" aria-hidden="true" /> Preview
            </span>
            <p>{renderTeamMessage(kind, body, TEAM_SAMPLE_VALUES)}</p>
          </div>
        </div>
      </form>
    </Modal>
  )
}

function TemplateTable({ rows, onEdit, onReset }: { rows: (TeamTemplateDto & { edited?: boolean })[]; onEdit: (t: TeamTemplateDto) => void; onReset?: (t: TeamTemplateDto) => void }) {
  return (
    <div className="table-wrap">
      <table className="table rm-table" data-testid="team-templates-table">
        <thead>
          <tr>
            <th>Template name</th>
            <th>Message</th>
            <th>Sent to</th>
            <th className="rm-c-act">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.kind}>
              <td>
                <strong className="rm-name">{TEAM_MESSAGE_LABELS[t.kind]}</strong>
                <span className={`pill ${t.edited ? 'pill-warning' : 'pill-info'} dt-badge`}>{t.edited ? 'Edited' : 'Wedmanage default'}</span>
                <span className="rm-sub">On the spot (not scheduled)</span>
              </td>
              <td className="rm-msg-cell">{t.body}</td>
              <td>{TEAM_RECIPIENT_LABELS[t.kind]}</td>
              <td className="rm-c-act rm-nowrap">
                <button className="icon-btn" onClick={() => onEdit(t)} aria-label={`Edit template ${TEAM_MESSAGE_LABELS[t.kind]}`}>
                  <i className="bi bi-pencil" />
                </button>
                {onReset && t.edited && (
                  <button className="icon-btn" onClick={() => onReset(t)} aria-label={`Reset ${TEAM_MESSAGE_LABELS[t.kind]} to default`}>
                    <i className="bi bi-arrow-counterclockwise" />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Reminders → Team → Templates: the three team messages (the studio's own wording, or the default). */
export function TeamTemplates() {
  const live = useTeamLive()
  const q = useTeamTemplates()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<TeamTemplateDto | null>(null)
  if (!live) return null
  const save = async (kind: TeamMessageKind, body: string) => {
    await api.put(`/team/templates/${kind}`, { body })
    await qc.invalidateQueries({ queryKey: teamKeys.templates })
    toast.success('Template saved')
  }
  const reset = (t: TeamTemplateDto) =>
    confirm({
      title: `Reset “${TEAM_MESSAGE_LABELS[t.kind]}” to default?`,
      message: 'Your wording is removed and Wedmanage’s is used again.',
      confirmLabel: 'Reset to default',
      tone: 'danger',
      onConfirm: async () => {
        await api.delete(`/team/templates/${t.kind}`)
        await qc.invalidateQueries({ queryKey: teamKeys.templates })
        toast.success('Back to the default')
      },
    })
  return (
    <section className="dt-studio" aria-label="Team messages">
      <h3 className="dt-studio-title">Team messages</h3>
      <p className="muted">Sent right after you assign or update a booking’s team. While a Team template such as “Team assigned” is on, the Captain and members get that instead of their message here; the customer’s message is the same.</p>
      {q.isPending ? <TableSkeleton rows={3} cols={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <TemplateTable rows={q.data} onEdit={setEditing} onReset={(t) => void reset(t)} />}
      {editing && <TeamTemplateModal kind={editing.kind} initial={editing.body} onSave={(b) => save(editing.kind, b)} onClose={() => setEditing(null)} />}
    </section>
  )
}

/** Admin → Reminder templates → Team: the wording every studio gets (unless it has its own). */
export function AdminTeamTemplates() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'team-templates'], queryFn: () => api.get<{ kind: TeamMessageKind; body: string; builtIn: string }[]>('/admin/team-templates') })
  const [editing, setEditing] = useState<TeamTemplateDto | null>(null)
  const rows: TeamTemplateDto[] = (q.data ?? []).map((t) => ({ kind: t.kind, body: t.body, edited: t.body !== t.builtIn, defaultBody: t.builtIn }))
  return (
    <div className="rm-card-pad">
      <p className="muted">On-the-spot messages sent when a studio assigns or updates a booking’s team (Manual, not scheduled).</p>
      {q.isPending ? <TableSkeleton rows={3} cols={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <TemplateTable rows={rows} onEdit={setEditing} />}
      {editing && (
        <TeamTemplateModal
          kind={editing.kind}
          initial={editing.body}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            await api.put(`/admin/team-templates/${editing.kind}`, { body })
            await qc.invalidateQueries({ queryKey: ['admin', 'team-templates'] })
            toast.success('Template saved')
          }}
        />
      )}
    </div>
  )
}
