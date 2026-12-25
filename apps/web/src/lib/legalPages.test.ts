import { describe, expect, it } from 'vitest'
import vercelRaw from '../../../../vercel.json?raw'
import viteConfigRaw from '../../vite.config.ts?raw'
import sitemap from '../../public/sitemap.xml?raw'
import { CONTACT } from './contact'

// Privacy Policy, Terms and Data deletion are plain HTML files in public/legal (so Meta's and Google's
// crawlers can read them without running the app). These checks keep the files, the Vercel rewrites,
// the dev-server mapping and the sitemap in step.
const files = import.meta.glob('../../public/legal/*.html', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const page = (name: string) => files[`../../public/legal/${name}.html`] ?? ''

const PAGES = [
  { path: 'privacy', file: 'privacy', title: 'Privacy Policy' },
  { path: 'terms', file: 'terms', title: 'Terms of Service' },
  { path: 'data-deletion', file: 'data-deletion', title: 'Data deletion' },
]

const email = CONTACT.find((c) => c.label === 'Email')!.value

describe('legal pages', () => {
  it('all three files exist and are real documents', () => {
    for (const p of PAGES) {
      const html = page(p.file)
      expect(html, p.file).toContain('<!doctype html>')
      expect(html.match(/<h1>/g)?.length, `${p.file} has one h1`).toBe(1)
      expect(html).toContain(`<title>${p.title} · Wedmanage</title>`)
      expect(html).toContain(`<link rel="canonical" href="https://www.wedmanage.com/${p.path}" />`)
      expect(html).not.toMatch(/<script/i)
    }
  })

  it('give the business contact details from the website footer, and link to each other', () => {
    for (const p of PAGES) {
      const html = page(p.file)
      expect(html, p.file).toContain(email)
      for (const q of PAGES) expect(html, `${p.file} links to /${q.path}`).toContain(`href="/${q.path}"`)
    }
  })

  it('name the business and its address as on the registration certificate, the same as the website footer', () => {
    const address = CONTACT.find((c) => c.label === 'Address')!.value
    expect(address).toBe('80, GN Complex, Satri Road, Coimbatore, Tamil Nadu 641009')
    for (const p of PAGES) {
      const html = page(p.file)
      expect(html, `${p.file} legal name`).toContain('WEDMANAGE')
      expect(html, `${p.file} address`).toContain(address)
    }
  })

  it('every "On this page" link points at a heading that exists', () => {
    for (const p of PAGES) {
      const html = page(p.file)
      const targets = [...html.matchAll(/href="#([a-z-]+)"/g)].map((m) => m[1])
      for (const id of targets) expect(html, `${p.file} #${id}`).toContain(`id="${id}"`)
    }
    expect(page('privacy').match(/href="#/g)?.length).toBeGreaterThanOrEqual(12)
  })

  it('privacy policy covers the things Meta and the law expect', () => {
    const html = page('privacy')
    for (const text of ['What we collect', 'Face recognition', 'Who we share it with', 'How long we keep it', 'Your rights and choices', 'Contact and complaints', 'Razorpay', 'WhatsApp Business Platform', 'Delete my data', 'Digital Personal Data Protection Act, 2023', 'We do not sell personal data']) {
      expect(html, text).toContain(text)
    }
  })

  it('data deletion page says how to ask, how long it takes, and what is kept', () => {
    const html = page('data-deletion')
    for (const text of ['Delete my data', 'mailto:', 'within <strong>30 days</strong>', 'What we may have to keep', 'wa.me/919786755777']) expect(html, text).toContain(text)
  })

  it('Vercel serves each address from its file, before the catch-all', () => {
    const rewrites = (JSON.parse(vercelRaw) as { rewrites: { source: string; destination: string }[] }).rewrites
    for (const p of PAGES) {
      const r = rewrites.find((x) => x.source === `/${p.path}`)
      expect(r?.destination, p.path).toBe(`/legal/${p.file}.html`)
    }
    expect(rewrites.find((x) => x.source === '/privacy-policy')?.destination).toBe('/legal/privacy.html')
    // The catch-all hands every other address to the app, except a missing /assets file (a page file an old tab asks for
    // after a deploy): that stays a plain 404 instead of the home page being served as if it were a script.
    const catchAll = rewrites.findIndex((x) => x.source === '/((?!assets/).*)')
    expect(catchAll).toBe(rewrites.length - 1)
    expect(rewrites[catchAll].destination).toBe('/index.html')
    const pattern = new RegExp(`^${rewrites[catchAll].source}$`)
    expect(pattern.test('/forgot-password')).toBe(true)
    expect(pattern.test('/')).toBe(true)
    expect(pattern.test('/assets/Expenses-abc.js')).toBe(false)
    for (const r of rewrites.filter((x) => x.destination.startsWith('/legal/'))) {
      expect(files[`../../public${r.destination}`], r.destination).toBeTruthy()
    }
  })

  it('the dev and preview servers map the same addresses', () => {
    const map = Object.fromEntries([...viteConfigRaw.matchAll(/'(\/[a-z-]+)': '(\/legal\/[a-z-]+\.html)'/g)].map((m) => [m[1], m[2]]))
    expect(map).toEqual({
      '/privacy': '/legal/privacy.html',
      '/privacy-policy': '/legal/privacy.html',
      '/terms': '/legal/terms.html',
      '/data-deletion': '/legal/data-deletion.html',
    })
  })

  it('the sitemap lists the three pages', () => {
    for (const p of PAGES) expect(sitemap).toContain(`<loc>https://www.wedmanage.com/${p.path}</loc>`)
  })
})
