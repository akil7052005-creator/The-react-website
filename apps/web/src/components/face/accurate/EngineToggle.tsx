import { setEngine, useFaceEngine } from './pref'
import { accurateSupported } from './pool'

/** The choice between the Accurate engine (the default) and the standard one on this computer; not shown where the browser can't run the Accurate one. */
export function EngineToggle({ disabled }: { disabled?: boolean }) {
  const engine = useFaceEngine()
  if (!accurateSupported()) return null
  return (
    <label className="rm-check" data-testid="engine-toggle">
      <input type="checkbox" disabled={disabled} checked={engine === 'accurate'} onChange={(e) => setEngine(e.target.checked ? 'accurate' : 'standard')} />
      <span>
        Use the Accurate engine. A newer way of recognising faces that finds more of each guest’s photos and matches fewer wrong ones, but reads slower, most in big group photos. It runs on this computer only and
        downloads about 80 MB the first time. Untick it to use the standard engine.
      </span>
    </label>
  )
}
