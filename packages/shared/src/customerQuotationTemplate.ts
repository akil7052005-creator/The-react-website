import { CQ_ICON_SVG, type CqRenderData } from './customerQuotations'

// The customer quotation image, as one HTML page (1080px wide, no photos). The browser draws it into the
// JPEG (2x) that is sent and stored; the PDF is that JPEG on an A4 page, so both always match. Every piece of text is escaped.

export const QUOTE_WIDTH = 1080

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Mixes a #RRGGBB colour with white: t = 0 → the colour, t = 1 → white. */
export function cqTint(hex: string, t: number) {
  const n = parseInt(hex.slice(1), 16)
  const ch = (shift: number) => {
    const v = (n >> shift) & 255
    return Math.round(v + (255 - v) * t)
  }
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`
}

const svg = (inner: string, size: number, stroke = 'currentColor', width = 1.8) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`

const UI = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  party: '<path d="M5.8 11.3 2 22l10.7-3.8"/><path d="M4 3h.01M22 8h.01M15 2h.01M22 20h.01"/><path d="m22 2-2.2.8a2.9 2.9 0 0 0-1.8 3.4 2.9 2.9 0 0 1-1.9 3.3L14 10"/><path d="M11 13c1.9 1.9 2.8 4.1 2 4.9-.8.8-3-.1-4.9-2-1.9-1.9-2.8-4.1-2-4.9.8-.8 3 .1 4.9 2z"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
}

/** The camera with an aperture inside: the logo when the studio has none. */
const logoFallback = (c: string) =>
  `<svg width="128" height="128" viewBox="0 0 64 64" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M40 12H24l-4 7h-9a5 5 0 0 0-5 5v24a5 5 0 0 0 5 5h42a5 5 0 0 0 5-5V24a5 5 0 0 0-5-5h-9z"/><circle cx="32" cy="35" r="12"/><path d="m35.5 24.5 5.5 9.5M28.5 24.5h11M23 35l5.5-9.5M28.5 45.5 23 36M39.5 45.5h-11M41 35l-5.5 9.5"/></svg>`

export function quoteHtml(d: CqRenderData, fontCss = ''): string {
  const brand = d.brandColour
  const t05 = cqTint(brand, 0.95)
  const t08 = cqTint(brand, 0.92)
  const t15 = cqTint(brand, 0.85)
  const t30 = cqTint(brand, 0.7)
  const t55 = cqTint(brand, 0.45)
  const bg = cqTint(brand, 0.97)
  const ink = '#1d2733'
  const muted = '#5b6675'
  const showStudio = !/studio/i.test(d.studioName)
  const c = d.contact
  const contactRight = [
    c.phone ? `<li>${svg(UI.phone, 26, '#fff')}<span>${esc(c.phone)}</span></li>` : '',
    c.email ? `<li>${svg(UI.mail, 26, '#fff')}<span>${esc(c.email)}</span></li>` : '',
    c.website ? `<li>${svg(UI.globe, 26, '#fff')}<span>${esc(c.website.replace(/^https?:\/\//i, ''))}</span></li>` : '',
  ].join('')
  const contactLeft = c.name || c.role ? `<div class="f-person">${svg(UI.user, 44, '#fff')}<div>${c.name ? `<strong>${esc(c.name)}</strong>` : ''}${c.role ? `<span>${esc(c.role)}</span>` : ''}</div></div>` : ''
  const hasItems = d.items.length > 0

  return `<!doctype html><html><head><meta charset="utf-8"><style>
${fontCss}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${QUOTE_WIDTH}px;background:${bg}}
body{font-family:'Noto Sans','Noto Sans Tamil','Noto Sans Devanagari',sans-serif;color:${ink};-webkit-font-smoothing:antialiased;overflow-wrap:anywhere;word-break:break-word}
.page{width:${QUOTE_WIDTH}px;background:${bg};display:flex;flex-direction:column}
.head{position:relative;display:flex;align-items:center;gap:36px;padding:64px 72px 84px}
.logo{flex:none;width:150px;height:150px;border-radius:28px;display:grid;place-items:center;background:#fff;box-shadow:0 6px 22px ${cqTint(brand, 0.85)};overflow:hidden}
.logo img{max-width:150px;max-height:150px;object-fit:contain}
.brand{min-width:0}
.brand h1{font-size:60px;line-height:1.08;font-weight:700;color:${brand};letter-spacing:.5px}
.brand .sub{margin-top:8px;font-size:22px;letter-spacing:10px;color:${cqTint(brand, 0.3)};font-weight:600}
.brand .tag{margin-top:12px;font-family:'Noto Serif','Noto Sans Tamil',serif;font-style:italic;font-size:28px;color:${muted}}
.wave{position:absolute;left:0;right:0;bottom:0;height:60px}
.main{padding:8px 64px 56px;display:flex;flex-direction:column;gap:36px}
.title h2{font-size:66px;line-height:1;font-weight:700;color:${ink}}
.title .bar{margin-top:16px;width:120px;height:10px;border-radius:6px;background:${brand}}
.title p{margin-top:20px;font-size:28px;color:${muted}}
.title p strong{color:${ink}}
.card{position:relative;background:${t08};border-radius:32px;padding:40px 44px;display:flex;gap:40px}
.col{flex:1;min-width:0;display:flex;flex-direction:column;gap:26px}
.divider{flex:none;width:3px;border-radius:2px;background:${t30}}
.row{display:flex;gap:18px;align-items:flex-start}
.ico{flex:none;width:58px;height:58px;border-radius:16px;background:#fff;display:grid;place-items:center;color:${brand}}
.lbl{font-size:21px;color:${muted};text-transform:uppercase;letter-spacing:1.5px;font-weight:600}
.val{font-size:30px;font-weight:600;line-height:1.25;margin-top:2px}
.thanks{margin-top:auto;align-self:flex-end;font-family:'Dancing Script',cursive;font-weight:700;font-size:34px;white-space:nowrap;color:${brand};transform:rotate(-5deg);padding:10px 4px 0}
.table{background:#fff;border-radius:28px;overflow:hidden;box-shadow:0 8px 28px ${t15}}
.th{display:flex;background:${brand};color:#fff;font-weight:700;font-size:24px;letter-spacing:3px}
.th div{padding:24px 32px}
.th .d,.tr .d{flex:1;min-width:0}
.th .q,.tr .q{flex:none;width:220px;text-align:center;border-left:2px solid ${t55}}
.tr{display:flex;align-items:stretch}
.tr:nth-child(odd){background:${t05}}
.tr .d{display:flex;align-items:center;gap:22px;padding:22px 32px;font-size:30px;font-weight:500;line-height:1.3}
.tr .q{display:grid;place-items:center;font-size:32px;font-weight:700;color:${brand};border-left-color:${t15}}
.tile{flex:none;width:68px;height:68px;border-radius:18px;background:${t15};color:${brand};display:grid;place-items:center}
.bottom{background:#fff;border-radius:28px;box-shadow:0 8px 28px ${t15};display:flex;gap:36px;padding:36px}
.items{flex:1.15;min-width:0}
.tab{display:inline-flex;align-items:center;gap:14px;background:${brand};color:#fff;font-size:26px;font-weight:700;padding:14px 26px;border-radius:16px}
.items ul{list-style:none;margin-top:24px;display:flex;flex-direction:column;gap:18px}
.items li{display:flex;gap:16px;align-items:flex-start;font-size:28px;line-height:1.3}
.items li svg{flex:none;color:${brand};margin-top:1px}
.total{flex:1;min-width:0;display:flex;flex-direction:column;gap:18px;justify-content:center}
.total.full{flex:1 1 100%}
.total .k{font-size:24px;font-weight:700;letter-spacing:6px;color:${muted}}
.price{background:${brand};color:#fff;border-radius:22px;padding:28px 30px;font-size:62px;font-weight:700;line-height:1.05;text-align:center}
.offer{background:${t08};border:2px dashed ${t30};border-radius:20px;padding:20px 24px;display:flex;gap:16px;align-items:flex-start;color:${brand}}
.offer strong{display:block;font-size:30px;line-height:1.25}
.offer span{display:block;margin-top:4px;font-size:24px;color:${muted}}
.gst{font-size:22px;color:${muted};text-align:center}
.foot{position:relative;margin-top:24px;background:${brand};color:#fff;padding:86px 72px 60px;display:flex;align-items:center;gap:40px}
.foot .top{position:absolute;left:0;right:0;top:-1px;height:70px}
.f-person{display:flex;align-items:center;gap:20px;flex:1;min-width:0}
.f-person strong{display:block;font-size:34px;line-height:1.2}
.f-person span{display:block;font-size:24px;opacity:.85}
.f-div{flex:none;align-self:stretch;width:2px;background:rgba(255,255,255,.35)}
.foot ul{list-style:none;flex:1.2;min-width:0;display:flex;flex-direction:column;gap:14px}
.foot li{display:flex;align-items:center;gap:16px;font-size:26px}
.foot li svg{flex:none}
</style></head><body><div class="page">
<header class="head">
<div class="logo">${d.logoDataUri ? `<img src="${esc(d.logoDataUri)}" alt="">` : logoFallback(brand)}</div>
<div class="brand"><h1>${esc(d.studioName)}</h1>${showStudio ? '<div class="sub">— S T U D I O —</div>' : ''}${d.tagline ? `<div class="tag">${esc(d.tagline)}</div>` : ''}</div>
<svg class="wave" viewBox="0 0 1080 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40 C 180 8, 360 8, 540 34 S 900 62, 1080 22" fill="none" stroke="${t30}" stroke-width="4"/></svg>
</header>
<main class="main">
<section class="title"><h2>Quotation</h2><div class="bar"></div><p>for <strong>${esc(d.title)}</strong></p></section>
<section class="card">
<div class="col">
<div class="row"><div class="ico">${svg(UI.user, 30)}</div><div><div class="lbl">Prepared for</div><div class="val">${esc(d.customerName)}</div></div></div>
<div class="row"><div class="ico">${svg(UI.party, 30)}</div><div><div class="lbl">Event</div><div class="val">${esc(d.event)}</div></div></div>
<div class="row"><div class="ico">${svg(UI.pin, 30)}</div><div><div class="lbl">Location</div><div class="val">${esc(d.location)}</div></div></div>
</div>
<div class="divider"></div>
<div class="col">
<div class="row"><div class="ico">${svg(UI.phone, 30)}</div><div><div class="lbl">Phone</div><div class="val">${esc(d.phone)}</div></div></div>
<div class="row"><div class="ico">${svg(UI.calendar, 30)}</div><div><div class="lbl">Date</div><div class="val">${esc(d.dateLabel)}</div></div></div>
<div class="thanks">Thank you for choosing us!</div>
</div>
</section>
<section class="table">
<div class="th"><div class="d">DESCRIPTION</div><div class="q">QUANTITY</div></div>
${d.descriptions.map((r) => `<div class="tr"><div class="d"><span class="tile">${svg(CQ_ICON_SVG[r.icon], 36)}</span><span>${esc(r.label)}</span></div><div class="q">${r.quantity}</div></div>`).join('\n')}
</section>
<section class="bottom">
${hasItems ? `<div class="items"><div class="tab">${svg(UI.gift, 30, '#fff')}Items to be delivered</div><ul>${d.items.map((i) => `<li>${svg(UI.check, 32)}<span>${esc(i)}</span></li>`).join('')}</ul></div>` : ''}
<div class="total${hasItems ? '' : ' full'}"><div class="k">TOTAL</div><div class="price">${esc(d.totalLabel)}</div>${d.offer ? `<div class="offer">${svg(UI.tag, 32)}<div><strong>Offer: ${esc(d.offer.headline)}</strong>${d.offer.detail ? `<span>${esc(d.offer.detail)}</span>` : ''}</div></div>` : ''}<div class="gst">Price includes GST</div></div>
</section>
</main>
<footer class="foot">
<svg class="top" viewBox="0 0 1080 70" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 H1080 V26 C 900 64, 700 2, 540 30 S 180 60, 0 20 Z" fill="${bg}"/><path d="M0 36 C 180 74, 360 10, 540 44 S 900 76, 1080 38" fill="none" stroke="${t55}" stroke-width="4"/></svg>
${contactLeft}${contactLeft && contactRight ? '<div class="f-div"></div>' : ''}${contactRight ? `<ul>${contactRight}</ul>` : ''}
</footer>
</div></body></html>`
}
