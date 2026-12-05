import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type InvoiceDetailDto, type InvoiceDto, type MessagePreviewDto, type SendResultDto } from '@weddyzone/shared'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { sendViaWhatsApp, syncCredits } from '../../lib/whatsapp'
import { formatMoney } from '../../utils/format'
import { canShareFile, downloadBlob } from '../customerQuotations/cqApi'
import { Modal } from '../Modal'
import { Spinner } from '../ui'
import { invoiceImageName, renderInvoicePng } from './invoiceImage'
import { invoiceFileName, renderInvoicePdf } from './invoicePdf'

/** A phone or tablet: its share sheet always lists WhatsApp, so it needs no other way. */
export function isPhoneOrTablet(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints) {
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
}

/** The browser can hand a picture to a share box (phones, and Chrome or Edge on Windows). */
const hasShareBox = () => canShareFile(new File([new Uint8Array(1)], 'invoice.png', { type: 'image/png' }))

/**
 * Puts the PNG (and nothing else) on the clipboard. Resolves to null when the browser took it, else why it
 * didn't. Must be called straight from a click.
 */
async function copyPng(png: Blob): Promise<string | null> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return null
  } catch (e) {
    return e instanceof Error && e.message ? e.message : 'the browser did not allow it'
  }
}

/** Says what really happened. The toast stays while the studio is in WhatsApp, with a way to copy again. */
async function copyAndReport(png: Blob, id: string) {
  const problem = await copyPng(png)
  const again = { label: 'Copy again', onClick: (e: { preventDefault(): void }) => (e.preventDefault(), void copyAndReport(png, id)) }
  const stays = { id, action: again, className: 'wz-toast-action' }
  if (problem) toast.error('Could not copy the image', { ...stays, description: `${problem}. The image is downloaded: attach that file in WhatsApp.`, duration: Infinity })
  else toast.success('Image copied ✓', { ...stays, description: 'In WhatsApp press Ctrl+V (⌘V on Mac). If something else pastes, press “Copy again” first.', duration: 120_000 })
  return !problem
}

/**
 * "Send on WhatsApp" for an invoice: an image of it goes, with no text, the same way as a customer quotation. The
 * share box opens with the image attached and the studio chooses WhatsApp and the customer. A WhatsApp link can't
 * carry a file, so without a share box (or by choice, on a computer) the image is copied and downloaded and the
 * chat opens for pasting. 1 credit (when sharing, once the share box took the file).
 */
export function InvoiceSendModal({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const qc = useQueryClient()
  const credits = useMeQuery({ cached: true }).data?.studio?.creditBalance
  const [busy, setBusy] = useState(false)
  const [shareBox] = useState(hasShareBox)
  // One click, one send: also guards the moment before the button is shown as disabled.
  const sending = useRef(false)
  const makingPdf = useRef(false)
  // Both are ready before the click: sharing and copying must happen inside it.
  const preview = useQuery({ queryKey: ['invoice-send-preview', invoice.id], queryFn: () => api.get<MessagePreviewDto>(`/invoices/${invoice.id}/send-preview`), staleTime: 0, gcTime: 0 })
  const image = useQuery({
    queryKey: ['invoice-image', invoice.id],
    queryFn: async () => renderInvoicePng(await api.get<InvoiceDetailDto>(`/invoices/${invoice.id}`)),
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  })
  const short = preview.data && credits !== undefined && credits < preview.data.creditCost
  const ready = Boolean(preview.data && image.data?.size) && !short
  const name = invoiceImageName(invoice.number)
  const send = (delivery: 'share' | 'copy' | 'download') => api.post<SendResultDto>(`/invoices/${invoice.id}/send`, { delivery })
  const done = `Invoice ${invoice.number} sent to ${invoice.client.name}`

  const openChat = async (delivery: 'copy' | 'download') => {
    setBusy(true)
    try {
      await sendViaWhatsApp(() => send(delivery), qc, done)
      onClose()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
      sending.current = false
    }
  }

  const onComputer = async (png: Blob) => {
    setBusy(true)
    // The image is the last thing put on the clipboard before the chat opens, while this window has the focus.
    const copied = await copyAndReport(png, `invoice-copy-${invoice.id}`)
    downloadBlob(png, name)
    if (copied) return openChat('copy')
    // Not copied: nothing carries on by itself. The studio chooses to attach the downloaded file.
    setBusy(false)
    sending.current = false
    toast.info('WhatsApp was not opened', { id: `invoice-chat-${invoice.id}`, className: 'wz-toast-action', duration: Infinity, action: { label: 'Open WhatsApp', onClick: () => void openChat('download') } })
  }

  const onShare = (files: File[]) => {
    setBusy(true)
    navigator
      .share({ files }) // no title or caption: the customer gets the invoice alone
      .then(
        async () => {
          const r = await send('share')
          syncCredits(qc, r.creditBalance)
          toast.success(done, { description: `1 credit used · ${r.creditBalance.toLocaleString('en-IN')} left` })
          void qc.invalidateQueries({ queryKey: ['whatsapp-messages'] })
          onClose()
        },
        (e: Error) => {
          if (e.name === 'AbortError') return // the box was closed: nothing is sent or charged
          downloadBlob(files[0], name)
          toast.error('Could not open sharing. The invoice image is downloaded: attach it in WhatsApp.')
        },
      )
      .catch(toastError)
      .finally(() => {
        setBusy(false)
        sending.current = false
      })
  }

  const onSend = (way: 'share' | 'paste') => {
    const png = image.data
    if (!png?.size || sending.current) return
    sending.current = true
    const file = new File([png], name, { type: 'image/png' })
    if (way === 'share' && canShareFile(file)) onShare([file])
    else void onComputer(png)
  }

  const downloadPdf = async () => {
    if (makingPdf.current) return
    makingPdf.current = true
    try {
      downloadBlob(await renderInvoicePdf(await api.get<InvoiceDetailDto>(`/invoices/${invoice.id}`)), invoiceFileName(invoice.number))
    } catch (e) {
      toastError(e)
    } finally {
      makingPdf.current = false
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Send ${invoice.number} on WhatsApp?`}
      icon="whatsapp"
      size="sm"
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onSend('share')} disabled={!ready || busy}>
            {busy || (!ready && !short && !image.isError && !preview.isError) ? <Spinner size={14} /> : <i className="bi bi-whatsapp" />} Send on WhatsApp
          </button>
        </>
      }
    >
      <p>
        An image of the invoice ({formatMoney(invoice.totalPaise)}) goes to <strong>{invoice.client.name}</strong>. This uses <strong>1 credit</strong>.
      </p>
      <p className="muted">
        {shareBox
          ? `A share box opens with the invoice image attached: choose WhatsApp, then ${invoice.client.name}, and send.`
          : 'The image is copied and downloaded, and the chat opens. Paste the image (Ctrl+V) and send.'}
      </p>
      <div className="inv-send-more">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void downloadPdf()}>
          <i className="bi bi-file-earmark-pdf" /> Download the PDF only
        </button>
        {shareBox && !isPhoneOrTablet() && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSend('paste')} disabled={!ready || busy}>
            <i className="bi bi-clipboard" /> Open the chat and paste instead
          </button>
        )}
      </div>
      {short && (
        <p className="field-error" role="alert">
          Not enough WhatsApp credit. <Link to="/whatsapp-credit">Buy credit</Link>
        </p>
      )}
      {(image.isError || preview.isError) && (
        <p className="field-error" role="alert">
          {((image.error ?? preview.error) as Error).message}
        </p>
      )}
    </Modal>
  )
}
