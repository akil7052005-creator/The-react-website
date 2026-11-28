import { useMutation, useQuery } from '@tanstack/react-query'
import { STAFF_ROLE_LABELS, STAFF_ROLES, staffSchema, type Paginated, type ReminderDto, type ReminderListDto, type StaffDto, type StaffInput } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState } from '../ui'
import { ReminderForm } from './ReminderForm'
import { RemindersTable } from './RemindersTable'
import { useRefreshReminders } from './remindersApi'

export function StaffFormModal({ staff, onClose }: { staff: StaffDto | null; onClose: () => void }) {
  const refresh = useRefreshReminders()
  const form = useZodForm(staffSchema, {
    defaultValues: {
      name: staff?.name ?? '',
      phone: staff?.phone.replace(/^\+91/, '') ?? '',
      role: staff?.role ?? 'PHOTOGRAPHER',
      dayRate: (staff?.dayRatePaise != null ? String(staff.dayRatePaise / 100) : '') as unknown as number,
    } satisfies StaffInput,
  })
  const save = useMutation({
    mutationFn: (v: unknown) => (staff ? api.patch<StaffDto>(`/staff/${staff.id}`, v) : api.post<StaffDto>('/staff', v)),
    onSuccess: async (s) => {
      await refresh()
      toast.success(staff ? 'Staff saved' : `${s.name} added`)
      onClose()
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)
  return (
    <Modal
      open
      onClose={close}
      title={staff ? 'Edit staff' : 'Add staff'}
      icon="person-plus"
      busy={save.isPending}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="rm-staff-form" icon="check2">
            {staff ? 'Save staff' : 'Add staff'}
          </SubmitButton>
        </>
      }
    >
      <form id="rm-staff-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="staff-form">
        <div className="form-grid">
          <TextField form={form} name="name" label="Staff name" required maxLength={80} idPrefix="st" autoComplete="off" />
          <TextField form={form} name="phone" label="Phone (WhatsApp)" required type="tel" inputMode="tel" placeholder="98765 43210" idPrefix="st" />
          <FieldShell label="Role" htmlFor="st-role" required error={form.formState.errors.role?.message}>
            <select id="st-role" {...form.register('role')}>
              {STAFF_ROLES.map((r) => (
                <option key={r} value={r}>
                  {STAFF_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </FieldShell>
          <TextField form={form} name="dayRate" label="Day rate (₹)" type="number" inputMode="decimal" min={0} step="0.01" idPrefix="st" hint="Optional" />
        </div>
      </form>
    </Modal>
  )
}

/** A staff member's reminders, with "+ Add reminder" below. */
export function StaffRemindersModal({ staff, onClose }: { staff: StaffDto; onClose: () => void }) {
  const list = useQuery({ queryKey: ['reminders', 'staff-reminders', staff.id], queryFn: () => api.get<ReminderListDto>(`/staff/${staff.id}/reminders`) })
  const team = useQuery({ queryKey: ['reminders', 'staff', 'all'], queryFn: () => api.get<Paginated<StaffDto>>('/staff', { limit: 100 }) })
  const [form, setForm] = useState<'new' | ReminderDto | null>(null)
  const rows = list.data?.reminders ?? []
  return (
    <Modal open onClose={onClose} title={`Reminders · ${staff.name}`} subtitle={`${STAFF_ROLE_LABELS[staff.role]} · ${staff.phone}`} icon="bell" size="xl" className="rm-modal">
      {list.isPending ? (
        <CardSkeleton rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="muted rm-empty-line">No reminders yet for {staff.name}.</p>
      ) : (
        <RemindersTable type="STAFF" rows={rows} onEdit={(r) => setForm(r)} />
      )}
      {list.data &&
        (form ? (
          <section className="rm-form-card" aria-label={form === 'new' ? 'Add reminder' : 'Edit reminder'}>
            <h3>{form === 'new' ? 'Add reminder' : 'Edit reminder'}</h3>
            <ReminderForm
              key={form === 'new' ? 'new' : form.id}
              type="STAFF"
              createUrl={`/staff/${staff.id}/reminders`}
              values={list.data.values}
              editing={form === 'new' ? null : form}
              otherStaff={(team.data?.data ?? []).filter((s) => s.id !== staff.id)}
              onDone={() => setForm(null)}
              onCancel={() => setForm(null)}
            />
          </section>
        ) : (
          <button className="btn btn-primary rm-add-reminder" onClick={() => setForm('new')}>
            <i className="bi bi-plus-lg" /> Add reminder
          </button>
        ))}
    </Modal>
  )
}
