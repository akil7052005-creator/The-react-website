import { CQ_LABEL_DEFAULTS, cqFormatOf, type CqLabelKey } from './customerQuotationFormat'
import { CQ_ICON_SVG, type CqRenderData, type CqRenderLine } from './customerQuotations'

// The customer quotation image, as one HTML page (1200px wide, no photos). The browser draws it into the
// JPEG (2x) that is sent and stored; the PDF is that JPEG on an A4 page, so both always match. Every piece of text is escaped.
// Height follows the content: with 4 descriptions and 5 items it is about 1,370px (WhatsApp keeps it sharp).

export const QUOTE_WIDTH = 1200
/** Bumped when the image's design changes, so the next Generate / Resend makes a new version. */
export const QUOTE_DESIGN = 2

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
  tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
}

/** A filled circle with a white tick (the delivered items). */
const filledCheck = (c: string) =>
  `<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="${c}"/><path d="m7.4 12.4 3.1 3.1 6.1-6.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`

/** The camera with an aperture inside: the logo when the studio has none. */
const logoFallback = (c: string) =>
  `<svg width="84" height="84" viewBox="0 0 64 64" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M40 12H24l-4 7h-9a5 5 0 0 0-5 5v24a5 5 0 0 0 5 5h42a5 5 0 0 0 5-5V24a5 5 0 0 0-5-5h-9z"/><circle cx="32" cy="35" r="12"/><path d="m35.5 24.5 5.5 9.5M28.5 24.5h11M23 35l5.5-9.5M28.5 45.5 23 36M39.5 45.5h-11M41 35l-5.5 9.5"/></svg>`

/** The studio name's size: as large as 72px while it fits on one line beside the logo. */
function nameSize(name: string) {
  const per = /[஀-௿]/.test(name) ? 0.8 : 0.6 // average glyph width (em), bold
  return Math.max(40, Math.min(72, Math.floor(960 / (Math.max(name.length, 1) * per))))
}

export function quoteHtml(d: CqRenderData, fontCss = ''): string {
  // A template (Customize format) changes colours, order, what shows and the headings. No template = the original design.
  const fmt = cqFormatOf(d.format)
  const brand = fmt.colours.brand ?? d.brandColour
  // Dark parts use the main colour; the light tints and the icons use the accent (the main colour unless one is chosen).
  const accent = fmt.colours.accent ?? brand
  const t05 = cqTint(accent, 0.95)
  const t08 = cqTint(accent, 0.92)
  const t15 = cqTint(accent, 0.85)
  const t30 = cqTint(accent, 0.7)
  const t55 = cqTint(accent, 0.45)
  const bg = fmt.colours.background ?? cqTint(accent, 0.975)
  const ink = fmt.colours.text ?? '#1d2733'
  const muted = fmt.colours.muted ?? '#5b6675'
  const lbl = (k: CqLabelKey) => esc(fmt.labels[k] || CQ_LABEL_DEFAULTS[k])
  const lblUp = (k: CqLabelKey) => esc((fmt.labels[k] || CQ_LABEL_DEFAULTS[k]).toUpperCase())
  const hide = (p: (typeof fmt.hidden)[number]) => fmt.hidden.includes(p)
  const events = d.events && d.events.length > 1 ? d.events : null
  const center = fmt.headerAlign === 'center'
  // "Golden Hour Studio(s)": no STUDIO line, the name on one line.
  const showStudio = !/\bstudios?\s*$/i.test(d.studioName.trim())
  const size = nameSize(d.studioName)
  const c = d.contact
  const hasItems = d.items.length > 0
  const hasNotes = [...d.descriptions, ...(events ?? []).flatMap((e) => e.descriptions)].some((r) => r.notes?.length)
  const person = c.name || c.role ? `<div class="f-person">${svg(UI.user, 38, '#fff')}<div>${c.name ? `<strong>${esc(c.name)}</strong>` : ''}${c.role ? `<span>${esc(c.role)}</span>` : ''}</div></div>` : ''
  const contacts = [
    c.phone ? `<div class="f-item">${svg(UI.phone, 22, '#fff')}<span>${esc(c.phone)}</span></div>` : '',
    c.email ? `<div class="f-item">${svg(UI.mail, 22, '#fff')}<span>${esc(c.email)}</span></div>` : '',
    c.website ? `<div class="f-item">${svg(UI.globe, 22, '#fff')}<span>${esc(c.website.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</span></div>` : '',
  ].join('')
  const detail = (icon: string, label: string, value: string) =>
    `<div class="row"><div class="ico">${svg(icon, 24)}</div><div class="txt"><div class="lbl">${label}</div><div class="val">${esc(value)}</div></div></div>`

  const css = `
${fontCss}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${QUOTE_WIDTH}px;background:${bg}}
body{font-family:'Noto Sans','Noto Sans Tamil',sans-serif;color:${ink};-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
.page{width:${QUOTE_WIDTH}px;background:${bg};display:flex;flex-direction:column}
.head{position:relative;display:flex;align-items:center;gap:30px;padding:40px 40px 40px;min-height:222px}
.logo{flex:none;width:110px;height:110px;border-radius:22px;display:grid;place-items:center;background:#fff;box-shadow:0 4px 16px ${t15};overflow:hidden}
.logo img{max-width:110px;max-height:110px;object-fit:contain}
.brand{min-width:0;flex:1}
.brand h1{font-size:${size}px;line-height:1.08;font-weight:700;color:${brand};white-space:${size > 40 ? 'nowrap' : 'normal'}}
.sub{display:flex;align-items:center;gap:16px;margin-top:8px;font-size:19px;font-weight:600;letter-spacing:3px;color:${cqTint(brand, 0.3)}}
.sub::before,.sub::after{content:'';flex:none;width:58px;height:2px;border-radius:1px;background:${t55}}
.tag{margin-top:8px;font-family:'Noto Serif','Noto Sans Tamil',serif;font-style:italic;font-size:25px;line-height:1.3;color:${muted}}
.wave{position:absolute;left:0;right:0;bottom:0;height:34px}
.main{padding:2px 40px 0;display:flex;flex-direction:column;gap:20px}
.title h2{font-size:64px;line-height:1;font-weight:700;color:${ink}}
.title .bar{margin-top:12px;width:110px;height:8px;border-radius:4px;background:${brand}}
.title p{margin-top:10px;font-size:23px;line-height:1.3;color:${muted}}
.title p strong{color:${ink};font-weight:600}
.card{background:${t08};border-radius:16px;padding:16px 26px;display:flex;gap:26px;align-items:stretch}
.c1{flex:1.2;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:10px}
.c2{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:10px}
.vdiv{flex:none;width:2px;border-radius:1px;background:${t30}}
.c3{flex:none;width:290px;display:flex;align-items:center;justify-content:center}
.row{display:flex;gap:14px;align-items:center}
.ico{flex:none;width:46px;height:46px;border-radius:12px;background:#fff;display:grid;place-items:center;color:${accent}}
.txt{min-width:0}
.lbl{font-size:14px;line-height:1.3;color:${muted};text-transform:uppercase;letter-spacing:1.5px;font-weight:600}
.val{font-size:23px;line-height:1.25;font-weight:600;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.thanks{transform:rotate(-6deg);text-align:center;color:${accent}}
.thanks div{font-family:'Dancing Script',cursive;font-weight:700;font-size:44px;line-height:1.08}
.thanks svg{display:block;margin:4px auto 0}
.table{background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 18px ${t15}}
.th{display:flex;background:${brand};color:#fff;font-weight:700;font-size:23px;letter-spacing:2.5px}
.th div{padding:13px 28px}
.th .d,.tr .d{flex:1;min-width:0}
.th .q,.tr .q{flex:none;width:200px;text-align:center;border-left:2px solid ${t55}}
.tr{display:flex;align-items:stretch;min-height:64px}
.tr:nth-child(odd){background:${t05}}
.tr .d{display:flex;align-items:center;gap:18px;padding:9px 28px;font-size:26px;font-weight:500;line-height:1.25}
.tr .q{display:grid;place-items:center;font-size:28px;font-weight:700;color:${accent};border-left-color:${t15}}
.tile{flex:none;width:46px;height:46px;border-radius:12px;background:${t15};color:${accent};display:grid;place-items:center}
.bottom{background:#fff;border:2px solid ${t15};border-radius:16px;display:flex;align-items:stretch;gap:28px;padding:18px 26px}
.bottom.solo{justify-content:center}
.items{flex:6;min-width:0}
.bdiv{flex:none;width:2px;border-radius:1px;background:${t15}}
.tab{display:inline-flex;align-items:center;gap:12px;background:${brand};color:#fff;font-size:22px;font-weight:700;padding:10px 46px 10px 18px;border-radius:10px 0 0 10px;clip-path:polygon(0 0,100% 0,calc(100% - 22px) 100%,0 100%)}
.items ul{list-style:none;margin-top:14px;display:flex;flex-direction:column;gap:8px}
.items li{display:flex;gap:12px;align-items:center;font-size:24px;line-height:1.3;min-width:0}
.items li svg{flex:none}
.items li span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.total{flex:4;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:12px;text-align:center}
.solo .total{flex:0 1 560px}
.k{font-size:20px;font-weight:700;letter-spacing:6px;color:${muted}}
.price{background:${brand};color:#fff;border-radius:14px;padding:16px 18px;font-size:48px;font-weight:700;line-height:1.1;white-space:nowrap}
.offer{background:${t08};border-radius:12px;padding:13px 16px;display:flex;gap:12px;align-items:flex-start;text-align:left;color:${accent}}
.offer svg{flex:none;margin-top:2px}
.offer strong{display:block;font-size:22px;line-height:1.3}
.offer span{display:block;margin-top:2px;font-size:19px;line-height:1.3;color:${muted}}
.gst{font-size:17px;color:${muted}}
.foot{position:relative;margin-top:20px;background:${brand};color:#fff;padding:46px 40px 22px;display:flex;align-items:center;flex-wrap:wrap;gap:14px 26px}
.foot .top{position:absolute;left:0;right:0;top:-1px;height:40px}
.f-person{display:flex;align-items:center;gap:12px;min-width:0}
.f-person strong{display:block;font-size:23px;line-height:1.2;letter-spacing:1px;text-transform:uppercase}
.f-person span{display:block;font-size:17px;line-height:1.3;opacity:.85}
.f-div{flex:none;align-self:stretch;width:2px;background:rgba(255,255,255,.35)}
.f-item{display:flex;align-items:center;gap:10px;font-size:20px;white-space:nowrap}
.f-item svg{flex:none}`
  // Only what a template or a multi-event quotation needs is added: the original design's CSS is never touched.
  const extra = [
    center ? '.head.center{flex-direction:column;justify-content:center;text-align:center;gap:18px}.head.center .sub{justify-content:center}' : '',
    hide('header') ? '.main.nohead{padding-top:40px}' : '',
    hide('footer') ? '.main.nofoot{padding-bottom:40px}' : '',
    hasNotes
      ? `.tr .d{padding-top:12px;padding-bottom:12px}.dl{display:flex;flex-direction:column;gap:6px;min-width:0}.notes{list-style:none;display:flex;flex-direction:column;gap:3px}.notes li{display:flex;gap:12px;align-items:baseline;font-size:21px;font-weight:400;line-height:1.3;color:${muted}}.notes li:before{content:'';flex:none;width:8px;height:8px;border-radius:50%;background:${accent};transform:translateY(-3px)}`
      : '',
    events
      ? `.table.multi .tr:nth-child(odd){background:transparent}.table.multi .tr.alt{background:${t05}}.evband{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px;padding:13px 28px;background:${t15};border-top:2px solid ${t30}}.evband strong{font-size:26px;font-weight:700;color:${ink}}.evband span{font-size:20px;font-weight:600;color:${muted}}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')

  const logoBox = `<div class="logo">${d.logoDataUri ? `<img src="${esc(d.logoDataUri)}" alt="">` : logoFallback(brand)}</div>`
  const header = hide('header')
    ? ''
    : `<header class="head${center ? ' center' : ''}">
${logoBox}
<div class="brand"><h1>${esc(d.studioName)}</h1>${showStudio ? '<div class="sub">S T U D I O</div>' : ''}${d.tagline ? `<div class="tag">${esc(d.tagline)}</div>` : ''}</div>
<svg class="wave" viewBox="0 0 1200 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 24 C 200 4, 400 4, 600 20 S 1000 34, 1200 10" fill="none" stroke="${t30}" stroke-width="3"/></svg>
</header>
`

  const thanks = fmt.labels.thanks
    ? `<div class="thanks"><div>${esc(fmt.labels.thanks)}</div>`
    : `<div class="thanks"><div>Thank you for<br>choosing us!</div>`
  const thanksBox = fmt.showThanks
    ? `<div class="c3">${thanks}<svg width="190" height="18" viewBox="0 0 190 18" aria-hidden="true"><path d="M4 13 C 50 3, 120 2, 186 9" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/></svg></div></div>`
    : ''
  const detailRows = events
    ? `<div class="c1">${detail(UI.user, lbl('preparedFor'), d.customerName)}${detail(UI.phone, lbl('phone'), d.phone)}</div>
<div class="vdiv"></div>
<div class="c2">${detail(UI.party, lbl('events'), events.map((e) => e.event).join(' · '))}${detail(UI.calendar, lbl('dates'), d.dateLabel)}</div>`
    : `<div class="c1">${detail(UI.user, lbl('preparedFor'), d.customerName)}${detail(UI.party, lbl('event'), d.event)}${detail(UI.pin, lbl('location'), d.location)}</div>
<div class="vdiv"></div>
<div class="c2">${detail(UI.phone, lbl('phone'), d.phone)}${detail(UI.calendar, lbl('date'), d.dateLabel)}</div>`

  const descRow = (r: CqRenderLine, alt = false) =>
    `<div class="tr${alt ? ' alt' : ''}"><div class="d"><span class="tile">${svg(CQ_ICON_SVG[r.icon], 26)}</span>${
      r.notes?.length ? `<span class="dl"><span>${esc(r.label)}</span><ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></span>` : `<span>${esc(r.label)}</span>`
    }</div>${fmt.showQuantity ? `<div class="q">${r.quantity}</div>` : ''}</div>`
  const tableRows = events
    ? events
        .map((e) => `<div class="evband"><strong>${esc(e.event)}</strong><span>${esc([e.dateLabel, e.location].filter(Boolean).join(' · '))}</span></div>
${e.descriptions.map((r, i) => descRow(r, i % 2 === 1)).join('\n')}`)
        .join('\n')
    : d.descriptions.map((r) => descRow(r)).join('\n')

  const sections = {
    title: `<section class="title"><h2>${lbl('quotation')}</h2><div class="bar"></div><p>for <strong>${esc(d.title)}</strong></p></section>`,
    details: `<section class="card">
${detailRows}
${thanksBox}
</section>`,
    table: `<section class="table${events ? ' multi' : ''}">
<div class="th"><div class="d">${lblUp('description')}</div>${fmt.showQuantity ? `<div class="q">${lblUp('quantity')}</div>` : ''}</div>
${tableRows}
</section>`,
    bottom: `<section class="bottom${hasItems ? '' : ' solo'}">
${hasItems ? `<div class="items"><div class="tab">${svg(UI.gift, 26, '#fff')}${lbl('items')}</div><ul>${d.items.map((i) => `<li>${filledCheck(accent)}<span>${esc(i)}</span></li>`).join('')}</ul></div><div class="bdiv"></div>` : ''}
<div class="total"><div class="k">${lblUp('total')}</div><div class="price">${esc(d.totalLabel)}</div>${d.offer ? `<div class="offer">${svg(UI.tag, 26)}<div><strong>${d.offer.applied ? '' : 'Offer: '}${esc(d.offer.headline)}</strong>${d.offer.applied ? `<strong>${esc(d.offer.applied)}</strong>` : ''}${d.offer.detail ? `<span>${esc(d.offer.detail)}</span>` : ''}</div></div>` : ''}${fmt.showGstNote ? `<div class="gst">${lbl('gstNote')}</div>` : ''}</div>
</section>`,
  }
  const middle = fmt.order.filter((id) => !(id === 'title' || id === 'details' ? hide(id) : false)).map((id) => sections[id])

  const footer = hide('footer')
    ? ''
    : `<footer class="foot">
<svg class="top" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 H1200 V14 C 1000 40, 780 2, 600 18 S 200 38, 0 12 Z" fill="${bg}"/><path d="M0 22 C 200 46, 400 8, 600 28 S 1000 46, 1200 22" fill="none" stroke="${t55}" stroke-width="3"/></svg>
${person}${person && contacts ? '<div class="f-div"></div>' : ''}${contacts}
</footer>
`
  const mainClass = ['main', hide('header') ? 'nohead' : '', hide('footer') ? 'nofoot' : ''].filter(Boolean).join(' ')

  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}${extra ? '\n' + extra : ''}
</style></head><body><div class="page">
${header}<main class="${mainClass}">
${middle.join('\n')}
</main>
${footer}</div></body></html>`
}
