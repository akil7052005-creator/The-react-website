// The invoice as a PNG, to send on WhatsApp. Same content as the printed invoice (invoiceSheet), laid out as
// HTML and drawn by the same HTML-to-image pipeline as Customer quotation images.

import type { InvoiceDetailDto } from '@weddyzone/shared'
import { fileUrl } from '../../lib/env'
import { QUOTE_FACES } from '../customerQuotations/quoteFonts'
import { fontFaceCss, htmlToImage } from '../customerQuotations/renderQuote'
import { invoiceSheet } from './invoicePdf'

const WIDTH = 800

export const invoiceImageName = (number: string) => `${number.replace(/[^\w-]+/g, '-').replace(/-+/g, '-') || 'invoice'}.png`

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function invoiceImageHtml(d: ReturnType<typeof invoiceSheet>, fontCss: string, logo: string | null) {
  const lines = (items: string[]) => items.map((t) => `<p>${esc(t)}</p>`).join('')
  const block = (title: string, items: string[]) => (items.length ? `<h3>${title}</h3>${lines(items)}` : '')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${fontCss}
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff}
.page{position:relative;width:${WIDTH}px;padding:40px 44px;background:#fff;color:#1f1a1c;font:14px/1.5 'Noto Sans','Noto Sans Tamil',sans-serif;overflow:hidden;overflow-wrap:anywhere}
.mark{position:absolute;top:40%;left:0;right:0;text-align:center;transform:rotate(-24deg);font-size:96px;font-weight:700;letter-spacing:8px;color:rgba(179,38,30,.08)}
.mark.paid{color:rgba(47,125,91,.1)}
.head,.two,.foot{display:flex;justify-content:space-between;gap:24px}
.head{padding-bottom:18px;border-bottom:2px solid #6b0f2b}
.studio{display:flex;gap:14px;flex:1}
.studio img{width:64px;height:64px;object-fit:contain}
h1{font-size:24px;line-height:1.3;font-weight:600}
.muted{color:#6f6367}
.title{text-align:right}
h2{font-size:20px;letter-spacing:3px;color:#6b0f2b;margin-bottom:6px}
.meta{display:grid;grid-template-columns:auto auto;gap:2px 14px;justify-content:end}
.meta b{font-weight:600}
.two{padding:18px 0}
.two>div{flex:1}
h3{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#6f6367;margin:12px 0 4px}
h3:first-child{margin-top:0}
.strong{font-weight:700;font-size:15px}
.bottom{border-top:1px solid #ece3d5;padding-top:16px}
.words{flex:1.3}
.totals{flex:1}
.row{display:flex;justify-content:space-between;gap:16px;padding:4px 0}
.row.grand{font-weight:700;font-size:16px}
.row.grand+.row.grand,.row+.row.grand{border-top:1px solid #ddd0bc;margin-top:4px;padding-top:8px}
.foot{align-items:flex-end;margin-top:40px;color:#6f6367;font-size:12px}
.sign{text-align:center;color:#1f1a1c}
.sign i{display:block;width:180px;margin-top:36px;padding-top:4px;border-top:1px solid #1f1a1c;font-style:normal;color:#6f6367}
</style></head><body><div class="page">
${d.watermark ? `<div class="mark${d.watermark === 'PAID' ? ' paid' : ''}">${d.watermark}</div>` : ''}
<div class="head"><div class="studio">${logo ? `<img src="${logo}" alt=""/>` : ''}<div><h1>${esc(d.studioName)}</h1><div class="muted">${lines(d.studioLines)}</div></div></div>
<div class="title"><h2>TAX INVOICE</h2><div class="meta">${d.meta.map(([k, v]) => `<span class="muted">${esc(k)}</span><b>${esc(v)}</b>`).join('')}</div></div></div>
<div class="two"><div><h3>Bill to</h3><p class="strong">${esc(d.billTo[0] ?? '')}</p>${lines(d.billTo.slice(1))}</div><div><h3>Supply details</h3>${lines(d.supply)}</div></div>
<div class="two bottom"><div class="words">${block('Amount in words', [d.words])}${block('Payment schedule', d.schedule)}${block('Payments received', d.payments)}${block('Notes', d.notes ? d.notes.split(/\r?\n/) : [])}</div>
<div class="totals">${d.totals.map(([k, v, grand]) => `<div class="row${grand ? ' grand' : ''}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}</div></div>
<div class="foot"><span>${esc(d.footer.note)}</span><div class="sign">${esc(d.footer.for)}<i>${esc(d.footer.sign)}</i></div></div>
</div></body></html>`
}

/** The logo inside the page itself (nothing is fetched while drawing). */
async function logoData(url: string | null | undefined): Promise<string | null> {
  if (!url) return null
  try {
    const res = await fetch(fileUrl(url)!, { credentials: 'include' })
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

export async function renderInvoicePng(inv: InvoiceDetailDto): Promise<Blob> {
  const d = invoiceSheet(inv)
  const tamil = /[஀-௿]/.test(JSON.stringify(d))
  const faces = QUOTE_FACES.filter((f) => f.family.startsWith('Noto Sans') && f.style === 'normal' && (!f.tamil || tamil))
  const [css, logo] = await Promise.all([fontFaceCss(faces), logoData(inv.studio.logoUrl)])
  return htmlToImage(invoiceImageHtml(d, css, logo), WIDTH, 'image/png')
}
