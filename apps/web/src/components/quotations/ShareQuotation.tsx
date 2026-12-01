import type { QuotationDto } from '@weddyzone/shared'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { copyText } from '../../lib/whatsapp'
import { Modal } from '../Modal'
import { Skeleton } from '../ui'
import { quotationLink } from './quotationsApi'

const fileName = (title: string) => `quotation-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'link'}`

/** Share a quotation: the studio's own WhatsApp (no credit used), Copy link, QR code. */
export function ShareQuotationModal({ quotation, studioName, onClose }: { quotation: QuotationDto; studioName: string; onClose: () => void }) {
  const link = quotationLink(quotation.token)
  const message = `${studioName}: ${quotation.title}\nPlease fill in your details and choose the services you need:\n${link}`
  const [qr, setQr] = useState<string | null>(null)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  useEffect(() => {
    let alive = true
    QRCode.toDataURL(link, { width: 480, margin: 1, errorCorrectionLevel: 'M' })
      .then((u) => alive && setQr(u))
      .catch(() => alive && setQr(null))
    return () => {
      alive = false
    }
  }, [link])

  const share = async () => {
    try {
      await navigator.share({ title: quotation.title, text: message })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error('Could not open sharing on this device')
    }
  }

  return (
    <Modal open onClose={onClose} title="Share quotation" subtitle={quotation.title} icon="share" size="md" className="qt-share">
      <div className="qt-share-body">
        {!quotation.active && (
          <p className="qt-warn" role="status">
            <i className="bi bi-exclamation-triangle" /> This quotation is off. Customers who open the link see “This quotation is no longer available”.
          </p>
        )}
        <label htmlFor="qt-share-link" className="qt-share-label">
          Link
        </label>
        <div className="qt-share-link">
          <input id="qt-share-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn btn-ghost" onClick={() => void copyText(link)}>
            <i className="bi bi-clipboard" /> Copy link
          </button>
        </div>
        <div className="qt-share-actions">
          <a className="btn btn-primary qt-wa" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
            <i className="bi bi-whatsapp" /> Share on WhatsApp
          </a>
          {canShare && (
            <button type="button" className="btn btn-ghost" onClick={() => void share()}>
              <i className="bi bi-box-arrow-up" /> More options
            </button>
          )}
        </div>
        <p className="field-hint">Opens your own WhatsApp. No WhatsApp credit is used. One link can be sent to many customers.</p>
        <figure className="qt-qr">
          {qr ? <img src={qr} width={200} height={200} alt={`QR code for the quotation link “${quotation.title}”`} /> : <Skeleton width={200} height={200} radius={12} />}
          <figcaption>
            <a className="btn btn-sm btn-ghost" href={qr ?? undefined} download={`${fileName(quotation.title)}.png`} aria-disabled={!qr}>
              <i className="bi bi-download" /> Download QR
            </a>
          </figcaption>
        </figure>
      </div>
    </Modal>
  )
}
