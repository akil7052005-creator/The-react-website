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

  it('is the Accurate engine until someone switches to the standard one', () => {
    expect(getEngine()).toBe('accurate')
    setEngine('standard')
    expect(localStorage.getItem(ENGINE_KEY)).toBe('standard')
    expect(getEngine()).toBe('standard')
    setEngine('accurate')
    expect(localStorage.getItem(ENGINE_KEY)).toBeNull()
    expect(getEngine()).toBe('accurate')
  })

  it('a computer that chose the Accurate engine in the beta keeps it', () => {
    localStorage.setItem(ENGINE_KEY, 'accurate')
    expect(getEngine()).toBe('accurate')
  })

  it('uses the standard engine where the browser can’t run the Accurate one', () => {
    supported.mockReturnValue(false)
    expect(getEngine()).toBe('standard')
    setEngine('accurate')
    expect(getEngine()).toBe('standard')
  })

  it('tells the page when it changes', () => {
    const seen = vi.fn()
    window.addEventListener('face-engine-changed', seen)
    setEngine('standard')
    expect(seen).toHaveBeenCalledTimes(1)
    window.removeEventListener('face-engine-changed', seen)
  })
})
