import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isBlankTeamRow, numberedCategories, TEAM_CATEGORY_NAME_MAX, TEAM_MEMBERS_MAX, TEAM_NAME_MAX, type BookingDto, type BookingTeamDto, type StudioCategoryDto, type TeamCategoryDto, type TeamSaveResultDto } from '@weddyzone/shared'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate } from '../../utils/format'
import { categoryKeys, useCategoryActions, useSharedCategoriesLive, useStudioCategories } from '../categories/categoriesApi'
import { SubmitButton } from '../form/form'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState } from '../ui'
import { TeamMessagesList } from './TeamMessages'
import { teamKeys, useBookingTeam, useStaffPicker, useTeamCategories } from './teamApi'

interface Person {
  key: string
  categoryId: string
  name: string
  /** 10 digits as typed ("98400 22222"); +91 is added by the server. */
  phone: string
  staffId: string | null
  saveToStaff: boolean
  /** A row made from the booking's quotation. Skipped when no name or phone is typed in it. */
  prefilled?: boolean
  /** A member of the saved team: the category (and its name) the team was saved with. */
  saved?: { categoryId: string; category: string | null; phone: string }
}

const NEW_CATEGORY = '__new'
const digits = (p: string) => p.replace(/\D/g, '').slice(-10)
const display = (p: string) => {
  const d = digits(p)
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : p
}
let seq = 0
const blank = (categoryId = ''): Person => ({ key: `n${++seq}`, categoryId, name: '', phone: '', staffId: null, saveToStaff: true })

/** Assign team (or "Assigned ✓" to change it): Captain first, then members; Notify sends the messages. */
export function AssignTeamModal({ booking, assigned: assignedAtOpen, onClose }: { booking: BookingDto; assigned: boolean; onClose: () => void }) {
  // Fixed while the dialog is open: saving makes the table say "Assigned", which mustn't reset this form.
  const [assigned] = useState(assignedAtOpen)
  const team = useBookingTeam(booking.id, assigned)
  // SHARED_CATEGORIES_ENABLED: the studio's shared list (Captain first). Off: Assign team's own list, as before.
  const shared = useSharedCategoriesLive()
  const ownCats = useTeamCategories(!shared)
  const sharedCats = useStudioCategories()
  const cats = shared ? sharedCats : ownCats
  const list: StudioCategoryDto[] = shared ? (sharedCats.data ?? []) : (ownCats.data ?? []).map((c) => ({ ...c, roleName: c.name, serviceName: null, isRoleOnly: true, isCaptain: false }))
  const title = `Assign team · ${booking.customerName} – ${booking.eventName}, ${formatDate(booking.eventDate)}`
  // A new team starts with the rows of the booking's linked quotation (none without one). A service typed into
  // the quotation may have just been given its category ("TV operator"): the list is loaded again first.
  const qc = useQueryClient()
  const suggestion = useQuery({
    queryKey: ['team-suggestion', booking.id],
    queryFn: async () => {
      const rows = await api.get<{ categoryId: string }[]>(`/bookings/${booking.id}/team/suggestion`)
      const known = new Set((qc.getQueryData<StudioCategoryDto[]>(categoryKeys.all) ?? []).map((c) => c.id))
      if (rows.some((r) => r.categoryId && !known.has(r.categoryId))) await qc.refetchQueries({ queryKey: categoryKeys.all })
      return rows
    },
    enabled: shared && !assigned,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  })
  const [ready, setReady] = useState(false)
  const loading = (assigned && team.isPending) || cats.isPending || suggestion.isLoading
  if (!ready && !loading && !team.isError && !cats.isError) setReady(true)
  if (!ready) {
    return (
      <Modal open onClose={onClose} title={title} icon="people" size="lg" className="rm-modal tm-modal">
        {team.isError ? <ErrorState error={team.error} onRetry={() => team.refetch()} /> : cats.isError ? <ErrorState error={cats.error} onRetry={() => cats.refetch()} /> : <CardSkeleton rows={4} />}
      </Modal>
    )
  }
  return <TeamForm booking={booking} title={title} existing={assigned ? (team.data ?? null) : null} suggested={suggestion.data ?? []} categories={list} shared={shared} onClose={onClose} />
}

function TeamForm({
  booking,
  title,
  existing,
  suggested,
  categories,
  shared,
  onClose,
}: {
  booking: BookingDto
  title: string
  existing: BookingTeamDto | null
  /** Starting rows of a new team, from the booking's linked quotation. */
  suggested: { categoryId: string }[]
  categories: StudioCategoryDto[]
  shared: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const staff = useStaffPicker()
  const staffList = staff.data?.data ?? []
  const [captain, setCaptain] = useState<Person>(() =>
    existing ? { key: 'cap', categoryId: '', name: existing.captain.name, phone: display(existing.captain.phone), staffId: existing.captain.staffId, saveToStaff: false } : { ...blank(), key: 'cap' },
  )
  const [members, setMembers] = useState<Person[]>(() =>
    existing
      ? existing.members.map((m) => ({ key: m.id, categoryId: m.categoryId ?? '', name: m.name, phone: display(m.phone), staffId: m.staffId, saveToStaff: false, saved: { categoryId: m.categoryId ?? '', category: m.category, phone: m.phone } }))
      : suggested.map((r) => ({ ...blank(r.categoryId), prefilled: true })),
  )
  /** The categories a member can have (shared list: all of them, Captain too, for a second captain). */
  const memberCats = categories
  const categoryActions = useCategoryActions()
  const [notify, setNotify] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [newCat, setNewCat] = useState<{ row: string; name: string; error?: string } | null>(null)
  const [result, setResult] = useState<TeamSaveResultDto | null>(null)

  /** A row made from a category that nobody typed anything into: left out of the team. */
  const isBlankRow = (p: Person) => Boolean(p.prefilled) && isBlankTeamRow(p)

  /** Is this number already in the Staff list? (Then no "Save to Staff list".) */
  const staffByPhone = (phone: string) => staffList.find((s) => digits(s.phone) === digits(phone))
  const pickLabel = (s: { name: string; phone: string }) => `${s.name} (${display(s.phone)})`

  /** Typing a name; picking "Name (phone)" from the Staff list fills the phone. */
  const onName = (p: Person, value: string): Person => {
    const picked = staffList.find((s) => pickLabel(s) === value)
    if (picked) return { ...p, name: picked.name, phone: display(picked.phone), staffId: picked.id }
    return { ...p, name: value, staffId: p.staffId && staffList.find((s) => s.id === p.staffId)?.name === value ? p.staffId : null }
  }
  const onPhone = (p: Person, value: string): Person => ({ ...p, phone: value, staffId: p.staffId && digits(staffList.find((s) => s.id === p.staffId)?.phone ?? '') === digits(value) ? p.staffId : null })
  const setMember = (key: string, f: (p: Person) => Person) => setMembers((cur) => cur.map((m) => (m.key === key ? f(m) : m)))

  // Shared categories: repeated categories are numbered in row order (display only; the saved name has no
  // number).
  const categoryName = (m: Person) =>
    m.saved?.category && m.categoryId === m.saved.categoryId && digits(m.phone) === digits(m.saved.phone) ? m.saved.category : (memberCats.find((c) => c.id === m.categoryId)?.name ?? null)
  const numbered = shared ? numberedCategories(members.map(categoryName)) : []

  const addCategory = async () => {
    if (!newCat) return
    try {
      // Shared categories: a role only (no service), available in Customer quotations' manage list at once.
      const c = shared ? await categoryActions.add({ roleName: newCat.name }) : await api.post<TeamCategoryDto>('/team-categories', { name: newCat.name })
      if (!shared) await qc.invalidateQueries({ queryKey: teamKeys.categories })
      setMember(newCat.row, (m) => ({ ...m, categoryId: c.id }))
      setNewCat(null)
      toast.success(`Category “${c.name}” added`)
    } catch (e) {
      setNewCat({ ...newCat, error: isApiError(e) ? (e.fields?.name ?? e.message) : 'Could not add it' })
    }
  }

  const check = () => {
    const errs: Record<string, string> = {}
    const seen = new Set<string>()
    const person = (p: Person, at: string, member: boolean) => {
      if (member && !p.categoryId) errs[`${at}.categoryId`] = 'Choose a category'
      if (!p.name.trim()) errs[`${at}.name`] = 'Enter the name'
      const d = digits(p.phone)
      if (!/^[6-9]\d{9}$/.test(d)) errs[`${at}.phone`] = 'Enter a valid 10-digit mobile number'
      else if (seen.has(d)) errs[`${at}.phone`] = 'This phone is already in the team'
      else seen.add(d)
    }
    person(captain, 'captain', false)
    // The Captain may also be listed as a member; two members may not share a number.
    seen.clear()
    members.forEach((m, i) => {
      if (isBlankRow(m)) return
      person(m, `members.${i}`, true)
    })
    return errs
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const errs = check()
    setErrors(errs)
    if (Object.keys(errs).length) return
    const out = (p: Person) => ({ name: p.name.trim(), phone: p.phone, staffId: p.staffId ?? undefined, saveToStaff: !p.staffId && !staffByPhone(p.phone) && p.saveToStaff })
    // Rows nobody filled in are not sent; the server's messages about "members.N" are mapped back to the row.
    const sent = members.map((m, row) => ({ m, row })).filter(({ m }) => !isBlankRow(m))
    const onRow = (fields: Record<string, string>) =>
      Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.replace(/^members\.(\d+)\./, (_, n: string) => `members.${sent[Number(n)]?.row ?? n}.`), v]))
    const body = { captain: out(captain), members: sent.map(({ m }) => ({ ...out(m), categoryId: m.categoryId })), notify }
    setBusy(true)
    try {
      const r = existing ? await api.put<TeamSaveResultDto>(`/bookings/${booking.id}/team`, body) : await api.post<TeamSaveResultDto>(`/bookings/${booking.id}/team`, body)
      await qc.invalidateQueries({ queryKey: ['reminders'] })
      if (r.newMessages.length) setResult(r)
      else {
        toast.success(existing ? 'Team updated' : 'Team assigned')
        onClose()
      }
    } catch (err) {
      if (isApiError(err) && err.fields) setErrors(onRow(err.fields))
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    return (
      <Modal
        open
        onClose={onClose}
        title={existing ? 'Team updated' : 'Team assigned'}
        subtitle={`${booking.customerName} – ${booking.eventName}`}
        icon="whatsapp"
        size="lg"
        className="rm-modal tm-modal"
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        }
      >
        {result.notEnoughCredit ? (
          <div className="tm-alert" role="alert">
            <strong>Team saved. Messages not sent: not enough WhatsApp credit.</strong>{' '}
            <a href="/whatsapp-credit">Buy WhatsApp credit</a>, then send them here or from the booking’s Reminders.
          </div>
        ) : (
          <p className="muted">Tap Send on WhatsApp for each message. 1 WhatsApp credit per message.</p>
        )}
        <TeamMessagesList messages={result.newMessages} live />
      </Modal>
    )
  }

  const personRow = (p: Person, at: string, set: (f: (p: Person) => Person) => void, label: string) => {
    const known = Boolean(p.staffId) || Boolean(staffByPhone(p.phone))
    const typed = p.name.trim() !== '' && digits(p.phone).length === 10
    return (
      <>
        <div className={`field${errors[`${at}.name`] ? ' has-error' : ''}`}>
          <label htmlFor={`${at}-name`}>
            {label} name<span className="req" aria-hidden="true"> *</span>
          </label>
          <input id={`${at}-name`} list="tm-staff" value={p.name} maxLength={TEAM_NAME_MAX} autoComplete="off" onChange={(e) => set((x) => onName(x, e.target.value))} aria-invalid={Boolean(errors[`${at}.name`]) || undefined} />
          {errors[`${at}.name`] && <p className="field-error">{errors[`${at}.name`]}</p>}
        </div>
        <div className={`field${errors[`${at}.phone`] ? ' has-error' : ''}`}>
          <label htmlFor={`${at}-phone`}>
            Phone<span className="req" aria-hidden="true"> *</span>
          </label>
          <input id={`${at}-phone`} type="tel" inputMode="tel" placeholder="98765 43210" value={p.phone} onChange={(e) => set((x) => onPhone(x, e.target.value))} aria-invalid={Boolean(errors[`${at}.phone`]) || undefined} />
          {errors[`${at}.phone`] && <p className="field-error">{errors[`${at}.phone`]}</p>}
        </div>
        {!known && typed && (
          <label className="rm-check tm-save-staff">
            <input type="checkbox" checked={p.saveToStaff} onChange={(e) => set((x) => ({ ...x, saveToStaff: e.target.checked }))} />
            <span>Save to Staff list</span>
          </label>
        )}
      </>
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      icon="people"
      size="lg"
      busy={busy}
      className="rm-modal tm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <SubmitButton busy={busy} form="tm-form" icon="check2">
            {existing ? 'Update' : 'Assign'}
          </SubmitButton>
        </>
      }
    >
      <form id="tm-form" noValidate onSubmit={(e) => void submit(e)} data-testid="team-form" className="stack-sm">
        <datalist id="tm-staff">
          {staffList.map((s) => (
            <option key={s.id} value={pickLabel(s)} />
          ))}
        </datalist>
        <fieldset className="tm-row tm-captain">
          <legend>Captain</legend>
          {personRow(captain, 'captain', (f) => setCaptain((c) => f(c)), 'Captain')}
        </fieldset>

        {members.map((m, i) => {
          const at = `members.${i}`
          return (
            <fieldset key={m.key} className="tm-row" aria-label={`Team member ${i + 1}`}>
              <legend>Member {i + 1}</legend>
              <div className={`field${errors[`${at}.categoryId`] ? ' has-error' : ''}`}>
                <label htmlFor={`${at}-cat`}>
                  Category<span className="req" aria-hidden="true"> *</span>
                </label>
                <select
                  id={`${at}-cat`}
                  value={newCat?.row === m.key ? NEW_CATEGORY : m.categoryId}
                  onChange={(e) => {
                    if (e.target.value === NEW_CATEGORY) setNewCat({ row: m.key, name: '' })
                    else {
                      if (newCat?.row === m.key) setNewCat(null)
                      setMember(m.key, (x) => ({ ...x, categoryId: e.target.value }))
                    }
                  }}
                >
                  <option value="">Choose…</option>
                  {memberCats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {m.categoryId === c.id && numbered[i] ? numbered[i] : c.name}
                    </option>
                  ))}
                  {/* A saved member whose category was deleted since: the team keeps it (and its saved name). */}
                  {shared && m.saved?.category && m.categoryId === m.saved.categoryId && !memberCats.some((c) => c.id === m.categoryId) && (
                    <option value={m.categoryId}>{numbered[i] ?? m.saved.category} (removed)</option>
                  )}
                  <option value={NEW_CATEGORY}>+ Add new category…</option>
                </select>
                {errors[`${at}.categoryId`] && <p className="field-error">{errors[`${at}.categoryId`]}</p>}
              </div>
              {newCat?.row === m.key && (
                <div className="tm-newcat">
                  <label htmlFor={`${at}-newcat`} className="sr-only">
                    New category name
                  </label>
                  <input id={`${at}-newcat`} placeholder="e.g. Drone operator" maxLength={TEAM_CATEGORY_NAME_MAX} value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value, error: undefined })} />
                  <button type="button" className="btn btn-ghost" onClick={() => void addCategory()} disabled={!newCat.name.trim()}>
                    Add
                  </button>
                  {newCat.error && <p className="field-error">{newCat.error}</p>}
                </div>
              )}
              {personRow(m, at, (f) => setMember(m.key, f), 'Member')}
              <button type="button" className="icon-btn rm-danger tm-remove" onClick={() => setMembers((cur) => cur.filter((x) => x.key !== m.key))} aria-label={`Remove member ${i + 1}${m.name ? ` (${m.name})` : ''}`}>
                <i className="bi bi-trash" />
              </button>
            </fieldset>
          )
        })}

        {members.length < TEAM_MEMBERS_MAX && (
          <button type="button" className="btn btn-ghost tm-add" onClick={() => setMembers((cur) => [...cur, blank()])}>
            <i className="bi bi-plus-lg" aria-hidden="true" /> Add member
          </button>
        )}

        {shared && (errors['captain.name'] || errors['captain.phone']) && (
          <p className="field-error" role="alert">
            <i className="bi bi-exclamation-circle" aria-hidden="true" /> Add the Captain first: the Captain’s name and phone are needed before you can assign.
          </p>
        )}

        <label className="rm-check">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span>Notify customer and team on WhatsApp</span>
        </label>
        <p className="muted rm-note">The customer gets the captain’s name and number only. 1 WhatsApp credit per message.</p>
      </form>
    </Modal>
  )
}
