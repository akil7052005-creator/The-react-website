// Which engine finds guests in this browser: the standard one, or the Accurate one (beta). It is a choice made on this
// computer only, off until someone switches it on, and the Accurate engine is only offered where the browser can run it.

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

/** The engine in use here: "accurate" only when it was chosen and this browser can run it. */
export function getEngine(): FaceEngine {
  return stored() === 'accurate' && accurateSupported() ? 'accurate' : 'standard'
}

export function setEngine(engine: FaceEngine) {
  try {
    if (engine === 'accurate') localStorage.setItem(ENGINE_KEY, 'accurate')
    else localStorage.removeItem(ENGINE_KEY)
  } catch {
    // A browser that won't keep settings stays on the standard engine.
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
