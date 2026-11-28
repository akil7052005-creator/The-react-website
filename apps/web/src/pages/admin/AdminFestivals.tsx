import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  FESTIVAL_GREETING_STATUS_LABELS,
  FESTIVAL_ICONS,
  FESTIVAL_MESSAGE_MAX,
  FESTIVAL_SUGGESTIONS,
  FESTIVAL_TITLE_MAX,
  formatIstTime12h,
  formatReminderDate,
  istDateTime,
  todayIST,
  toIstParts,
  type FestivalGreetingDto,
  type FestivalGreetingListDto,
  type FestivalIcon,
} from '@weddyzone/shared'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { FieldShell, SubmitButton } from '../../components/form/form'
import { Modal, useConfirm } from '../../components/Modal'
import { TimePicker12h } from '../../components/reminders/TimePicker12h'
import { Card, CardSkeleton, EmptyState, ErrorState, PageHeader } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'

const KEY = ['admin', 'festival-greetings'] as const
const STATUS_TONE = { SCHEDULED: 'pill-info', SENDING: 'pill-info', SENT: 'pill-success', CANCELLED: 'pill-neutral' } as const
const when = (iso: string) => `${formatReminderDate(toIstParts(new Date(iso)).date)}, ${formatIstTime12h(iso)}`

/** The next date (India) of a fixed-date festival ("12-25"), this year or next. */
function nextFixedDate(monthDay: string) {
  const today = todayIST()
  const thisYear = `${today.slice(0, 4)}-${monthDay}`
  return thisYear >= today ? thisYear : `${Number(today.slice(0, 4)) + 1}-${monthDay}`
}

/** What the studios will see in their bell. */
function BellPreview({ title, message, icon }: { title: string; message: string; icon: string }) {
  return (
    <div className="fg-preview" aria-label="Preview in the studio's bell">
      <span className="fg-preview-label">
        <i className="bi bi-bell" aria-hidden="true" /> Preview in each studio’s bell
      </span>
      <div className="notif-item unread fg-preview-item">
        <span className="stat-icon tone-wine">
          <i className={`bi bi-${icon}`} />
        </span>
        <span>
          <strong>{title || 'Title'}</strong> {message || 'Your message'}
          <time>just now</time>
        </span>
      </div>
    </div>
  )
}

function GreetingForm({ editing, studioCount, onClose }: { editing: FestivalGreetingDto | null; studioCount: number; onClose: () => void }) {
  const qc = useQueryClient()
  const start = editing ? toIstParts(new Date(editing.sendAt)) : null
  const [title, setTitle] = useState(editing?.title ?? '')
  const [message, setMessage] = useState(editing?.message ?? '')
  const [icon, setIcon] = useState<FestivalIcon>((editing?.icon as FestivalIcon) ?? 'stars')
  const [sendNow, setSendNow] = useState(false)
  const [date, setDate] = useState(start?.date ?? '')
  const [time, setTime] = useState(start?.time ?? '09:00')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const save = useMutation({
    mutationFn: (body: object) => (editing ? api.put<FestivalGreetingDto>(`/admin/festival-greetings/${editing.id}`, body) : api.post<FestivalGreetingDto>('/admin/festival-greetings', body)),
    onSuccess: async (g) => {
      await qc.invalidateQueries({ queryKey: KEY })
      toast.success(g.status === 'SENT' ? `“${g.title}” sent to ${g.recipientCount ?? 0} studios` : `“${g.title}” scheduled for ${when(g.sendAt)}`)
      onClose()
    },
    onError: (e) => {
      if (isApiError(e) && e.fields) setErrors(e.fields)
      toastError(e)
    },
  })

  const pick = (s: (typeof FESTIVAL_SUGGESTIONS)[number]) => {
    setTitle(s.title)
    setMessage(s.message)
    setIcon(s.icon)
    if (s.fixed) setDate(nextFixedDate(s.fixed))
    setErrors({})
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!title.trim()) errs.title = 'Title is required'
    if (!message.trim()) errs.message = 'Message is required'
    if (!sendNow) {
      if (!date) errs.date = 'Choose a date, or Send now'
      if (!time) errs.time = 'Choose the hour, minute and AM or PM'
      else if (date && istDateTime(date, time).getTime() <= Date.now()) errs.time = 'Pick a time later than now'
    }
    setErrors(errs)
    if (Object.keys(errs).length) return
    save.mutate({ title, message, icon, sendNow, ...(sendNow ? {} : { date, time }) })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Edit festival greeting' : 'New festival greeting'}
      subtitle={`Shown in the bell of ${studioCount} studio${studioCount === 1 ? '' : 's'}.`}
      icon="stars"
      size="lg"
      busy={save.isPending}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="fg-form" icon={sendNow ? 'send' : 'alarm'}>
            {sendNow ? 'Send now' : editing ? 'Save greeting' : 'Schedule greeting'}
          </SubmitButton>
        </>
      }
    >
      <form id="fg-form" noValidate onSubmit={submit} data-testid="festival-form">
        {!editing && (
          <div className="fg-suggest" role="group" aria-label="Start from a festival">
            {FESTIVAL_SUGGESTIONS.map((s) => (
              <button key={s.name} type="button" className="rm-chip fg-chip" onClick={() => pick(s)}>
                <i className={`bi bi-${s.icon}`} aria-hidden="true" /> {s.name}
              </button>
            ))}
          </div>
        )}
        <div className="form-grid">
          <FieldShell label="Title" htmlFor="fg-title" required error={errors.title} counter={{ value: title.length, max: FESTIVAL_TITLE_MAX }}>
            <input id="fg-title" value={title} maxLength={FESTIVAL_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="Happy Diwali!" />
          </FieldShell>
          <FieldShell label="Icon" required>
            <div className="fg-icons" role="radiogroup" aria-label="Icon">
              {FESTIVAL_ICONS.map((i) => (
                <button key={i.icon} type="button" role="radio" aria-checked={icon === i.icon} aria-label={i.label} title={i.label} className={`fg-icon${icon === i.icon ? ' on' : ''}`} onClick={() => setIcon(i.icon)}>
                  <i className={`bi bi-${i.icon}`} aria-hidden="true" />
                </button>
              ))}
            </div>
          </FieldShell>
          <FieldShell label="Message" htmlFor="fg-message" required full error={errors.message} counter={{ value: message.length, max: FESTIVAL_MESSAGE_MAX }}>
            <textarea id="fg-message" rows={3} value={message} maxLength={FESTIVAL_MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
          </FieldShell>
        </div>

        <BellPreview title={title} message={message} icon={icon} />

        <fieldset className="rm-when">
          <legend>When</legend>
          <div className="rm-choice" role="radiogroup" aria-label="When to send">
            <label className="rm-choice-opt">
              <input type="radio" name="fg-when" checked={!sendNow} onChange={() => setSendNow(false)} />
              <span>Schedule</span>
            </label>
            <label className="rm-choice-opt">
              <input type="radio" name="fg-when" checked={sendNow} onChange={() => setSendNow(true)} />
              <span>Send now</span>
            </label>
          </div>
          {!sendNow && (
            <div className="rm-when-row">
              <FieldShell label="Date" htmlFor="fg-date" required error={errors.date}>
                <input id="fg-date" type="date" min={todayIST()} value={date} onChange={(e) => (setDate(e.target.value), setErrors(({ date: _d, ...r }) => r))} />
              </FieldShell>
              <FieldShell label="Time (India)" htmlFor="fg-time" required error={errors.time}>
                <TimePicker12h id="fg-time" value={time} invalid={Boolean(errors.time)} onChange={(v) => (setTime(v), setErrors(({ time: _t, ...r }) => r))} />
              </FieldShell>
            </div>
          )}
        </fieldset>
        <p className="muted rm-note">It appears in every studio’s bell (the notifications at the top of their screen). Studios can turn festival greetings off in Settings → Notifications.</p>
      </form>
    </Modal>
  )
}

/** /admin/festivals: greetings from Wedmanage that appear in every studio's bell on festival days. */
function AdminFestivals() {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const list = useQuery({ queryKey: KEY, queryFn: () => api.get<FestivalGreetingListDto>('/admin/festival-greetings') })
  const [editing, setEditing] = useState<FestivalGreetingDto | 'new' | null>(null)
  const rows = list.data?.data ?? []
  const studioCount = list.data?.studioCount ?? 0

  const cancel = (g: FestivalGreetingDto) =>
    confirm({
      title: 'Cancel this greeting?',
      message: `“${g.title}” won't be sent on ${when(g.sendAt)}.`,
      confirmLabel: 'Cancel greeting',
      cancelLabel: 'Keep it',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/admin/festival-greetings/${g.id}`)
          await qc.invalidateQueries({ queryKey: KEY })
          toast.success('Greeting cancelled')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Manage"
        title="Festival greetings"
        subtitle="Wish every studio on Diwali, Pongal, Christmas and other festivals. Greetings appear in their bell at the time you choose."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <i className="bi bi-plus-lg" /> New greeting
          </button>
        }
      />
      <Card title="Greetings" subtitle={list.data ? `Each greeting reaches ${studioCount} studio${studioCount === 1 ? '' : 's'} (studios that turned festival greetings off are left out).` : undefined} flush>
        {list.isPending ? (
          <CardSkeleton rows={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="stars"
            title="No festival greetings yet"
            text="Schedule one for the next festival, and every studio sees it in their bell that morning."
            action={
              <button className="btn btn-primary" onClick={() => setEditing('new')}>
                <i className="bi bi-plus-lg" /> New greeting
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table rm-table" data-testid="festival-table">
              <thead>
                <tr>
                  <th className="rm-c-sno">S.No</th>
                  <th>Greeting</th>
                  <th>When</th>
                  <th>Status</th>
                  <th className="rm-c-act">Edit</th>
                  <th className="rm-c-act">Cancel</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((g, i) => {
                  const open = g.status === 'SCHEDULED'
                  return (
                    <tr key={g.id}>
                      <td className="rm-c-sno">{i + 1}</td>
                      <td className="rm-msg-cell">
                        <strong className="rm-name">
                          <i className={`bi bi-${g.icon}`} aria-hidden="true" /> {g.title}
                        </strong>
                        <span className="rm-sub">{g.message}</span>
                      </td>
                      <td className="rm-nowrap">{when(g.sentAt ?? g.sendAt)}</td>
                      <td>
                        <span className={`pill ${STATUS_TONE[g.status]}`}>{FESTIVAL_GREETING_STATUS_LABELS[g.status]}</span>
                        {g.status === 'SENT' && g.recipientCount !== null && <span className="rm-sub">to {g.recipientCount} studios</span>}
                      </td>
                      <td className="rm-c-act">
                        <button className="icon-btn" disabled={!open} onClick={() => setEditing(g)} aria-label={`Edit ${g.title}`} title={open ? undefined : 'Only a scheduled greeting can be edited'}>
                          <i className="bi bi-pencil" />
                        </button>
                      </td>
                      <td className="rm-c-act">
                        <button className="icon-btn rm-danger" disabled={!open} onClick={() => void cancel(g)} aria-label={`Cancel ${g.title}`} title={open ? undefined : 'Already sent'}>
                          <i className="bi bi-x-circle" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <GreetingForm key={editing === 'new' ? 'new' : editing.id} editing={editing === 'new' ? null : editing} studioCount={studioCount} onClose={() => setEditing(null)} />}
    </div>
  )
}

export default AdminFestivals
