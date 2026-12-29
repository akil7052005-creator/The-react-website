import { useQueryClient } from '@tanstack/react-query'
import { Link, matchPath, useLocation } from 'react-router-dom'
import { liveRunner, useLiveState } from './liveRunner'

const n = (v: number) => v.toLocaleString('en-IN')

/**
 * A thin bar on every page of the studio while a live folder is being watched, or was stopped by a reload and waits for one
 * click: so it is clear why the browser asks before reloading, and the watching can be carried on from whichever page the
 * studio is on. The event's own Live tab says all of this itself, so the bar stays away from it, and the "stopped" one is only
 * on the pages of the event it is about (never on another event's page).
 */
export function LiveBar() {
  const live = useLiveState()
  const qc = useQueryClient()
  const { pathname, search } = useLocation()
  if (pathname.startsWith('/face-recognition/') && new URLSearchParams(search).get('tab') === 'live') return null
  const liveTabUrl = (projectId: string) => `/face-recognition/${projectId}?tab=live`
  const onEvent = matchPath('/face-recognition/:projectId', pathname)?.params.projectId

  if (live.status === 'watching' && live.projectId) {
    return (
      <div className="live-bar" role="status">
        <p>
          <i className="bi bi-circle-fill" aria-hidden="true" /> Watching the folder “{live.folderName}” for live photos · {n(live.sent)} sent so far. Keep this tab open.
        </p>
        <Link className="btn btn-ghost btn-sm" to={liveTabUrl(live.projectId)}>
          Open Live tab
        </Link>
      </div>
    )
  }
  if (live.resumable && (!onEvent || onEvent === live.resumable.projectId)) {
    return (
      <div className="live-bar" role="status">
        <p>
          <i className="bi bi-pause-circle" aria-hidden="true" /> Watching “{live.resumable.folderName}” stopped when the page was reloaded. The browser needs you to allow the folder once more.
        </p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void liveRunner.resume(qc)}>
          Continue watching
        </button>
        <Link className="btn btn-ghost btn-sm" to={liveTabUrl(live.resumable.projectId)}>
          Open Live tab
        </Link>
      </div>
    )
  }
  return null
}
