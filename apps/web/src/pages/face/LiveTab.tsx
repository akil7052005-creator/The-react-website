import { useQueryClient } from '@tanstack/react-query'
import type { FaceEventDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useFaceActions } from '../../components/face/faceApi'
import { CameraGuide } from '../../components/face/live/CameraGuide'
import { canWatchFolder, LIVE_EVENT_FOLDER, liveRunner, pickLiveFolder, useLiveState } from '../../components/face/live/liveRunner'
import { Card, Toggle } from '../../components/ui'
import { isApiError } from '../../lib/api'

const clock = (t: number | null) => (t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '–')
const n = (v: number) => v.toLocaleString('en-IN')

/** Live during the event: the guests' own photo pages fill up as photos arrive, and a folder on this computer is sent by itself. */
export function LiveTab({ event }: { event: FaceEventDto }) {
  const { save } = useFaceActions(event.projectId)
  const qc = useQueryClient()
  const live = useLiveState()
  const [existing, setExisting] = useState(true)
  const [starting, setStarting] = useState(false)
  const on = event.setup.liveGallery === true
  const here = live.status === 'watching' && live.projectId === event.projectId
  const elsewhere = live.status === 'watching' && live.projectId !== event.projectId
  const resumable = live.status === 'idle' && live.resumable?.projectId === event.projectId ? live.resumable : null

  async function toggle() {
    try {
      await save.mutateAsync({ ...event.setup, liveGallery: !on })
      toast.success(on ? 'Live gallery is off' : 'Live gallery is on')
    } catch (err) {
      toast.error(isApiError(err) ? err.message : 'Could not save')
    }
  }

  async function begin() {
    setStarting(true)
    try {
      const dir = await pickLiveFolder()
      if (dir) await liveRunner.start(event.projectId, dir, qc, existing)
    } catch {
      toast.error('The browser did not let Wedmanage open that folder. Please choose it again and allow access.')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="fr-live">
      <Card title="Live gallery for guests">
        <div className="stack-sm">
          <Toggle checked={on} onChange={() => void toggle()} disabled={save.isPending} label="Guests see their photos during the event" />
          <p className="muted fr-note">
            Every guest gets a private photo page (their own link) the moment they register. When this is on, which it is for every new event, photos that clearly show them appear there as soon as you add the photos, during the event or after it, and more appear as you add more. They stay private to that guest.
          </p>
          <p className="muted fr-note">
            Only very sure matches show up by themselves. Photos that are close but not certain stay in “please check” until you look at them. You still review each guest and send the photos as before. When this is off, the page opens but says the photos are not ready yet, and shows them only after you have reviewed the guest.
          </p>
          {on && event.windowState !== 'open' && <p className="fr-live-warn">Guests can only register while the QR is open. Check “QR &amp; Setup”.</p>}
        </div>
      </Card>

      <Card title="Send photos from a folder on this computer">
        <div className="stack-sm">
          <p className="muted fr-note">
            Pick the folder your camera sends its photos to (for example by FTP with a small program such as the camera maker’s own or FileZilla Server). Wedmanage looks at it every few seconds and sends new photos to the event folder “{LIVE_EVENT_FOLDER}”. Then the guests who registered are looked for in them. A guest who registers while you are watching is looked for in the photos already sent too, by itself (about once a minute, with the Accurate engine).
          </p>

          {!canWatchFolder() && <p className="fr-live-warn">Watching a folder needs Chrome or Edge on a computer. It does not work on a phone or tablet.</p>}

          {elsewhere && (
            <div className="fr-live-status" role="status">
              <p>Another event is being watched right now (folder “{live.folderName}”). Stop it before you start this one.</p>
              <button type="button" className="btn btn-ghost" onClick={() => liveRunner.stop()}>
                <i className="bi bi-stop-circle" aria-hidden="true" /> Stop watching
              </button>
            </div>
          )}

          {here && (
            <div className="fr-live-status" role="status" aria-live="polite">
              <p className="fr-window-state open">
                <i className="bi bi-circle-fill" aria-hidden="true" /> Watching “{live.folderName}”
              </p>
              <p>
                {live.lastScan === null
                  ? 'Looking at the folder…'
                  : `${n(live.found)} photo${live.found === 1 ? '' : 's'} in the folder · ${n(live.sent)} sent · ${n(live.waiting)} waiting · last look ${clock(live.lastScan)}`}
              </p>
              {live.uploading && (
                <p>
                  Sending {n(live.uploading.done)} of {n(live.uploading.total)}…
                </p>
              )}
              {live.reading && (
                <p>
                  Looking for guests: {n(live.reading.read)} of {n(live.reading.queued)} photos read
                  {live.reading.checking ? ` · second look ${n(live.reading.checking.done)} of ${n(live.reading.checking.total)}` : ''}
                </p>
              )}
              {live.catchUp && (
                <p>
                  Looking for guests who registered later in the earlier photos · {live.catchUp.text}
                </p>
              )}
              {live.readTotal > 0 && (
                <p>
                  Guests were looked for in {n(live.readTotal)} photo{live.readTotal === 1 ? '' : 's'}.
                </p>
              )}
              {live.gaveUp > 0 && (
                <p className="fr-live-warn">
                  {n(live.gaveUp)} photo{live.gaveUp === 1 ? '' : 's'} could not be sent after three tries and {live.gaveUp === 1 ? 'was' : 'were'} left out. Add {live.gaveUp === 1 ? 'it' : 'them'} with “Upload Folder” on the event page.
                </p>
              )}
              <button type="button" className="btn btn-ghost danger" onClick={() => liveRunner.stop()}>
                <i className="bi bi-stop-circle" aria-hidden="true" /> Stop watching
              </button>
            </div>
          )}

          {resumable && (
            <div className="fr-live-status" role="status">
              <p>Watching “{resumable.folderName}” stopped when the page was reloaded. The browser needs you to allow the folder once more.</p>
              <button type="button" className="btn btn-primary" onClick={() => void liveRunner.resume(qc)}>
                <i className="bi bi-play-circle" aria-hidden="true" /> Continue watching “{resumable.folderName}”
              </button>
            </div>
          )}

          {live.notice && live.projectId === event.projectId && <p className={live.notice.kind === 'error' ? 'fr-live-error' : 'fr-live-warn'}>{live.notice.text}</p>}

          {!here && !elsewhere && canWatchFolder() && (
            <>
              <label className="fr-live-check">
                <input type="checkbox" checked={existing} onChange={(e) => setExisting(e.target.checked)} />
                <span>Also send the photos that are in the folder already</span>
              </label>
              <div>
                <button type="button" className="btn btn-primary" disabled={starting} onClick={() => void begin()}>
                  <i className="bi bi-folder2-open" aria-hidden="true" /> {starting ? 'Starting…' : 'Choose folder and start'}
                </button>
              </div>
            </>
          )}

          <p className="muted fr-note">
            Keep this page open and the computer awake while you watch a folder; closing the tab or letting the computer sleep stops it. If you reload the page, watching carries on by itself (the browser may ask you to allow the folder again: press “Continue watching”). A photo goes up once its file has stopped growing, so a photo still arriving over FTP is never sent half done. Wedmanage only reads the folder; it never moves or changes your photos.
          </p>
        </div>
      </Card>

      <Card title="Connect your camera (step by step)">
        <CameraGuide />
      </Card>
    </div>
  )
}
