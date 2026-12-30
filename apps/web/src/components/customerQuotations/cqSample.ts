import { CQ_DEFAULT_BRAND, cqFormatOf, type CqDefaultsDto, type CqFormatInput, type CqRenderData } from '@weddyzone/shared'

/**
 * A made-up quotation for the Customize format preview: the studio's own name, tagline, colour and contact, with sample
 * customer words, so a template can be judged before it is used. `two`: the same with a second event.
 */
export function cqSampleData(d: CqDefaultsDto | undefined, format: CqFormatInput, two: boolean): CqRenderData {
  const base: CqRenderData = {
    studioName: d?.studioName || 'Your Studio',
    tagline: d?.branding.tagline ?? 'Capturing your special moments',
    brandColour: d?.branding.brandColour ?? CQ_DEFAULT_BRAND,
    logoDataUri: null,
    title: 'Photography and videography',
    customerName: 'Priya & Arjun',
    phone: '+91 98765 43210',
    event: 'Wedding',
    location: 'Chennai',
    dateLabel: '22 – 23 Feb 2027',
    descriptions: [
      { label: 'Traditional photography', quantity: 2, icon: 'camera', notes: ['Both days', 'Two photographers'] },
      { label: 'Traditional videography', quantity: 2, icon: 'video' },
      { label: 'Candid photography', quantity: 1, icon: 'aperture' },
      { label: 'Drone', quantity: 1, icon: 'drone' },
    ],
    items: ['1 album (40 sheets)', 'Full wedding film', 'All edited photos on a pen drive'],
    totalLabel: '₹2,00,000/-',
    offer: { headline: 'Original amount: ₹2,50,000', applied: '20% off applied', detail: 'Book before 31st December' },
    contact: { name: d?.contact.name ?? 'Your name', role: d?.contact.role ?? 'Owner', phone: d?.contact.phone ?? '+91 98765 43210', email: d?.contact.email ?? 'hello@yourstudio.in', website: d?.contact.website ?? 'www.yourstudio.in' },
    format: cqFormatOf(format),
  }
  if (!two) return base
  // As the API sends it: the top-level event, place and descriptions are the first event's, and `dateLabel` spans them all.
  return {
    ...base,
    event: 'Engagement',
    location: 'Madurai',
    descriptions: base.descriptions.slice(2),
    dateLabel: '21 – 23 Feb 2027',
    events: [
      { event: 'Engagement', dateLabel: '21 Feb 2027', location: 'Madurai', descriptions: base.descriptions.slice(2) },
      { event: 'Wedding', dateLabel: '22 – 23 Feb 2027', location: 'Chennai', descriptions: base.descriptions.slice(0, 2) },
    ],
  }
}
