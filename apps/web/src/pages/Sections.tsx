import { Suspense, type ReactNode } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useMe } from '../auth/AuthProvider'
import { CardSkeleton } from '../components/ui'
import { useTeamLive } from '../components/team/teamApi'
import { BOOKING_QUOTATION, NAV_LABELS, REMINDERS } from '../nav'

// Pages made of existing pages under shared tabs (the sidebar's "Booking & Quotation" and "Reminders"): the tab
// bar, then the open tab's page exactly as it always was. Each tab is its own address, so links, the browser's
// Back button and a page's own ?tab=… keep working.

interface Tab {
  to: string
  label: string
}

function SectionTabs({ label, tabs }: { label: string; tabs: Tab[] }) {
  const { pathname } = useLocation()
  return (
    <div className="stack section-page">
      <div className="tabs section-tabs" role="tablist" aria-label={label}>
        {tabs.map((t) => {
          const on = pathname === t.to || pathname.startsWith(`${t.to}/`)
          return (
            <Link key={t.to} to={t.to} role="tab" aria-selected={on} className={on ? 'on' : ''}>
              {t.label}
            </Link>
          )
        })}
      </div>
      {/* Each tab's page loads the first time it opens: the tabs stay while it does. */}
      <Suspense fallback={<CardSkeleton rows={5} />}>
        <Outlet />
      </Suspense>
    </div>
  )
}

const useQuotationsLive = () => useMe().features.quotations === true

/** Booking & Quotation: Quotation (the Quotations page, when Quotations is on) and Booking (the bookings list). */
export function BookingQuotationSection() {
  const quotes = useQuotationsLive()
  const tabs = [...(quotes ? [{ to: BOOKING_QUOTATION.quotation, label: 'Quotation' }] : []), { to: BOOKING_QUOTATION.booking, label: 'Booking' }]
  return <SectionTabs label={NAV_LABELS.bookingQuotation} tabs={tabs} />
}

/** /booking-quotation: the first tab. */
export function BookingQuotationIndex() {
  return <Navigate to={useQuotationsLive() ? BOOKING_QUOTATION.quotation : BOOKING_QUOTATION.booking} replace />
}

/** The Quotation tab, only while Quotations is on (else the Booking tab). */
export function QuotationTab({ children }: { children: ReactNode }) {
  return useQuotationsLive() ? <>{children}</> : <Navigate to={BOOKING_QUOTATION.booking} replace />
}

/** Reminders: Customer (bookings and their reminders), Photo Selection, and Team (with Assign team on). */
export function RemindersSection() {
  const team = useTeamLive()
  const tabs = [{ to: REMINDERS.customer, label: 'Customer' }, { to: REMINDERS.photoSelection, label: 'Photo Selection' }, ...(team ? [{ to: REMINDERS.team, label: 'Team' }] : [])]
  return <SectionTabs label={NAV_LABELS.reminders} tabs={tabs} />
}

/** An old address: the same page at its new address, with its ?tab=… and #… kept. */
export function MovedTo({ to }: { to: string }) {
  const { search, hash } = useLocation()
  return <Navigate to={`${to}${search}${hash}`} replace />
}
