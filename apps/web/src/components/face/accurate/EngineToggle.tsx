import { setEngine, useFaceEngine } from './pref'
import { accurateSupported } from './pool'

/** The choice of the Accurate engine (beta) on this computer; not shown where the browser can't run it. */
export function EngineToggle({ disabled }: { disabled?: boolean }) {
  const engine = useFaceEngine()
  if (!accurateSupported()) return null
  return (
    <label className="rm-check" data-testid="engine-toggle">
      <input type="checkbox" disabled={disabled} checked={engine === 'accurate'} onChange={(e) => setEngine(e.target.checked ? 'accurate' : 'standard')} />
      <span>
        Use the Accurate engine (beta). A newer way of recognising faces that can find more of each guest’s photos, but reads slower, most in big group photos. It runs on this computer only and downloads about 80 MB the
        first time.
      </span>
    </label>
  )
}
