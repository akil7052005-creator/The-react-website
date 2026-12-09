import { DT_TEAM_TIMING, dtAutoOk, dtHasTime, dtTab, dtTimeLabel, dtTimingLabel, DT_TYPE_LABELS, type DefaultTemplateDto, type DtType } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAdminDefaults, useRefreshAdminDefaults } from '../../components/defaultTemplates/dtApi'
import { DtTemplateForm, type DtFormValues } from '../../components/defaultTemplates/DtTemplateForm'
import { useConfirm } from '../../components/Modal'
import { Card, EmptyState, ErrorState, PageHeader, TableSkeleton, Toggle } from '../../components/ui'
import { useFaceLive } from '../../components/face/faceApi'
import { useTeamLive } from '../../components/team/teamApi'
import { AdminTeamTemplates } from '../../components/team/TeamTemplates'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'

const short = (s: string) => (s.length > 45 ? `${s.slice(0, 45)}…` : s)
const blank = (type: DtType): DtFormValues => ({ name: '', type, message: '', timingType: type === 'TEAM' ? DT_TEAM_TIMING : 'BEFORE_EVENT', days: type === 'TEAM' ? 0 : 1, defaultTime: '10:00', sendingMode: 'MANUAL', active: true })
const payload = (t: DefaultTemplateDto, over: Partial<DtFormValues> = {}) => ({
  name: t.name,
  type: t.type,
  message: t.message,
  timingType: t.timingType,
  days: t.days,
  defaultTime: t.defaultTime,
  sendingMode: t.sendingMode,
  active: t.active,
  ...over,
})

/** /admin/reminder-templates: the ready-made templates every studio gets, and the auto-sending switch. */
export default function AdminReminderTemplates() {
  const q = useAdminDefaults()
  const refresh = useRefreshAdminDefaults()
  const confirm = useConfirm()
  const faceLive = useFaceLive()
  const teamLive = useTeamLive()
  const types: DtType[] = ['CUSTOMER', 'STAFF', 'PHOTO_SELECTION', ...(faceLive ? (['FACE_RECOGNITION'] as const) : []), ...(teamLive ? (['TEAM'] as const) : [])]
  // TEAM_SPOT: the team messages' wording (on the spot), apart from the Team templates.
  const [tab, setTab] = useState<DtType | 'TEAM_SPOT'>('CUSTOMER')
  const [form, setForm] = useState<DefaultTemplateDto | 'new' | null>(null)
  if (!q.live) return <Navigate to="/admin" replace />

  // Listed by tab, as studios see them ("After delivery" under Customer).
  const rows = (q.data?.templates ?? []).filter((t) => dtTab(t.type, t.timingType) === tab)
  const autoOn = q.data?.autoSendingOn ?? true

  const save = async (t: DefaultTemplateDto, over: Partial<DtFormValues>, done: string) => {
    try {
      await api.put(`/admin/default-templates/${t.id}`, payload(t, over))
      await refresh()
      toast.success(done)
    } catch (e) {
      toastError(e)
      throw e
    }
  }

  const switchAuto = () =>
    confirm({
      title: autoOn ? 'Turn auto-sending off?' : 'Turn auto-sending on?',
      message: autoOn
        ? 'No automatic reminders are made or sent for any studio. Unsent ones are held (Paused). Manual reminders still work.'
        : 'Bookings created from now on get automatic reminders. Held reminders still in the future go back to Scheduled.',
      confirmLabel: autoOn ? 'Turn off' : 'Turn on',
      tone: autoOn ? 'danger' : 'primary',
      icon: 'power',
      onConfirm: async () => {
        try {
          const r = await api.put<{ paused: number; resumed: number; cancelled: number }>('/admin/default-templates/settings/auto-sending', { on: !autoOn })
          await refresh()
          toast.success(autoOn ? `Auto-sending off · ${r.paused} reminders paused` : `Auto-sending on · ${r.resumed} reminders resumed`)
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  const switchMode = (t: DefaultTemplateDto) => {
    const next = t.sendingMode === 'AUTO' ? 'MANUAL' : 'AUTO'
    return confirm({
      title: `Make “${t.name}” ${next === 'AUTO' ? 'Auto' : 'Manual'}?`,
      message:
        next === 'AUTO'
          ? 'New bookings get this reminder automatically, for every studio that hasn’t chosen Manual for itself.'
          : t.type === 'CUSTOMER'
            ? 'New bookings still get this reminder at its time, Ready to send: the studio taps Send. It isn’t sent automatically. Reminders already made are not changed.'
            : 'New bookings won’t get it automatically. Reminders already made are not changed.',
      confirmLabel: next === 'AUTO' ? 'Make Auto' : 'Make Manual',
      onConfirm: () => save(t, { sendingMode: next }, `“${t.name}” is now ${next === 'AUTO' ? 'Auto' : 'Manual'}`),
    })
  }

  const remove = (t: DefaultTemplateDto) =>
    confirm({
      title: `Delete “${t.name}”?`,
      message: 'It disappears from every studio. Studios using their own edited copy keep it. Reminders already made are not changed.',
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/admin/default-templates/${t.id}`)
          await refresh()
          toast.success('Template deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  return (
    <div className="stack dt-admin">
      <PageHeader
        title="Reminder templates"
        subtitle="Ready-made templates every studio gets"
        actions={
          <button className="btn btn-primary" onClick={() => setForm('new')}>
            <i className="bi bi-plus-lg" aria-hidden="true" /> Add template
          </button>
        }
      />
      <Card>
        <div className="dt-switch">
          <div>
            <strong>Auto-sending: {autoOn ? 'On' : 'Off'}</strong>
            <p className="muted">For the whole platform. When Off, no automatic reminders are made or sent anywhere (manual reminders still work).</p>
          </div>
          <button type="button" className={`btn ${autoOn ? 'btn-ghost' : 'btn-primary'}`} onClick={() => void switchAuto()} disabled={q.isPending}>
            <i className="bi bi-power" aria-hidden="true" /> {autoOn ? 'Turn off' : 'Turn on'}
          </button>
        </div>
      </Card>
      <Card
        flush
        title="Templates"
        action={
          <div className="tabs admin-tabs" role="tablist" aria-label="Template type">
            {types.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                {DT_TYPE_LABELS[t]}
              </button>
            ))}
            {teamLive && (
              <button role="tab" aria-selected={tab === 'TEAM_SPOT'} className={tab === 'TEAM_SPOT' ? 'on' : ''} onClick={() => setTab('TEAM_SPOT')}>
                Team (on the spot)
              </button>
            )}
          </div>
        }
      >
        {tab === 'TEAM_SPOT' ? (
          <AdminTeamTemplates />
        ) : q.isPending ? (
          <TableSkeleton rows={6} cols={8} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon="bell" title={`No ${DT_TYPE_LABELS[tab as DtType]} templates yet`} />
        ) : (
          <div className="table-wrap">
            <table className="table rm-table" data-testid="dt-admin-table">
              <thead>
                <tr>
                  <th className="rm-c-sno">#</th>
                  <th>Name</th>
                  <th>Message</th>
                  <th>Timing</th>
                  <th>Time</th>
                  <th>Sending</th>
                  <th>Active</th>
                  <th className="rm-c-act">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t, i) => (
                  <tr key={t.id}>
                    <td className="rm-c-sno">{i + 1}</td>
                    <td>
                      <strong className="rm-name">{t.name}</strong>
                    </td>
                    <td className="rm-msg-cell" title={t.message}>
                      {short(t.message)}
                    </td>
                    <td className="rm-nowrap">{dtTimingLabel(t.timingType, t.days)}</td>
                    <td className="rm-nowrap">{dtHasTime(t.timingType) ? dtTimeLabel(t.defaultTime) : '—'}</td>
                    <td>
                      {dtAutoOk(t.type, t.timingType) ? (
                        <button type="button" className={`pill dt-pill ${t.sendingMode === 'AUTO' ? 'pill-success' : 'pill-neutral'}`} onClick={() => void switchMode(t)} aria-label={`${t.name}: ${t.sendingMode === 'AUTO' ? 'Auto' : 'Manual'}. Change`}>
                          {t.sendingMode === 'AUTO' ? 'Auto' : 'Manual'}
                        </button>
                      ) : (
                        <span className="pill pill-neutral dt-pill-off" title="Auto coming later">
                          Manual
                        </span>
                      )}
                    </td>
                    <td>
                      <Toggle checked={t.active} onChange={() => void save(t, { active: !t.active }, t.active ? `“${t.name}” turned off` : `“${t.name}” turned on`).catch(() => undefined)} label={<span className="sr-only">{t.name} active</span>} />
                    </td>
                    <td className="rm-c-act rm-nowrap">
                      <button className="icon-btn" onClick={() => setForm(t)} aria-label={`Edit template ${t.name}`}>
                        <i className="bi bi-pencil" />
                      </button>
                      <button className="icon-btn rm-danger" onClick={() => void remove(t)} aria-label={`Delete template ${t.name}`}>
                        <i className="bi bi-trash" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {form && (
        <DtTemplateForm
          mode="admin"
          title={form === 'new' ? 'Add template' : 'Edit template'}
          initial={form === 'new' ? blank(tab === 'TEAM_SPOT' ? 'CUSTOMER' : tab) : { ...payload(form) }}
          lockType={form !== 'new'}
          types={types}
          onClose={() => setForm(null)}
          onSave={async (v) => {
            if (form === 'new') await api.post('/admin/default-templates', v)
            else await api.put(`/admin/default-templates/${form.id}`, v)
            await refresh()
            toast.success(form === 'new' ? `Template “${v.name}” added` : 'Template saved')
            setTab(dtTab(v.type, v.timingType))
          }}
        />
      )}
    </div>
  )
}
