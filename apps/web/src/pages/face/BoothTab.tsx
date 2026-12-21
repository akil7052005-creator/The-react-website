import { BOOTH_FOLDER, BOOTH_TITLE_MAX, type BoothSetup, type BoothStudioDto } from '@weddyzone/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { qrDataUrl } from '../../components/face/faceCard'
import { useConfirm } from '../../components/Modal'
import { Card, ErrorState, PageSkeleton, Toggle } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { copyText } from '../../lib/whatsapp'
import '../../styles/booth.css'

/** The event's "Selfie booth" tab: turn it on, open its link on the venue's tablet, see the photos. */
export function BoothTab({ projectId }: { projectId: string }) {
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

  useEffect(() => {
    let alive = true
    if (url) void qrDataUrl(url, 360).then((u) => alive && setQr(u))
    return () => {
      alive = false
    }
  }, [url])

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
    if (await confirm({ title: 'Make a new booth link?', message: 'The old link stops working at once. Open the new one on the tablet.', confirmLabel: 'Make new link', tone: 'danger' })) renew.mutate()
  }

  return (
    <div className="stack">
      <Card title="Selfie booth" subtitle="A photo booth on a tablet at the venue. Guests pick a filter, take a photo and scan a QR code to get it.">
        <div className="stack">
          <Toggle checked={b.enabled} disabled={save.isPending} onChange={() => save.mutate({ enabled: !b.enabled, title: b.title })} label={b.enabled ? 'The booth is on' : 'The booth is off'} />
          <form className="bo-setup-link" onSubmit={submit}>
            <label htmlFor="bo-names">Names on the photo</label>
            <input id="bo-names" className="input" maxLength={BOOTH_TITLE_MAX} value={names} placeholder={b.defaultTitle} onChange={(e) => setTitle(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={save.isPending || names.trim() === b.title}>
              Save
            </button>
          </form>
        </div>
      </Card>

      {url && b.enabled && (
        <Card title="Open it on the tablet" subtitle="Scan this with the tablet’s camera, or send yourself the link.">
          <div className="stack">
            {qr && <img className="bo-setup-qr" src={qr} alt="QR code of the booth link" />}
            <div className="bo-setup-link">
              <code>{url}</code>
              <button type="button" className="btn btn-ghost" onClick={() => void copyText(url).then(() => toast.success('Link copied'), () => toast.error('Could not copy'))}>
                <i className="bi bi-copy" aria-hidden="true" /> Copy
              </button>
              <a className="btn btn-ghost" href={url} target="_blank" rel="noreferrer">
                <i className="bi bi-box-arrow-up-right" aria-hidden="true" /> Open
              </a>
              <button type="button" className="btn btn-ghost" disabled={renew.isPending} onClick={() => void newLink()}>
                New link
              </button>
            </div>
            <ul className="bo-tips">
              <li>Don’t sign in to your studio on the booth tablet.</li>
              <li>Keep guests on the booth: use Guided Access (iPad) or screen pinning (Android).</li>
              <li>The first opening downloads about 18 MB, so open it once before the event starts.</li>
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
  )
}
