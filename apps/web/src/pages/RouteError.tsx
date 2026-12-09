import { useEffect } from 'react'
import { isRouteErrorResponse, useRouteError } from 'react-router-dom'
import { EmptyState } from '../components/ui'
import { isStaleVersionError, reloadForNewVersion } from '../lib/staleVersion'

/**
 * Shown when a page crashes. Replaces React Router's default error screen, which prints the
 * error's stack trace to the user even in production builds. Details go to the console only.
 * A page whose code can't be loaded because a new version was deployed reloads itself once to get it.
 */
function RouteError() {
  const error = useRouteError()
  const stale = isStaleVersionError(error)
  useEffect(() => {
    console.error(error)
    if (stale) reloadForNewVersion()
  }, [error, stale])

  if (stale) {
    return (
      <div className="center-page">
        <div className="card">
          <EmptyState
            icon="arrow-repeat"
            title="A new version is available"
            text="Wedmanage was just updated. Please reload this page to get the newest version."
            action={
              <div className="page-actions">
                <button className="btn btn-primary" onClick={() => window.location.reload()}>
                  Reload
                </button>
              </div>
            }
          />
        </div>
      </div>
    )
  }

  const notFound = isRouteErrorResponse(error) && error.status === 404
  return (
    <div className="center-page">
      <div className="card">
        <EmptyState
          icon={notFound ? 'signpost-split' : 'exclamation-triangle'}
          title={notFound ? 'Page not found' : 'Something went wrong'}
          text={notFound ? "The page you're looking for doesn't exist or has moved." : 'This page ran into a problem. Please reload, or go back to your dashboard.'}
          action={
            <div className="page-actions">
              {!notFound && (
                <button className="btn btn-ghost" onClick={() => window.location.reload()}>
                  Reload
                </button>
              )}
              <a href="/" className="btn btn-primary">
                Back to dashboard
              </a>
            </div>
          }
        />
      </div>
    </div>
  )
}

export default RouteError
