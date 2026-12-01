import { useQuery } from '@tanstack/react-query'
import { formatINR, type CqVersionDto, type CustomerQuotationDetailDto } from '@weddyzone/shared'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { Modal } from '../Modal'
import { Skeleton, Spinner } from '../ui'
import { canShareFile, copyImage, cqFileUrl, downloadBlob, fetchImage, useRefreshCq, waDigits } from './cqApi'

const fileName = (q: CustomerQuotationDetailDto, v: CqVersionDto) => `${q.number}-${q.customerName}`.replace(/[^\w-]+/g, '-').replace(/-+/g, '-') + (v.version > 1 ? `-v${v.version}` : '')

/** After Generate & send: the image, and the ways to send it (no link is ever made). */
export function CqSendModal({ quotation, onClose }: { quotation: CustomerQuotationDetailDto; onClose: () => void }) {
  const refresh = useRefreshCq()
  const [q, setQ] = useState(quotation)
  const [shown, setShown] = useState<number>(quotation.versions[0]?.version ?? 0)
  const v = q.versions.find((x) => x.version === shown) ?? q.versions[0]
  const latest = q.versions[0]
  const [busy, setBusy] = useState<string | null>(null)
  // The image, ready before any click (sharing must happen inside the click). Keyed by version: the signed links change on every load.
  const img = useQuery({ queryKey: ['customer-quotations', 'image', q.id, v?.version ?? 0], queryFn: () => fetchImage(cqFileUrl(v!.imageUrl)), enabled: Boolean(v), staleTime: Infinity, gcTime: 5 * 60_000, retry: 1 })
  const blob = img.data ?? null
  const imgUrl = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob])
  useEffect(() => () => void (imgUrl && URL.revokeObjectURL(imgUrl)), [imgUrl])

  if (!v)
    return (
      <Modal open onClose={onClose} title={q.number} icon="file-earmark-image" size="md">
        <p>No image yet.</p>
      </Modal>
    )

  const name = fileName(q, v)
  const markSent = async () => {
    try {
      const r = await api.post<CustomerQuotationDetailDto>(`/customer-quotations/${q.id}/sent`)
      setQ((old) => ({ ...r, versions: old.versions }))
      await refresh()
    } catch {
      /* sending worked; the status can be set later */
    }
  }

  const sendWhatsApp = async () => {
    if (!blob) return
    const file = new File([blob], `${name}.jpg`, { type: 'image/jpeg' })
    setBusy('wa')
    try {
      if (canShareFile(file)) {
        await navigator.share({ files: [file], title: `Quotation ${q.number}` })
        await markSent()
        return
      }
      let copied = true
      try {
        await copyImage(blob)
      } catch {
        copied = false
      }
      downloadBlob(blob, `${name}.jpg`)
      window.open(`https://wa.me/${waDigits(q.phone)}`, '_blank', 'noopener')
      await markSent()
      toast.success(copied ? 'Image copied — paste it (Ctrl+V) in the chat and send.' : 'Image downloaded — attach it in the chat and send.', { duration: 10_000 })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error('Could not open sharing. Use Download JPEG and attach it in WhatsApp.')
    } finally {
      setBusy(null)
    }
  }

  const download = async (kind: 'jpg' | 'pdf') => {
    setBusy(kind)
    try {
      const b = kind === 'jpg' && blob ? blob : await fetchImage(cqFileUrl(kind === 'jpg' ? v.imageUrl : v.pdfUrl))
      downloadBlob(b, `${name}.${kind}`)
      await markSent()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    if (!blob) return
    setBusy('copy')
    try {
      await copyImage(blob)
      await markSent()
      toast.success('Image copied')
    } catch (e) {
      toast.error((e as Error).message || 'Could not copy the image')
    } finally {
      setBusy(null)
    }
  }

  const old = v.version !== latest.version
  return (
    <Modal open onClose={onClose} title={`${q.number} · ${q.customerName}`} subtitle={`${q.event} · ${formatINR(q.finalPricePaise)} · Version ${v.version}`} icon="file-earmark-image" size="lg" className="cq-send">
      <div className="cq-send-body">
        <div className="cq-send-img">{imgUrl ? <img src={imgUrl} alt={`Quotation ${q.number} for ${q.customerName}`} data-testid="cq-image" /> : <Skeleton width="100%" height={520} radius={12} />}</div>
        <div className="cq-send-side">
          {old && (
            <p className="cq-note" role="status">
              <i className="bi bi-clock-history" /> You’re viewing version {v.version}. The latest is version {latest.version}.
            </p>
          )}
          <button type="button" className="btn btn-primary cq-wa" onClick={() => void sendWhatsApp()} disabled={!blob || busy !== null}>
            {busy === 'wa' ? <Spinner size={14} /> : <i className="bi bi-whatsapp" />} Send on WhatsApp
          </button>
          <p className="field-hint">On a phone, WhatsApp opens with the image attached. On a computer the image is copied and downloaded, and the chat with {q.phone.replace(/^\+91/, '+91 ')} opens: paste it (Ctrl+V) and send.</p>
          <button type="button" className="btn btn-ghost" onClick={() => void download('jpg')} disabled={!blob || busy !== null}>
            {busy === 'jpg' ? <Spinner size={14} /> : <i className="bi bi-download" />} Download JPEG
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void download('pdf')} disabled={busy !== null}>
            {busy === 'pdf' ? <Spinner size={14} /> : <i className="bi bi-file-earmark-pdf" />} Download PDF
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void copy()} disabled={!blob || busy !== null}>
            {busy === 'copy' ? <Spinner size={14} /> : <i className="bi bi-clipboard" />} Copy image
          </button>
          {q.versions.length > 1 && (
            <div className="cq-versions">
              <label htmlFor="cq-version">Versions</label>
              <select id="cq-version" value={v.version} onChange={(e) => setShown(Number(e.target.value))}>
                {q.versions.map((x) => (
                  <option key={x.version} value={x.version}>
                    Version {x.version} · {new Date(x.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
                    {x.version === latest.version ? ' (latest)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="field-hint">No link is made: only the image is sent.</p>
        </div>
      </div>
    </Modal>
  )
}
