import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { supported } = vi.hoisted(() => ({ supported: vi.fn() }))
vi.mock('./pool', () => ({ accurateSupported: supported }))

import { ENGINE_KEY, getEngine, setEngine } from './pref'

describe('which engine this computer uses', () => {
  beforeEach(() => {
    localStorage.clear()
    supported.mockReset().mockReturnValue(true)
  })
  afterEach(() => localStorage.clear())

  it('is the standard engine until someone switches the Accurate one on', () => {
    expect(getEngine()).toBe('standard')
    setEngine('accurate')
    expect(localStorage.getItem(ENGINE_KEY)).toBe('accurate')
    expect(getEngine()).toBe('accurate')
    setEngine('standard')
    expect(localStorage.getItem(ENGINE_KEY)).toBeNull()
    expect(getEngine()).toBe('standard')
  })

  it('stays on the standard engine where the browser can’t run the Accurate one', () => {
    setEngine('accurate')
    supported.mockReturnValue(false)
    expect(getEngine()).toBe('standard')
  })

  it('tells the page when it changes', () => {
    const seen = vi.fn()
    window.addEventListener('face-engine-changed', seen)
    setEngine('accurate')
    expect(seen).toHaveBeenCalledTimes(1)
    window.removeEventListener('face-engine-changed', seen)
  })
})
