import { useQueryClient } from '@tanstack/react-query'
import { dtAutoOk, dtHasTime, dtTab, dtTimeLabel, dtTimingLabel, type DtOverrideInput, type DtType, type StudioDefaultTemplateDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { useConfirm } from '../Modal'
import { ErrorState, TableSkeleton, Toggle } from '../ui'
import { useStudioDefaults } from './dtApi'
import { DtTemplateForm } from './DtTemplateForm'

const SECTIONS = {
  default: { title: 'Wedmanage defaults', label: 'Wedmanage default templates', testId: 'dt-studio-table', note: null },
  photo: {
    title: 'Photo selection reminders',
    label: 'Photo selection reminders',
    testId: 'dt-studio-selection-table',
    note: 'Sent to your customers about their photo selection: when you send the photos, before the gallery closes, and after they submit (editing updates). Change the message, timing, days or time for your studio.',
  },
  team: {
    title: 'Team templates',
    label: 'Team templates',
    testId: 'dt-studio-team-table',
    note: 'Sent to the Captain and each team member (not the customer), one message each, when you save Assign team. When you change a team, only new people or people with a new role get one. While it is on, it replaces their Duty assigned message below. Manual: Ready to send, you tap Send. Auto: made and sent like your other Auto reminders.',
  },
} as const

/**
 * The Templates tab's "Wedmanage defaults" (DEFAULT_TEMPLATES_ENABLED): ready-made templates with the
 * studio's own changes. Edit makes the studio's copy; Auto/Manual and On/Off are its own; Reset to
 * default goes back to Wedmanage's latest version. Defaults can't be deleted, only turned off.
 * `types`: the Reminders tabs listed here (see dtTab: "After delivery" is listed under Customer).
 * `section`: "photo" / "team" for the Photo Selection and Team tabs' own sections.
 */
export function StudioDefaults({ types, section = 'default' }: { types: DtType[]; section?: keyof typeof SECTIONS }) {
  const q = useStudioDefaults()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<StudioDefaultTemplateDto | null>(null)
  const rows = (q.data?.templates ?? []).filter((t) => types.includes(dtTab(t.type, t.timingType)))
  const s = SECTIONS[section]

  const change = async (t: StudioDefaultTemplateDto, body: DtOverrideInput, done: string) => {
    try {
      await api.put(`/default-templates/${t.id}/override`, body)
      await qc.invalidateQueries({ queryKey: ['reminders'] })
      toast.success(done)
    } catch (e) {
      toastError(e)
      throw e
    }
  }

  const switchMode = (t: StudioDefaultTemplateDto) => {
    const next = t.sendingMode === 'AUTO' ? 'MANUAL' : 'AUTO'
    const message =
      t.type === 'TEAM'
        ? next === 'AUTO'
          ? 'When you assign a team, each person gets this message on WhatsApp by itself.'
          : 'When you assign a team, this message is made Ready to send for each person; you tap Send.'
        : next === 'AUTO'
          ? `${t.type === 'PHOTO_SELECTION' ? 'Each project' : 'Each new booking'} gets this reminder automatically at its time. You can still edit or delete it before it goes.`
          : t.type === 'CUSTOMER'
            ? 'New bookings still get this reminder at its time, Ready to send: you tap Send. It isn’t sent automatically. Reminders already made stay.'
            : `${t.type === 'PHOTO_SELECTION' ? 'Projects' : 'New bookings'} won’t get it automatically; pick it yourself in ${t.type === 'PHOTO_SELECTION' ? 'the project’s Reminder' : 'Add reminder'}. Reminders already made stay.`
    return confirm({
      title: `Make “${t.name}” ${next === 'AUTO' ? 'Auto' : 'Manual'} for your studio?`,
      message,
      confirmLabel: next === 'AUTO' ? 'Make Auto' : 'Make Manual',
      onConfirm: () => change(t, { sendingMode: next }, `“${t.name}” is now ${next === 'AUTO' ? 'Auto' : 'Manual'}`),
    })
  }

  const reset = (t: StudioDefaultTemplateDto) =>
    confirm({
      title: `Reset “${t.name}” to default?`,
      message: 'Your copy and changes are removed and Wedmanage’s latest version is used again.',
      confirmLabel: 'Reset to default',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/default-templates/${t.id}/override`)
          await qc.invalidateQueries({ queryKey: ['reminders'] })
          toast.success('Back to the default')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  if (!q.live) return null
  return (
    <section className="dt-studio" aria-label={s.label}>
      <h3 className="dt-studio-title">{s.title}</h3>
      {s.note && <p className="muted rm-note">{s.note}</p>}
      {q.isPending ? (
        <TableSkeleton rows={4} cols={7} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <p className="muted">No default templates here.</p>
      ) : (
        <div className="table-wrap">
          <table className="table rm-table" data-testid={s.testId}>
            <thead>
              <tr>
                <th>Template name</th>
                <th>Message</th>
                <th>Timing</th>
                <th>Sending</th>
                <th>On</th>
                <th className="rm-c-act">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className={t.active ? '' : 'dt-off'}>
                  <td>
                    <strong className="rm-name">{t.name}</strong>
                    <span className={`pill ${t.edited ? 'pill-warning' : 'pill-info'} dt-badge`}>{t.edited ? 'Edited' : 'Wedmanage default'}</span>
                  </td>
                  <td className="rm-msg-cell">{t.message}</td>
                  <td className="rm-nowrap">
                    {dtTimingLabel(t.timingType, t.days)}
                    {dtHasTime(t.timingType) && <span className="rm-sub">{dtTimeLabel(t.defaultTime)}</span>}
                  </td>
                  <td>
                    {dtAutoOk(t.type, t.timingType) ? (
                      <button type="button" className={`pill dt-pill ${t.sendingMode === 'AUTO' ? 'pill-success' : 'pill-neutral'}`} onClick={() => void switchMode(t)} aria-label={`${t.name}: ${t.sendingMode === 'AUTO' ? 'Auto' : 'Manual'}. Change`}>
                        {t.sendingMode === 'AUTO' ? 'Auto' : 'Manual'}
                      </button>
                    ) : (
                      <span className="pill pill-neutral dt-pill-off" title={t.type === 'PHOTO_SELECTION' ? 'Auto needs a photo timing: before selection, before the gallery closes, after submission or after delivery' : 'Auto coming later'}>
                        Manual
                      </span>
                    )}
                  </td>
                  <td>
                    <Toggle
                      checked={t.active}
                      onChange={() => void change(t, { active: !t.active }, t.active ? `“${t.name}” turned off for your studio` : `“${t.name}” turned on`).catch(() => undefined)}
                      label={<span className="sr-only">Use {t.name}</span>}
                    />
                  </td>
                  <td className="rm-c-act rm-nowrap">
                    <button className="icon-btn" onClick={() => setEditing(t)} aria-label={`Edit template ${t.name}`}>
                      <i className="bi bi-pencil" />
                    </button>
                    {(t.edited || t.customised) && (
                      <button className="icon-btn" onClick={() => void reset(t)} aria-label={`Reset ${t.name} to default`} title="Reset to default">
                        <i className="bi bi-arrow-counterclockwise" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && !q.data.autoSendingOn && section === 'default' && <p className="muted rm-note">Automatic sending is paused by Wedmanage for now. Manual reminders work as usual.</p>}
      {editing && (
        <DtTemplateForm
          mode="studio"
          title={`Edit “${editing.name}”`}
          initial={{ name: editing.name, type: editing.type, message: editing.message, timingType: editing.timingType, days: editing.days, defaultTime: editing.defaultTime, sendingMode: editing.sendingMode, active: editing.active }}
          onClose={() => setEditing(null)}
          onSave={(v) => change(editing, { message: v.message, timingType: v.timingType, days: v.days, defaultTime: v.defaultTime }, 'Your copy is saved')}
        />
      )}
    </section>
  )
}
