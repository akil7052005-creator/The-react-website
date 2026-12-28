import { useQueryClient } from '@tanstack/react-query'
import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { LiveBar } from '../components/face/live/LiveBar'
import { liveRunner } from '../components/face/live/liveRunner'
import { PlanBanner } from '../components/PlanBanner'
import Sidebar from '../components/Sidebar'
import Topbar from '../components/Topbar'
import { GlobalDialogs } from '../components/GlobalDialogs'
import { PageSkeleton } from '../components/ui'

function AppLayout() {
  // Controls the slide-in sidebar on phones/tablets.
  const [navOpen, setNavOpen] = useState(false)
  // The dashboard and My Subscription show the plan banner themselves (always, not just when urgent).
  const { pathname } = useLocation()
  const ownBanner = pathname === '/' || pathname === '/my-subscription'
  // After a reload, a live folder that was being watched is watched again from whichever page the studio is on (not only the event's page), with its totals.
  const qc = useQueryClient()
  useEffect(() => {
    void liveRunner.checkResume(null, qc)
  }, [qc])

  return (
    <div className={`app ${navOpen ? 'nav-open' : ''}`}>
      <Sidebar onNavigate={() => setNavOpen(false)} />
      <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="main">
        <Topbar onMenu={() => setNavOpen(true)} />
        <main className="content">
          <LiveBar />
          {!ownBanner && (
            <div style={{ marginBottom: 16 }}>
              <PlanBanner />
            </div>
          )}
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <GlobalDialogs />
    </div>
  )
}

export default AppLayout
