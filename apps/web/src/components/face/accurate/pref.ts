// Which engine finds guests in this browser: the Accurate one (the default) or the standard one. A computer can choose the
// standard one (remembered on that computer only); the Accurate engine is only used where the browser can run it.

import { useSyncExternalStore } from 'react'
import { accurateSupported } from './pool'

export type FaceEngine = 'standard' | 'accurate'

export const ENGINE_KEY = 'face-engine'
const CHANGED = 'face-engine-changed'

const stored = () => {
  try {
    return localStorage.getItem(ENGINE_KEY)
  } catch {
    return null
  }
}

/** The engine in use here: the Accurate one, unless this computer chose the standard one or the browser can't run it. */
export function getEngine(): FaceEngine {
  return stored() !== 'standard' && accurateSupported() ? 'accurate' : 'standard'
}

export function setEngine(engine: FaceEngine) {
  try {
    if (engine === 'standard') localStorage.setItem(ENGINE_KEY, 'standard')
    else localStorage.removeItem(ENGINE_KEY)
  } catch {
    // A browser that won't keep settings uses the Accurate engine (the default) each time.
  }
  window.dispatchEvent(new Event(CHANGED))
}

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener('storage', onChange)
  }
}

/** The engine in use, kept up to date (also when another tab changes it). */
export const useFaceEngine = () => useSyncExternalStore(subscribe, getEngine, () => 'standard' as const)
