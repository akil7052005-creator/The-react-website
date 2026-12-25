import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EXPENSE_CATEGORY_NAME_MAX, formatTime12h, NOTIFICATION_GROUPS, type NotificationPrefsDto, type StudioDto } from '@weddyzone/shared'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, NavLink, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useMe } from '../auth/AuthProvider'
import { CategoryRow, useCreateCategory } from '../components/expenses/CategoryModal'
import { useExpenseCategories } from '../components/expenses/expensesApi'
import { TaxSettingsCard } from '../components/billing/TaxSettings'
import { useConfirm } from '../components/Modal'
import { useRefreshReminders, useRemindersStatus } from '../components/reminders/remindersApi'
import { SelectionAutoReminderCard } from '../components/reminders/SelectionReminder'
import { TimePicker12h, type TimePickerState } from '../components/reminders/TimePicker12h'
import { StudioDefaultsCard } from '../components/selection/StudioDefaults'
import { useTeamLive } from '../components/team/teamApi'
import { Card, CardSkeleton, ErrorState, PageHeader, Spinner, Toggle } from '../components/ui'
import { api, isApiError } from '../lib/api'
import { toastError } from '../lib/query'
import { REMINDERS, TEAM_MEMBERS } from '../nav'
import { formatNumber } from '../utils/format'
import { ChangePassword, LogoControls, ProfileForm } from './MyProfile'
import { GoogleReviewLinkCard } from '../components/reviews/ReviewWidgets'
import { CqBrandingCard } from '../components/customerQuotations/CqBrandingCard'

/**
 * /settings: one place for the studio's settings. Every section edits the same data, through the same
 * APIs, as the setting's original place (My Profile, Photo Selection's Studio defaults, Reminders,
 * Expenses), so a change shows in both.
 */
const SECTIONS = [
  { key: 'studio', label: 'Studio details', icon: 'shop' },
  { key: 'billing', label: 'Billing & tax', icon: 'receipt' },
  { key: 'photo-selection', label: 'Photo Selection', icon: 'images' },
  { key: 'reminders', label: 'Reminders & WhatsApp', icon: 'bell' },
  { key: 'expenses', label: 'Expenses', icon: 'wallet2' },
  { key: 'notifications', label: 'Notifications', icon: 'app-indicator' },
  { key: 'security', label: 'Security', icon: 'shield-lock' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="st-section" aria-labelledby="st-section-title">
      <header className="st-section-head">
        <h2 id="st-section-title">{title}</h2>
        {subtitle && <p className="muted">{subtitle}</p>}
      </header>
      {children}
    </section>
  )
}

function StudioSection() {
  const me = useMe()
  const profile = useQuery({ queryKey: ['studio-profile'], queryFn: () => api.get<StudioDto>('/studio/profile'), initialData: me.studio })
  const studio = profile.data
  return (
    <Section title="Studio details" subtitle="Your studio name, logo and contact details, as shown on invoices, galleries and your website. The same details as My Profile.">
      {profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => profile.refetch()} />
      ) : !studio ? (
        <CardSkeleton rows={6} />
      ) : (
        <>
          <Card title="Logo" className="st-logo">
            <LogoControls studio={studio} />
          </Card>
          <Card title="Details">
            <ProfileForm key={studio.id} studio={studio} />
          </Card>
          <GoogleReviewLinkCard />
          <CqBrandingCard />
        </>
      )}
    </Section>
  )
}

function BillingSection() {
  return (
    <Section title="Billing & tax" subtitle="How your invoices show tax. Invoices you have already made are not changed.">
      <TaxSettingsCard />
    </Section>
  )
}

function PhotoSelectionSection() {
  return (
    <Section title="Photo Selection" subtitle="Defaults for new selections. These are the same settings as Photo Selection → Studio defaults.">
      <StudioDefaultsCard />
      <SelectionAutoReminderCard />
    </Section>
  )
}

function RemindersSection() {
  const status = useRemindersStatus()
  const refresh = useRefreshReminders()
  const teamLive = useTeamLive()
  const saved = status.data?.reminderDefaultTime ?? null
  const [time, setTime] = useState<string | null>(null)
  const shown = time ?? saved ?? ''
  const [picker, setPicker] = useState<TimePickerState>({ complete: Boolean(saved), empty: !saved })
  const [error, setError] = useState('')
  const save = useMutation({
    mutationFn: (value: string | null) => api.patch('/reminders/settings', { reminderDefaultTime: value }),
    onSuccess: async (_, value) => {
      await refresh()
      setTime(null)
      setPicker({ complete: Boolean(value), empty: !value })
      setError('')
      toast.success(value ? `New reminders will default to ${formatTime12h(value)}` : 'Default send time cleared')
    },
    onError: (e) => {
      setError(isApiError(e) ? (e.fields?.reminderDefaultTime ?? e.message) : 'Could not save')
      toastError(e)
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!picker.empty && !picker.complete) return setError('Choose the hour, minute and AM or PM')
    save.mutate(shown || null)
  }
  if (status.isError) return <ErrorState error={status.error} onRetry={() => status.refetch()} />
  if (!status.data) return <CardSkeleton rows={4} />
  return (
    <Section title="Reminders & WhatsApp" subtitle="How new reminders are scheduled, and your WhatsApp credit.">
      <Card title="Default send time">
        <form className="st-row" onSubmit={submit} noValidate>
          <div className={`field${error ? ' has-error' : ''}`}>
            <label htmlFor="st-default-time">New reminders are scheduled for (India time)</label>
            <TimePicker12h
              id="st-default-time"
              value={shown}
              invalid={Boolean(error)}
              onChange={(v, state) => {
                setTime(v)
                setPicker(state)
                setError('')
              }}
            />
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="field-hint">Today if that time hasn’t passed, otherwise tomorrow. Without one, the next full hour.</p>
            )}
          </div>
          <div className="st-actions">
            {saved && (
              <button type="button" className="btn btn-ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
                Clear
              </button>
            )}
            <button className="btn btn-primary" disabled={save.isPending || (shown === (saved ?? '') && picker.complete === Boolean(saved))}>
              {save.isPending ? <Spinner size={14} /> : <i className="bi bi-check2" />} Save
            </button>
          </div>
        </form>
      </Card>
      <Card title="WhatsApp credit">
        <div className="st-credit">
          <p>
            <i className="bi bi-whatsapp" aria-hidden="true" /> Balance <strong data-testid="st-credit">{formatNumber(status.data.creditBalance)}</strong> credits
          </p>
          <Link className="btn btn-primary" to="/whatsapp-credit">
            Buy credit
          </Link>
        </div>
        <p className="muted st-note">Each reminder uses 1 credit.</p>
      </Card>
      <Card title="Message templates">
        <div className="st-links">
          <Link className="btn btn-ghost" to={`${REMINDERS.customer}?tab=templates`}>
            <i className="bi bi-chat-square-text" /> Customer templates
          </Link>
          <Link className="btn btn-ghost" to={`${REMINDERS.photoSelection}?tab=templates`}>
            <i className="bi bi-chat-square-text" /> Photo Selection templates
          </Link>
          {teamLive && (
            <Link className="btn btn-ghost" to={`${REMINDERS.team}?tab=templates`}>
              <i className="bi bi-chat-square-text" /> Team templates
            </Link>
          )}
          <Link className="btn btn-ghost" to={`${TEAM_MEMBERS}?tab=templates`}>
            <i className="bi bi-chat-square-text" /> Team member templates
          </Link>
        </div>
      </Card>
    </Section>
  )
}

function ExpensesSection() {
  const categories = useExpenseCategories()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const create = useCreateCategory((c) => {
    toast.success(`${c.name} added`)
    setName('')
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!name.trim()) return setError('Category name is required')
    create.mutate(name, { onError: (err) => setError(isApiError(err) ? (err.fields?.name ?? err.message) : 'Could not save the category') })
  }
  const custom = (categories.data ?? []).filter((c) => !c.isDefault)
  const defaults = (categories.data ?? []).filter((c) => c.isDefault)
  return (
    <Section title="Expenses" subtitle="Your expense categories. The same list as Expenses → Add category.">
      <Card title="Add category">
        <form className="st-row" onSubmit={submit} noValidate>
          <div className={`field${error ? ' has-error' : ''}`}>
            <label htmlFor="st-cat-name">Category name</label>
            <input id="st-cat-name" value={name} maxLength={EXPENSE_CATEGORY_NAME_MAX} onChange={(e) => (setName(e.target.value), setError(''))} aria-invalid={Boolean(error) || undefined} />
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="st-actions">
            <button className="btn btn-primary" disabled={create.isPending}>
              {create.isPending ? <Spinner size={14} /> : <i className="bi bi-plus-lg" />} Add category
            </button>
          </div>
        </form>
      </Card>
      <Card title="Your categories" subtitle="Rename or delete your own. Defaults, and categories already used, can't be deleted.">
        {categories.isPending ? (
          <CardSkeleton rows={4} />
        ) : categories.isError ? (
          <ErrorState error={categories.error} onRetry={() => categories.refetch()} />
        ) : (
          <ul className="ex-cat-list" data-testid="st-categories">
            {custom.map((c) => (
              <CategoryRow key={c.id} c={c} />
            ))}
            {defaults.map((c) => (
              <CategoryRow key={c.id} c={c} />
            ))}
          </ul>
        )}
      </Card>
    </Section>
  )
}

function NotificationsSection() {
  const qc = useQueryClient()
  const prefs = useQuery({ queryKey: ['settings', 'notifications'], queryFn: () => api.get<NotificationPrefsDto>('/settings/notifications') })
  const [draft, setDraft] = useState<NotificationPrefsDto | null>(null)
  const value = draft ?? prefs.data
  const save = useMutation({
    mutationFn: (body: NotificationPrefsDto) => api.put<NotificationPrefsDto>('/settings/notifications', body),
    onSuccess: (d) => {
      qc.setQueryData(['settings', 'notifications'], d)
      setDraft(null)
      toast.success('Notification settings saved')
    },
    onError: (e) => toastError(e),
  })
  if (prefs.isError) return <ErrorState error={prefs.error} onRetry={() => prefs.refetch()} />
  if (!value) return <CardSkeleton rows={4} />
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(prefs.data)
  return (
    <Section title="Notifications" subtitle="Which updates appear in the bell at the top. Plan, payment and subscription alerts always show.">
      <Card>
        <form
          className="st-toggles"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate(value)
          }}
        >
          {NOTIFICATION_GROUPS.map((g) => (
            <div key={g.key} className="st-toggle">
              <Toggle checked={value[g.key]} onChange={() => setDraft({ ...value, [g.key]: !value[g.key] })} label={g.label} />
              <p className="muted">{g.hint}</p>
            </div>
          ))}
          <div className="st-actions">
            <button className="btn btn-primary" disabled={save.isPending || !dirty}>
              {save.isPending ? <Spinner size={14} /> : <i className="bi bi-check2" />} Save
            </button>
          </div>
        </form>
      </Card>
    </Section>
  )
}

function SecuritySection() {
  const confirm = useConfirm()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const logoutAll = () =>
    confirm({
      title: 'Log out of all devices?',
      message: 'Every device signed in to this account, this one included, will need to log in again.',
      confirmLabel: 'Log out everywhere',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.post('/auth/logout-all')
          qc.clear()
          toast.success('Logged out of all devices')
          navigate('/login', { replace: true })
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })
  return (
    <Section title="Security" subtitle="Your password and signed-in devices.">
      <ChangePassword />
      <Card title="Signed-in devices" subtitle="Lost a phone, or used a shared computer? Sign out everywhere.">
        <button className="btn btn-ghost st-danger" onClick={() => void logoutAll()}>
          <i className="bi bi-box-arrow-right" /> Log out of all devices
        </button>
      </Card>
    </Section>
  )
}

const RENDER: Record<SectionKey, () => ReactNode> = {
  studio: () => <StudioSection />,
  billing: () => <BillingSection />,
  'photo-selection': () => <PhotoSelectionSection />,
  reminders: () => <RemindersSection />,
  expenses: () => <ExpensesSection />,
  notifications: () => <NotificationsSection />,
  security: () => <SecuritySection />,
}

function Settings() {
  const { section } = useParams()
  if (!section) return <Navigate to="/settings/studio" replace />
  const current = SECTIONS.find((s) => s.key === section)
  if (!current) return <Navigate to="/settings/studio" replace />
  return (
    <div className="stack st-page">
      <PageHeader eyebrow="Account" title="Settings" subtitle="Your studio, defaults, reminders, notifications and security in one place." />
      <div className="st-layout">
        <nav className="st-nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.key}
              to={`/settings/${s.key}`}
              className="st-nav-link"
              // Phones: the chosen tab scrolls into view in the tab row.
              ref={(el) => {
                if (el && s.key === current.key && el.parentElement && el.parentElement.scrollWidth > el.parentElement.clientWidth) el.scrollIntoView({ block: 'nearest', inline: 'center' })
              }}
            >
              <i className={`bi bi-${s.icon}`} aria-hidden="true" />
              <span>{s.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="st-content">{RENDER[current.key]()}</div>
      </div>
    </div>
  )
}

export default Settings
