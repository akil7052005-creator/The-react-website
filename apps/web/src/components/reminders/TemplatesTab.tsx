import { useMutation } from '@tanstack/react-query'
import {
  REMINDER_AUDIENCE_LABELS,
  REMINDER_SAMPLE_VALUES,
  REMINDER_TEMPLATE_NAME_MAX,
  reminderTemplateSchema,
  TEMPLATE_APPROVAL_LABELS,
  type ReminderAudience,
  type ReminderTemplateDto,
  type ReminderTemplateInput,
} from '@weddyzone/shared'
import { useState } from 'react'
import { Controller } from 'react-hook-form'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal, useConfirm } from '../Modal'
import { EmptyState, ErrorState, TableSkeleton } from '../ui'
import { StudioDefaults } from '../defaultTemplates/StudioDefaults'
import { useStudioDefaults } from '../defaultTemplates/dtApi'
import { MessageEditor } from './MessageEditor'
import { useRefreshReminders, useReminderTemplates } from './remindersApi'

const APPROVAL_TONE = { READY: 'pill-success', APPROVED: 'pill-success', PENDING: 'pill-warning', REJECTED: 'pill-danger' } as const

function TemplateFormModal({ audiences, editing, onClose }: { audiences: ReminderAudience[]; editing: ReminderTemplateDto | null; onClose: () => void }) {
  const refresh = useRefreshReminders()
  const form = useZodForm(reminderTemplateSchema, {
    defaultValues: { name: editing?.name ?? '', audience: editing?.audience ?? audiences[0], body: editing?.body ?? '' } satisfies ReminderTemplateInput,
  })
  const audience = form.watch('audience') as ReminderAudience
  const save = useMutation({
    mutationFn: (v: ReminderTemplateInput) =>
      editing ? api.patch<ReminderTemplateDto>(`/reminder-templates/${editing.id}`, { name: v.name, body: v.body }) : api.post<ReminderTemplateDto>('/reminder-templates', v),
    onSuccess: async (t) => {
      await refresh()
      toast.success(editing ? 'Template saved' : `Template “${t.name}” added`)
      onClose()
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)
  return (
    <Modal
      open
      onClose={close}
      title={editing ? 'Edit template' : 'Add template'}
      icon="chat-square-text"
      size="lg"
      busy={save.isPending}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="rm-template-form" icon="check2">
            Save template
          </SubmitButton>
        </>
      }
    >
      <form id="rm-template-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="template-form">
        <div className="form-grid">
          <TextField form={form} name="name" label="Template name" required maxLength={REMINDER_TEMPLATE_NAME_MAX} idPrefix="tpl" autoComplete="off" />
          <FieldShell label="Audience" required error={form.formState.errors.audience?.message} hint={editing ? 'A saved template keeps its audience.' : undefined}>
            <div className="rm-choice" role="radiogroup" aria-label="Audience">
              {audiences.map((a) => (
                <label key={a} className="rm-choice-opt">
                  <input type="radio" value={a} disabled={Boolean(editing)} {...form.register('audience')} />
                  <span>{REMINDER_AUDIENCE_LABELS[a]}</span>
                </label>
              ))}
            </div>
          </FieldShell>
        </div>
        <Controller
          control={form.control}
          name="body"
          render={({ field, fieldState }) => (
            <MessageEditor id="tpl-body" audience={audience} value={field.value ?? ''} onChange={field.onChange} values={REMINDER_SAMPLE_VALUES} error={fieldState.error?.message} showMissing={false} />
          )}
        />
        <p className="muted rm-note">The preview uses sample values. Real names, dates and amounts are filled in when each message is sent.</p>
      </form>
    </Modal>
  )
}

/** The Templates tab: the studio's templates for these audiences, with add / edit / delete. */
export function TemplatesTab({ audiences }: { audiences: ReminderAudience[] }) {
  const all = useReminderTemplates()
  const refresh = useRefreshReminders()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<ReminderTemplateDto | 'new' | null>(null)
  // Default templates on: an unedited seeded copy shows as the Wedmanage default instead.
  const defaults = useStudioDefaults()
  const linked = new Set(defaults.data?.linkedTemplateIds ?? [])
  const rows = (all.data ?? []).filter((t) => audiences.includes(t.audience) && !linked.has(t.id))

  const remove = (t: ReminderTemplateDto) =>
    confirm({
      title: 'Delete this template?',
      message: `“${t.name}” will be removed. Reminders already scheduled with it keep their message.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/reminder-templates/${t.id}`)
          await refresh()
          toast.success('Template deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  return (
    <>
      {audiences.some((a) => a !== 'PHOTO_SELECTION') && <StudioDefaults types={audiences.filter((a) => a !== 'PHOTO_SELECTION')} />}
      {audiences.includes('PHOTO_SELECTION') && <StudioDefaults types={['PHOTO_SELECTION']} section="photo" />}
      {defaults.live && <h3 className="dt-studio-title">Your templates</h3>}
      <div className="rm-tab-head">
        <p className="muted">Write a message once and reuse it. Tap a value like {'{name}'} to add it; it is filled in for each person.</p>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          <i className="bi bi-plus-lg" /> Add template
        </button>
      </div>
      {all.isPending ? (
        <TableSkeleton rows={4} cols={5} />
      ) : all.isError ? (
        <ErrorState error={all.error} onRetry={() => all.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="chat-square-text" title="No templates yet" />
      ) : (
        <div className="table-wrap">
          <table className="table rm-table" data-testid="templates-table">
            <thead>
              <tr>
                <th className="rm-c-sno">S.No</th>
                <th>Template name</th>
                <th>Message</th>
                <th>Approval status</th>
                <th className="rm-c-act">Edit</th>
                <th className="rm-c-act">Delete</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={t.id}>
                  <td className="rm-c-sno">{i + 1}</td>
                  <td>
                    <strong className="rm-name">{t.name}</strong>
                    <span className="rm-sub">
                      {REMINDER_AUDIENCE_LABELS[t.audience]}
                      {t.isDefault && ' · Default'}
                    </span>
                  </td>
                  <td className="rm-msg-cell">{t.body}</td>
                  <td>
                    <span className={`pill ${APPROVAL_TONE[t.approvalStatus]}`}>{TEMPLATE_APPROVAL_LABELS[t.approvalStatus]}</span>
                    {t.approvalStatus === 'REJECTED' && t.rejectionReason && <span className="rm-sub rm-error">{t.rejectionReason}</span>}
                  </td>
                  <td className="rm-c-act">
                    <button className="icon-btn" onClick={() => setEditing(t)} aria-label={`Edit template ${t.name}`}>
                      <i className="bi bi-pencil" />
                    </button>
                  </td>
                  <td className="rm-c-act">
                    {t.isDefault ? (
                      <span className="icon-btn rm-disabled" title="Default templates can't be deleted" aria-label={`${t.name} is a default template and can't be deleted`}>
                        <i className="bi bi-lock" />
                      </span>
                    ) : (
                      <button className="icon-btn rm-danger" onClick={() => void remove(t)} aria-label={`Delete template ${t.name}`}>
                        <i className="bi bi-trash" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <TemplateFormModal audiences={audiences} editing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}
