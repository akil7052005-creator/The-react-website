import { describe, expect, it } from 'vitest'
import type { CqRenderData } from './customerQuotations'
import { cqFormatSchema } from './customerQuotationFormat'
import { cqTint, quoteHtml } from './customerQuotationTemplate'

// The quotation image's HTML: what shows and what hides, escaping, and a snapshot of the whole page.

const data = (over: Partial<CqRenderData> = {}): CqRenderData => ({
  studioName: 'Nakshathra',
  tagline: 'Capturing your special moments…',
  brandColour: '#0C447C',
  logoDataUri: null,
  title: 'Photography and videography',
  customerName: 'Divya Raman',
  phone: '+91 98402 55555',
  event: 'Wedding',
  location: 'Chennai',
  dateLabel: '1 – 2 Feb 2027',
  descriptions: [
    { label: 'Traditional photography', quantity: 1, icon: 'camera' },
    { label: 'Candid photography', quantity: 2, icon: 'aperture' },
  ],
  items: ['1 album (40 sheets)', 'Full HD video'],
  totalLabel: '₹1,00,000/-',
  offer: { headline: '15% off → ₹85,000', detail: 'Book before 31st December' },
  contact: { name: 'Karthik', role: 'Owner', phone: '+91 98400 22222', email: 'hello@nakshathra.in', website: 'https://nakshathra.in' },
  ...over,
})

describe('quotation image template', () => {
  it('matches the snapshot (items and an offer)', () => {
    expect(quoteHtml(data())).toMatchSnapshot()
  })

  it('shows every part of the design', () => {
    const h = quoteHtml(data())
    for (const s of ['Nakshathra', '<div class="sub">S T U D I O</div>', 'Capturing your special moments…', 'Quotation', 'Photography and videography', 'Prepared for', 'Divya Raman', 'Chennai', '1 – 2 Feb 2027', 'Thank you for<br>choosing us!', 'DESCRIPTION', 'QUANTITY', 'Items to be delivered', '1 album (40 sheets)', 'TOTAL', '₹1,00,000/-', 'Offer: 15% off → ₹85,000', 'Book before 31st December', 'Price includes GST', 'Karthik', 'hello@nakshathra.in', 'nakshathra.in']) expect(h).toContain(s)
    expect(h).not.toContain('https://nakshathra.in') // the website without https://
    expect(h).not.toContain('if booked before') // the offer text once, nothing added
    expect(h).toContain('width:1200px')
    expect(h).not.toContain('<img') // no photos anywhere; no logo → the camera icon
  })

  it('with a discount: the big TOTAL is the amount paid; the small box says the original amount and "10% off applied"', () => {
    const h = quoteHtml(data({ totalLabel: '₹1,80,000/-', offer: { headline: 'Original amount: ₹2,00,000', applied: '10% off applied', detail: 'Early booking' } }))
    expect(h).toContain('<div class="k">TOTAL</div><div class="price">₹1,80,000/-</div>')
    expect(h).toContain('<strong>Original amount: ₹2,00,000</strong><strong>10% off applied</strong>')
    expect(h).toContain('<span>Early booking</span>')
    expect(h).not.toContain('Offer: ')
    expect(h).not.toContain('→')
    expect(h.indexOf('class="price"')).toBeLessThan(h.indexOf('class="offer"'))
  })

  it('no discount: just the TOTAL (no second line); an offer text alone is shown as before', () => {
    expect(quoteHtml(data({ totalLabel: '₹60,000/-', offer: null }))).not.toContain('Original amount')
    const text = quoteHtml(data({ totalLabel: '₹60,000/-', offer: { headline: 'Free pre-wedding shoot', detail: null } }))
    expect(text).toContain('<strong>Offer: Free pre-wedding shoot</strong>')
    expect(text).not.toContain('Original amount')
  })

  it('no items → the section is gone and Total takes the full width; no offer → no offer box', () => {
    const h = quoteHtml(data({ items: [], offer: null }))
    expect(h).not.toContain('Items to be delivered')
    expect(h).toContain('class="bottom solo"')
    expect(h).not.toContain('class="offer"')
    expect(quoteHtml(data({ items: [], offer: null }))).toMatchSnapshot()
  })

  it('hides the STUDIO line when the name ends with Studio (one line), an empty tagline, and empty contact values', () => {
    expect(quoteHtml(data({ studioName: 'Studio Lumière' }))).toContain('S T U D I O')
    const h = quoteHtml(data({ studioName: 'Golden Hour Studio', tagline: null, contact: { name: null, role: null, phone: '+91 98400 22222', email: null, website: null } }))
    expect(h).toContain('white-space:nowrap')
    expect(h).not.toContain('S T U D I O')
    expect(h).not.toContain('class="tag"')
    expect(h).not.toContain('class="f-person"')
    expect(h).toContain('+91 98400 22222')
    expect(h).not.toMatch(/bi-envelope|hello@/)
  })

  it('escapes all text (and shows the logo when there is one)', () => {
    const h = quoteHtml(data({ customerName: '<script>alert(1)</script>', title: 'A & B "C"', logoDataUri: 'data:image/png;base64,AAAA' }))
    expect(h).not.toContain('<script>alert(1)')
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(h).toContain('A &amp; B &quot;C&quot;')
    expect(h).toContain('<img src="data:image/png;base64,AAAA"')
  })

  it('tints the brand colour towards white', () => {
    expect(cqTint('#0C447C', 0)).toBe('#0c447c')
    expect(cqTint('#0C447C', 1)).toBe('#ffffff')
    expect(cqTint('#000000', 0.5)).toBe('#808080')
  })
})

describe('quotation image: templates (Customize format)', () => {
  const fmt = (config: object): Partial<CqRenderData> => ({ format: cqFormatSchema.parse(config) })

  it('an explicit built-in format draws exactly the original design', () => {
    expect(quoteHtml(data(fmt({})))).toBe(quoteHtml(data()))
    expect(quoteHtml(data(fmt({})))).toBe(quoteHtml(data({ format: undefined })))
  })

  it('colours: the main colour for the dark parts, the accent for the light tints and icons, plus background, text and muted', () => {
    const h = quoteHtml(data(fmt({ colours: { brand: '#1F1B16', accent: '#B8892B', background: '#FBF6EA', text: '#111111', muted: '#444444' } })))
    expect(h).toContain('.th{display:flex;background:#1F1B16')
    expect(h).toContain('.price{background:#1F1B16')
    expect(h).toContain('.foot{position:relative;margin-top:20px;background:#1F1B16')
    expect(h).toContain('.ico{flex:none;width:46px;height:46px;border-radius:12px;background:#fff;display:grid;place-items:center;color:#B8892B}')
    expect(h).toContain('.tile{flex:none;width:46px;height:46px;border-radius:12px;background:' + cqTint('#B8892B', 0.85) + ';color:#B8892B')
    expect(h).toContain('html,body{width:1200px;background:#FBF6EA}')
    expect(h).toContain('color:#111111')
    expect(h).toContain('color:#444444')
    expect(h).not.toContain('#0C447C')
  })

  it('only a main colour: everything light follows it, as before', () => {
    const h = quoteHtml(data(fmt({ colours: { brand: '#7B1E3A' } })))
    expect(h).toContain('.th{display:flex;background:#7B1E3A')
    expect(h).toContain('background:' + cqTint('#7B1E3A', 0.975))
    expect(h).not.toContain('#0C447C')
  })

  it('arrangement: the four sections follow the chosen order', () => {
    const h = quoteHtml(data(fmt({ order: ['bottom', 'table', 'details', 'title'] })))
    const at = (s: string) => h.indexOf(s)
    expect(at('<section class="bottom')).toBeLessThan(at('<section class="table'))
    expect(at('<section class="table')).toBeLessThan(at('<section class="card'))
    expect(at('<section class="card')).toBeLessThan(at('<section class="title'))
    expect(at('<header')).toBeLessThan(at('<main'))
    expect(at('</main>')).toBeLessThan(at('<footer'))
  })

  it('hide: title, details, header and footer go; the descriptions and the Total stay', () => {
    const h = quoteHtml(data(fmt({ hidden: ['header', 'title', 'details', 'footer'] })))
    for (const gone of ['<header', '<section class="title"', '<section class="card"', '<footer', 'Divya Raman']) expect(h).not.toContain(gone)
    for (const kept of ['<section class="table', '<section class="bottom', '₹1,00,000/-', 'Traditional photography']) expect(h).toContain(kept)
    expect(h).toContain('<main class="main nohead nofoot">')
    expect(h).toContain('.main.nohead{padding-top:40px}')
  })

  it('options: no thank-you note, no quantity column, no GST line, centred header', () => {
    const h = quoteHtml(data(fmt({ showThanks: false, showQuantity: false, showGstNote: false, headerAlign: 'center' })))
    expect(h).not.toContain('<div class="c3">')
    expect(h).not.toContain('<div class="q">')
    expect(h).not.toContain('QUANTITY')
    expect(h).not.toContain('Price includes GST')
    expect(h).toContain('<header class="head center">')
    expect(h).toContain('.head.center{')
  })

  it('titles: every heading can be reworded; table headings and Total are capitals; the original wording is the fallback', () => {
    const h = quoteHtml(data(fmt({ labels: { quotation: 'Proposal', preparedFor: 'For', description: 'Services', quantity: 'Nos', items: 'What you get', total: 'Package price', gstNote: 'GST extra', thanks: 'See you soon!', location: 'Venue', phone: 'Mobile', date: 'When', event: 'Function' } })))
    for (const s of ['<h2>Proposal</h2>', '>For<', '>SERVICES<', '>NOS<', '>What you get<', '<div class="k">PACKAGE PRICE</div>', '<div class="gst">GST extra</div>', '<div>See you soon!</div>', '>Venue<', '>Mobile<', '>When<', '>Function<']) expect(h, s).toContain(s)
    for (const s of ['<h2>Quotation</h2>', 'Prepared for', 'DESCRIPTION', 'Items to be delivered', 'TOTAL', 'Price includes GST', 'Thank you for<br>']) expect(h, s).not.toContain(s)
  })

  it('titles are escaped: nothing typed can add markup', () => {
    const h = quoteHtml(data(fmt({ labels: { quotation: '<img src=x onerror=alert(1)>', items: '"><script>1</script>', thanks: '</div><b>x</b>' } })))
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<script>')
    expect(h).not.toContain('<b>x</b>')
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  const two = (over: Partial<CqRenderData> = {}) =>
    data({
      dateLabel: '30 Jan – 2 Feb 2027',
      events: [
        { event: 'Engagement', dateLabel: '30 Jan 2027', location: 'Madurai', descriptions: [{ label: 'Candid photography', quantity: 1, icon: 'aperture' }, { label: 'Drone', quantity: 1, icon: 'drone' }] },
        { event: 'Wedding', dateLabel: '1 – 2 Feb 2027', location: 'Chennai', descriptions: [{ label: 'Traditional photography', quantity: 2, icon: 'camera' }] },
      ],
      ...over,
    })

  it('more than one event: each event is a band with its date and place, followed by its own descriptions', () => {
    const h = quoteHtml(two())
    expect(h).toContain('<div class="evband"><strong>Engagement</strong><span>30 Jan 2027 · Madurai</span></div>')
    expect(h).toContain('<div class="evband"><strong>Wedding</strong><span>1 – 2 Feb 2027 · Chennai</span></div>')
    const at = (s: string) => h.indexOf(s)
    expect(at('Engagement</strong>')).toBeLessThan(at('Candid photography'))
    expect(at('Drone')).toBeLessThan(at('Wedding</strong>'))
    expect(at('Wedding</strong>')).toBeLessThan(at('Traditional photography'))
    expect(h.match(/class="th"/g)).toHaveLength(1)
    expect(h).toContain('<section class="table multi">')
  })

  it('more than one event: the details card lists the events and the whole span; location moves to the bands', () => {
    const h = quoteHtml(two())
    expect(h).toContain('Events')
    expect(h).toContain('Engagement · Wedding')
    expect(h).toContain('Dates')
    expect(h).toContain('30 Jan – 2 Feb 2027')
    expect(h).toContain('Divya Raman')
    expect(h).not.toContain('<div class="lbl">Location</div>')
  })

  it('more than one event: the event headings can be reworded too, and the band text is escaped', () => {
    const h = quoteHtml(two({ events: [{ event: '<b>A</b>', dateLabel: '1 Feb 2027', location: 'X', descriptions: [{ label: 'Drone', quantity: 1, icon: 'drone' }] }, { event: 'B', dateLabel: '2 Feb 2027', location: 'Y', descriptions: [{ label: 'Drone', quantity: 1, icon: 'drone' }] }], format: cqFormatSchema.parse({ labels: { events: 'Functions', dates: 'Days' } }) }))
    expect(h).toContain('Functions')
    expect(h).toContain('Days')
    expect(h).not.toContain('<b>A</b>')
    expect(h).toContain('&lt;b&gt;A&lt;/b&gt;')
  })

  it('one event in the list is an ordinary quotation (no bands)', () => {
    const one = quoteHtml(data({ events: [{ event: 'Wedding', dateLabel: '1 – 2 Feb 2027', location: 'Chennai', descriptions: [{ label: 'Drone', quantity: 1, icon: 'drone' }] }] }))
    expect(one).toBe(quoteHtml(data({ events: [{ event: 'Wedding', dateLabel: '1 – 2 Feb 2027', location: 'Chennai', descriptions: [] }] })))
    expect(one).not.toContain('class="evband"')
    expect(one).toBe(quoteHtml(data()))
  })
})

describe('notes under a description', () => {
  const withNotes = (notes?: string[]) => data({ descriptions: [{ label: 'Traditional photography', quantity: 1, icon: 'camera', ...(notes ? { notes } : {}) }, { label: 'Candid photography', quantity: 2, icon: 'aperture' }] })

  it('no notes: the page is exactly the original (no notes markup or styles)', () => {
    const h = quoteHtml(data())
    expect(quoteHtml(withNotes([]))).toBe(h)
    expect(h).not.toContain('class="notes"')
    expect(h).not.toContain('.notes{')
  })

  it('the points show as a bulleted list under their description only', () => {
    const h = quoteHtml(withNotes(['Both days', '2 photographers']))
    expect(h).toContain('<span class="dl"><span>Traditional photography</span><ul class="notes"><li>Both days</li><li>2 photographers</li></ul></span>')
    expect(h.match(/class="notes"/g)).toHaveLength(1)
    expect(h).toContain('.notes li:before')
  })

  it('points are escaped like every other text', () => {
    const h = quoteHtml(withNotes(['<b>Bold</b> & more']))
    expect(h).toContain('&lt;b&gt;Bold&lt;/b&gt; &amp; more')
    expect(h).not.toContain('<b>Bold</b>')
  })

  it('points show in a multi-event quotation too', () => {
    const h = quoteHtml(
      data({
        events: [
          { event: 'Engagement', dateLabel: '1 Feb 2027', location: 'Madurai', descriptions: [{ label: 'Drone', quantity: 1, icon: 'drone', notes: ['Evening only'] }] },
          { event: 'Wedding', dateLabel: '2 Feb 2027', location: 'Chennai', descriptions: [{ label: 'Candid photography', quantity: 2, icon: 'aperture' }] },
        ],
      }),
    )
    expect(h).toContain('<li>Evening only</li>')
  })
})
