import { describe, expect, it } from 'vitest'
import { ownWhatsappLink } from './guestWhatsapp'

describe('ownWhatsappLink', () => {
  it('opens WhatsApp on the guest’s own number with the photos link typed in', () => {
    const link = ownWhatsappLink('98450 22334', 'Priya & Arun', '/p/abc123', 'https://www.wedmanage.com')
    expect(link).toBe(`https://wa.me/919845022334?text=${encodeURIComponent('Your photos from Priya & Arun: https://www.wedmanage.com/p/abc123')}`)
  })

  it('uses the last ten digits when the number was typed with +91 or a zero', () => {
    expect(ownWhatsappLink('+91 98450-22334', 'E', '/p/x', 'https://a.test')).toContain('wa.me/919845022334')
    expect(ownWhatsappLink('09845022334', 'E', '/p/x', 'https://a.test')).toContain('wa.me/919845022334')
  })

  it('says "the event" when the event has no name', () => {
    expect(decodeURIComponent(ownWhatsappLink('9845022334', '  ', '/p/x', 'https://a.test')!)).toContain('Your photos from the event: https://a.test/p/x')
  })

  it('gives nothing for a short number (an older phone that kept only the token) or no page path', () => {
    expect(ownWhatsappLink('', 'E', '/p/x', 'https://a.test')).toBeNull()
    expect(ownWhatsappLink('98450', 'E', '/p/x', 'https://a.test')).toBeNull()
    expect(ownWhatsappLink('9845022334', 'E', 'p/x', 'https://a.test')).toBeNull()
  })
})
