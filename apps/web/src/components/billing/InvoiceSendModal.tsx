import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type InvoiceDetailDto, type InvoiceDto, type MessagePreviewDto, type SendResultDto } from '@weddyzone/shared'
import { useState } from 'react'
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
import { invoiceFileName, renderInvoicePdf } from './invoicePdf'

/** A phone or tablet: its share sheet can hand a file to WhatsApp. */
export function isPhoneOrTablet(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints) {
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
}

/**
 * "Send on WhatsApp" for an invoice: the PDF goes with it. On a phone the share sheet opens with the PDF
 * attached; on a computer the PDF is downloaded and the customer's chat opens with a short note. 1 credit,
 * as before (on a phone it is charged once the share sheet reports the file was handed over).
 */
export function InvoiceSendModal({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const qc = useQueryClient()
  const credits = useMeQuery({ cached: true }).data?.studio?.creditBalance
  const [busy, setBusy] = useState(false)
  // Both are ready before the click: sharing and opening WhatsApp must happen inside it.
  const preview = useQuery({ queryKey: ['invoice-send-preview', invoice.id], queryFn: () => api.get<MessagePreviewDto>(`/invoices/${invoice.id}/send-preview`), staleTime: 0, gcTime: 0 })
  const pdf = useQuery({
    queryKey: ['invoice-pdf', invoice.id],
    queryFn: async () => renderInvoicePdf(await api.get<InvoiceDetailDto>(`/invoices/${invoice.id}`)),
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  })
  const short = preview.data && credits !== undefined && credits < preview.data.creditCost
  const ready = Boolean(preview.data && pdf.data) && !short
  const name = invoiceFileName(invoice.number)
  const send = () => api.post<SendResultDto>(`/invoices/${invoice.id}/send`, { attached: true })
  const done = `Invoice ${invoice.number} sent to ${invoice.client.name}`

  const onComputer = () => {
    setBusy(true)
    // sendViaWhatsApp opens the tab inside the click, then points it at the chat.
    void sendViaWhatsApp(
      async () => {
        const r = await send()
        downloadBlob(pdf.data!, name)
        toast.info(`${name} is downloaded: attach it in the WhatsApp chat, then send.`, { duration: 12_000 })
        return r
      },
      qc,
      done,
    )
      .then(onClose, toastError)
      .finally(() => setBusy(false))
  }

  const onPhone = (file: File) => {
    setBusy(true)
    navigator
      .share({ files: [file], title: `Invoice ${invoice.number}`, text: preview.data!.body })
      .then(
        async () => {
          const r = await send()
          syncCredits(qc, r.creditBalance)
          toast.success(done, { description: `1 credit used · ${r.creditBalance.toLocaleString('en-IN')} left` })
          void qc.invalidateQueries({ queryKey: ['whatsapp-messages'] })
          onClose()
        },
        (e: Error) => {
          if (e.name === 'AbortError') return
          downloadBlob(pdf.data!, name)
          toast.error('Could not open sharing. The PDF is downloaded: attach it in WhatsApp.')
        },
      )
      .catch(toastError)
      .finally(() => setBusy(false))
  }

  const onSend = () => {
    const file = new File([pdf.data!], name, { type: 'application/pdf' })
    if (isPhoneOrTablet() && canShareFile(file)) onPhone(file)
    else onComputer()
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
          <button type="button" className="btn btn-primary" onClick={onSend} disabled={!ready || busy}>
            {busy || (!ready && !short && !pdf.isError && !preview.isError) ? <Spinner size={14} /> : <i className="bi bi-whatsapp" />} Send on WhatsApp
          </button>
        </>
      }
    >
      <p>
        The invoice PDF ({formatMoney(invoice.totalPaise)}) goes to <strong>{invoice.client.name}</strong>. This uses <strong>1 credit</strong>.
      </p>
      <p className="muted">
        {isPhoneOrTablet()
          ? `Your phone’s share sheet opens with the PDF attached: choose WhatsApp, then ${invoice.client.name}.`
          : 'The PDF is downloaded and the chat opens with a short note: attach the downloaded PDF, then send.'}
      </p>
      {pdf.data && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadBlob(pdf.data, name)}>
          <i className="bi bi-file-earmark-pdf" /> Download the PDF only
        </button>
      )}
      {short && (
        <p className="field-error" role="alert">
          Not enough WhatsApp credit. <Link to="/whatsapp-credit">Buy credit</Link>
        </p>
      )}
      {(pdf.isError || preview.isError) && (
        <p className="field-error" role="alert">
          {((pdf.error ?? preview.error) as Error).message}
        </p>
      )}
    </Modal>
  )
}
