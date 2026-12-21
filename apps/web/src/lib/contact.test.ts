import { describe, expect, it } from 'vitest'
import { SOCIAL } from './contact'

describe('footer Follow us links', () => {
  it('has the three icons, each once', () => {
    expect(SOCIAL.map((s) => s.icon)).toEqual(['instagram', 'facebook', 'youtube'])
  })
  it('a link that is set goes to that service over https', () => {
    for (const s of SOCIAL) if (s.href) expect(s.href, s.name).toMatch(new RegExp(`^https://(www\\.)?${s.icon}\\.com/.+`))
  })
  it('each icon goes to the link given for it', () => {
    expect(SOCIAL.find((s) => s.icon === 'instagram')?.href).toBe('https://www.instagram.com/wedmanage/')
    expect(SOCIAL.find((s) => s.icon === 'facebook')?.href).toBe('https://www.facebook.com/1520814917780022')
    expect(SOCIAL.find((s) => s.icon === 'youtube')?.href).toBe('https://www.youtube.com/watch?v=TD5uY9BHh8U')
  })
})
