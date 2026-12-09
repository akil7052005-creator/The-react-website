// A tab opened before a deploy asks for page files the new version no longer has (every deploy renames them, and the
// site answers a removed file with an HTML page), so changing pages fails to load the page's code. The fix is to load
// the newest version: reload, once. If it fails again straight after (a real outage), say so instead of reloading in a loop.

const KEY = 'wm-version-reload-at'
const LOOP_GUARD_MS = 30_000

/** The error a page's code fails with when its file is gone or isn't JavaScript. */
export function isStaleVersionError(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? '')
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|not a valid JavaScript MIME type|Unable to preload CSS/i.test(text)
}

/** Reloads to get the newest version. False (and no reload) when it already did within the last 30 seconds. */
export function reloadForNewVersion(now = Date.now(), reload: () => void = () => window.location.reload()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(KEY) ?? 0)
    if (now - last < LOOP_GUARD_MS) return false
    window.sessionStorage.setItem(KEY, String(now))
  } catch {
    return false // storage blocked: no way to tell a loop from a first time, so don't risk one
  }
  reload()
  return true
}
