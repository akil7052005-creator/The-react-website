import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useMe } from '../auth/AuthProvider'

/**
 * /refer-and-earn: only while Refer & Earn is on (REFERRALS_ENABLED on the server, reported in /auth/me → features).
 * Off, the page does not exist for anyone: an old bookmark or notification link lands on the dashboard.
 */
export function ReferralsRoute({ children }: { children: ReactNode }) {
  return useMe().features.referrals === true ? <>{children}</> : <Navigate to="/" replace />
}
