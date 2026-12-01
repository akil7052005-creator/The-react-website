import { describe, expect, it } from 'vitest'
import type { CqRenderData } from './customerQuotations'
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
  totalLabel: '₹54,000/-',
  offer: { headline: '10% off → ₹54,000', detail: 'if booked before 31 Dec' },
  contact: { name: 'Karthik', role: 'Owner', phone: '+91 98400 22222', email: 'hello@nakshathra.in', website: 'https://nakshathra.in' },
  ...over,
})

describe('quotation image template', () => {
  it('matches the snapshot (items and an offer)', () => {
    expect(quoteHtml(data())).toMatchSnapshot()
  })

  it('shows every part of the design', () => {
    const h = quoteHtml(data())
    for (const s of ['Nakshathra', '— S T U D I O —', 'Capturing your special moments…', 'Quotation', 'Photography and videography', 'Prepared for', 'Divya Raman', 'Chennai', '1 – 2 Feb 2027', 'Thank you for choosing us!', 'DESCRIPTION', 'QUANTITY', 'Items to be delivered', '1 album (40 sheets)', 'TOTAL', '₹54,000/-', 'Offer: 10% off → ₹54,000', 'if booked before 31 Dec', 'Price includes GST', 'Karthik', 'hello@nakshathra.in', 'nakshathra.in']) expect(h).toContain(s)
    expect(h).not.toContain('<img') // no photos anywhere; no logo → the camera icon
  })

  it('no items → the section is gone and Total takes the full width; no offer → no offer box', () => {
    const h = quoteHtml(data({ items: [], offer: null }))
    expect(h).not.toContain('Items to be delivered')
    expect(h).toContain('class="total full"')
    expect(h).not.toContain('class="offer"')
    expect(quoteHtml(data({ items: [], offer: null }))).toMatchSnapshot()
  })

  it('hides the STUDIO line when the name has it, an empty tagline, and empty contact values', () => {
    const h = quoteHtml(data({ studioName: 'Golden Hour Studio', tagline: null, contact: { name: null, role: null, phone: '+91 98400 22222', email: null, website: null } }))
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
