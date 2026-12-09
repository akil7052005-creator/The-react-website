import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isStaleVersionError, reloadForNewVersion } from './staleVersion'

describe('stale version (a deploy replaced the page files)', () => {
  beforeEach(() => window.sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('recognises the errors a missing or non-JavaScript page file gives', () => {
    expect(isStaleVersionError(new TypeError('Failed to fetch dynamically imported module: https://www.wedmanage.com/assets/Expenses-abc.js'))).toBe(true)
    expect(isStaleVersionError(new TypeError('error loading dynamically imported module: https://x/assets/a.js'))).toBe(true)
    expect(isStaleVersionError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isStaleVersionError(new TypeError("Failed to load module script: Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of \"text/html\". Strict MIME type checking is enforced for module scripts per HTML spec. is not a valid JavaScript MIME type"))).toBe(true)
  })
  it('does not treat a normal page crash as a new version', () => {
    expect(isStaleVersionError(new Error("Cannot read properties of undefined (reading 'map')"))).toBe(false)
    expect(isStaleVersionError(undefined)).toBe(false)
    expect(isStaleVersionError({ status: 404 })).toBe(false)
  })
  it('reloads once; the same tab does not reload again within 30 seconds (no loop), then can', () => {
    const reload = vi.fn()
    expect(reloadForNewVersion(1_000_000, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadForNewVersion(1_010_000, reload)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadForNewVersion(1_031_000, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })
  it('does not reload when the browser blocks storage (it could loop)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const reload = vi.fn()
    expect(reloadForNewVersion(1, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})
