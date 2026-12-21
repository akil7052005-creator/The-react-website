import { BOOTH_FOLDER, BOOTH_TITLE_MAX, type BoothSetup, type BoothStudioDto, type FaceEventDto } from '@weddyzone/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { fileSlug, qrDataUrl, saveFile, shareQr, standeePdf, tableCardPdf, type CardContent } from '../../components/face/faceCard'
import { useConfirm } from '../../components/Modal'
import { Card, ErrorState, PageSkeleton, Skeleton, Toggle } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { copyText } from '../../lib/whatsapp'
import { ShowOnScreen } from './SetupTab'
import '../../styles/booth.css'

/** The event's "Selfie booth" tab: turn it on, show its QR to the guests (or open it on a tablet), see the photos. */
export function BoothTab({ event }: { event: FaceEventDto }) {
  const projectId = event.projectId
  const qc = useQueryClient()
  const confirm = useConfirm()
  const key = ['face', 'booth', projectId]
  const path = `/face-recognition/${projectId}/booth`
  const q = useQuery({ queryKey: key, queryFn: () => api.get<BoothStudioDto>(path) })
  const failed = (e: unknown) => toast.error(isApiError(e) ? e.message : 'Could not save')
  const save = useMutation({ mutationFn: (b: BoothSetup) => api.put<BoothStudioDto>(path, b), onSuccess: (d) => qc.setQueryData(key, d), onError: failed })
  const renew = useMutation({ mutationFn: () => api.post<BoothStudioDto>(`${path}/new-link`), onSuccess: (d) => qc.setQueryData(key, d), onError: failed })
  const [title, setTitle] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const url = q.data?.url ?? null
  // The guests' QR: the booth on their own phone, where the photo is saved without a second QR.
  const guestUrl = url ? `${url}?guest=1` : null
  const [screen, setScreen] = useState(false)
  const closeScreen = useCallback(() => setScreen(false), [])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    if (guestUrl) void qrDataUrl(guestUrl, 480).then((u) => alive && setQr(u))
    return () => {
      alive = false
    }
  }, [guestUrl])

  if (q.isPending) return <PageSkeleton />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const b = q.data
  const names = title ?? b.title

  async function submit(e: FormEvent) {
    e.preventDefault()
    await save.mutateAsync({ enabled: b.enabled, title: names.trim() }).then(() => {
      setTitle(null)
      toast.success('Saved')
    }, () => undefined)
  }
  async function newLink() {
    if (await confirm({ title: 'Make a new booth link?', message: 'The current QR code and link stop working at once. Print the new QR, and open the new link on the tablet.', confirmLabel: 'Make new link', tone: 'danger' })) renew.mutate()
  }

  const card: CardContent = { url: guestUrl ?? '', coupleName: b.title || b.defaultTitle, eventName: event.eventName, studioName: event.studioName, coverUrl: event.coverUrl ? fileUrl(event.coverUrl)! : null, booth: true }
  const fileName = fileSlug('booth-qr', event.eventName)
  const shareText = `Take a selfie with a filter at ${event.eventName}! Scan or tap: ${guestUrl}`
  const copy = (link: string) => void copyText(link).then(() => toast.success('Link copied'), () => toast.error('Could not copy'))

  /** A file to print or keep, made when asked for. */
  async function download(make: () => Promise<string>, file: string) {
    setBusy(true)
    try {
      const href = await make()
      saveFile(href, file)
      if (href.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(href), 10_000)
    } catch {
      toast.error('Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (screen && guestUrl) return <ShowOnScreen c={card} onClose={closeScreen} />

  return (
    <div className="fr-setup">
      <div className="fr-setup-form">
        <Card title="Selfie booth" subtitle="Guests scan the QR and take a photo with a filter on their own phone. A tablet at the venue works too.">
          <div className="stack">
            <Toggle checked={b.enabled} disabled={save.isPending} onChange={() => save.mutate({ enabled: !b.enabled, title: b.title })} label={b.enabled ? 'The booth is on' : 'The booth is off'} />
            <form className="bo-setup-link" onSubmit={submit}>
              <label htmlFor="bo-names">Names on the photo</label>
              <input id="bo-names" className="input" maxLength={BOOTH_TITLE_MAX} value={names} placeholder={b.defaultTitle} onChange={(e) => setTitle(e.target.value)} />
              <button type="submit" className="btn btn-primary" disabled={save.isPending || names.trim() === b.title}>
                Save
              </button>
            </form>
            <ul className="bo-tips">
              <li>Anyone with the QR can add photos while the booth is on, so turn it off after the event.</li>
              <li>A guest’s phone downloads about 7 MB the first time.</li>
            </ul>
          </div>
        </Card>

        {url && b.enabled && (
          <Card title="Using a tablet as a booth?" subtitle="Open this link on the tablet. After each photo it shows a QR for the guest to scan.">
            <div className="stack">
              <div className="bo-setup-link">
                <code>{url}</code>
                <button type="button" className="btn btn-ghost" onClick={() => copy(url)}>
                  <i className="bi bi-copy" aria-hidden="true" /> Copy
                </button>
                <a className="btn btn-ghost" href={url} target="_blank" rel="noreferrer">
                  <i className="bi bi-box-arrow-up-right" aria-hidden="true" /> Open
                </a>
              </div>
              <ul className="bo-tips">
                <li>Don’t sign in to your studio on the booth tablet.</li>
                <li>Keep guests on the booth: use Guided Access (iPad) or screen pinning (Android).</li>
                <li>The first opening downloads the filters, so open it once before the event starts.</li>
              </ul>
            </div>
          </Card>
        )}

        <Card title={`Booth photos (${b.photos})`} subtitle={`Saved in the event’s “${BOOTH_FOLDER}” folder. Face Recognition matches them too.`}>
          {b.recent.length > 0 ? (
            <div className="bo-thumbs">
              {b.recent.map((p) => (
                <img key={p.id} src={fileUrl(p.thumbUrl)} alt="Booth photo" loading="lazy" />
              ))}
            </div>
          ) : (
            <p>No photos yet.</p>
          )}
        </Card>
      </div>

      <section className="fr-qr-side" aria-label="Guest QR code">
        <div className={`fr-window-state ${b.enabled ? 'open' : 'off'}`}>
          <i className="bi bi-circle-fill" aria-hidden="true" /> {b.enabled ? 'On: guests can scan' : 'Off: turn the booth on to get its QR'}
        </div>
        {guestUrl && b.enabled && (
          <>
            <div className="fr-qr">{qr ? <img src={qr} width={240} height={240} alt="Selfie booth QR code for guests" /> : <Skeleton width={240} height={240} radius={12} />}</div>
            <p className="fr-url" title={guestUrl}>
              {guestUrl}
            </p>
            <div className="fr-qr-actions">
              <button type="button" className="btn btn-primary" onClick={() => setScreen(true)}>
                <i className="bi bi-display" aria-hidden="true" /> Show on screen
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void download(() => qrDataUrl(guestUrl, 2000), `${fileName}.png`)}>
                <i className="bi bi-download" aria-hidden="true" /> QR (PNG)
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void download(async () => URL.createObjectURL(await tableCardPdf(card)), `${fileName}-table-card.pdf`)}>
                <i className="bi bi-file-earmark-pdf" aria-hidden="true" /> Table card
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void download(async () => URL.createObjectURL(await standeePdf(card)), `${fileName}-a4-standee.pdf`)}>
                <i className="bi bi-file-earmark-pdf" aria-hidden="true" /> A4 standee
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void shareQr(qr, fileName, event.eventName, shareText)}>
                <i className="bi bi-whatsapp" aria-hidden="true" /> Share on WhatsApp
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => copy(guestUrl)}>
                <i className="bi bi-link-45deg" aria-hidden="true" /> Copy link
              </button>
              <button type="button" className="btn btn-ghost danger" disabled={renew.isPending} onClick={() => void newLink()}>
                <i className="bi bi-arrow-repeat" aria-hidden="true" /> New link
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
