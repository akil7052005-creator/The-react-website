import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { login, uniqueTag } from './helpers'

// Invoice "Send on WhatsApp" attaches the invoice PDF (phone: share sheet; computer: download + chat), and
// the Billing page no longer has the Key Capabilities row. WA_SHOTS=<folder> keeps screenshots and the PDF.

test.beforeEach(() => test.skip(test.info().project.name !== (test.info().title.includes('[phone]') ? 'mobile' : 'desktop'), 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const tag = uniqueTag()
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

/** One customer per phone number: each test uses its own. */
async function invoiceFor(page: Page, customerName: string, phone: string, received = 10000) {
  const booking = await (await page.request.post('/api/v1/bookings', { data: { customerName, phone, eventName: 'Wedding', eventDate: iso(30), location: 'Mahal Hall, Madurai', orderPrice: 100000, advance: 10000 } })).json()
  const res = await page.request.post('/api/v1/booking-invoices', {
    data: { bookingId: booking.id, issueDate: iso(0), dueDate: iso(15), placeOfSupply: '33', description: 'Photography services – Wedding, two days, with candid and drone coverage', amount: 100000, gstRate: 18, priceIncludesGst: true, received },
  })
  expect(res.status()).toBe(201)
  return (await res.json()) as { id: string; number: string }
}

/** The pictures inside the PDF (one per page). */
function jpegs(pdf: Buffer) {
  const out: Buffer[] = []
  let from = 0
  for (;;) {
    const start = pdf.indexOf('stream\n\xff\xd8', from, 'latin1')
    if (start < 0) return out
    const end = pdf.indexOf('\nendstream', start, 'latin1')
    out.push(pdf.subarray(start + 7, end))
    from = end
  }
}

test('computer: the PDF downloads and the customer’s chat opens with a short note; the printed invoice is the short layout', async ({ page, context }) => {
  await login(page)
  const inv = await invoiceFor(page, `Meera ${tag}`, '98403 56565')
  await page.goto('/billing')
  await expect(page.getByText('Key Capabilities')).toHaveCount(0)
  await expect(page.getByText('Outstanding').first()).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/billing.png` })

  await page.getByRole('button', { name: `Send ${inv.number} on WhatsApp` }).click()
  const dialog = page.getByRole('dialog', { name: `Send ${inv.number} on WhatsApp?` })
  const send = dialog.getByRole('button', { name: 'Send on WhatsApp' })
  await expect(send).toBeEnabled({ timeout: 30_000 })
  if (shots) await page.screenshot({ path: `${shots}/invoice-send.png` })
  const download = page.waitForEvent('download')
  const [wa] = await Promise.all([context.waitForEvent('page'), send.click()])
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.pdf$/)
  const pdf = readFileSync(await file.path())
  expect(pdf.subarray(0, 8).toString()).toBe('%PDF-1.4')
  const pages = jpegs(pdf)
  expect(pages.length).toBeGreaterThanOrEqual(1)
  expect(pages[0].length).toBeGreaterThan(20_000)
  if (shots) {
    writeFileSync(`${shots}/invoice.pdf`, pdf)
    writeFileSync(`${shots}/invoice-page1.jpg`, pages[0])
  }
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  const sent = decodeURIComponent(wa.url()).replace(/\+/g, ' ')
  expect(sent).toMatch(/wa\.me\/919840356565|phone=919840356565/)
  expect(sent).toContain('Please check the attached invoice PDF.')
  await wa.close()

  await page.goto(`/invoices/${inv.id}/print`)
  await expect(page.getByRole('heading', { name: 'Tax Invoice' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Print \/ Save as PDF/ })).toBeVisible()
  // No items table and no tax lines; just the three amounts.
  const sheet = page.locator('.invoice-sheet')
  await expect(sheet.locator('table')).toHaveCount(0)
  await expect(sheet.getByText('Event: Wedding')).toBeVisible()
  await expect(sheet.getByText(/Event date: \d/)).toBeVisible()
  await expect(sheet.getByText('Location: Mahal Hall, Madurai')).toBeVisible()
  await expect(sheet.getByText('Taxable value')).toHaveCount(0)
  await expect(sheet.locator('.inv-totals dt')).toHaveText(['Invoice total', 'Amount paid', 'Balance due'])
  await expect(sheet.getByText(/Rupees .* Only/)).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/invoice-print.png`, fullPage: true })

  // Fully paid: no balance due row at all.
  const paid = await invoiceFor(page, `Priya ${tag}`, '98403 91919', 100000)
  await page.goto(`/invoices/${paid.id}/print`)
  await expect(sheet.locator('.inv-totals dt')).toHaveText(['Invoice total', 'Amount paid'])
  if (shots) await page.screenshot({ path: `${shots}/invoice-print-paid.png`, fullPage: true })
})

test.describe('on a phone', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' })

  test('[phone] Send on WhatsApp shares the PDF file itself, then charges 1 credit', async ({ page, context }) => {
    // The share sheet is stubbed: it records what it was given.
    await page.addInitScript(() => {
      const w = window as unknown as { shared: unknown }
      Object.assign(navigator, {
        canShare: (d: ShareData) => Boolean(d.files?.length),
        share: async (d: ShareData) => {
          const f = d.files![0]
          w.shared = { name: f.name, type: f.type, size: f.size, head: await f.slice(0, 8).text(), text: d.text }
        },
      })
    })
    await login(page)
    const inv = await invoiceFor(page, `Nila ${tag}`, '98403 78787')
    const balance = async () => (await (await page.request.get('/api/v1/auth/me')).json()).studio.creditBalance as number
    const before = await balance()
    await page.goto(`/billing?invoice=${inv.id}`)
    await page.getByRole('dialog', { name: `Invoice ${inv.number}` }).getByRole('button', { name: /WhatsApp/ }).click()
    const dialog = page.getByRole('dialog', { name: `Send ${inv.number} on WhatsApp?` })
    const send = dialog.getByRole('button', { name: 'Send on WhatsApp' })
    await expect(send).toBeEnabled({ timeout: 30_000 })
    if (shots) await page.screenshot({ path: `${shots}/phone-invoice-send.png` })
    expect(await balance()).toBe(before) // nothing charged until it is shared
    const pages = context.pages().length
    await send.click()
    await expect(page.getByText(`Invoice ${inv.number} sent to Nila ${tag}`)).toBeVisible()
    const shared = await page.evaluate(() => (window as unknown as { shared: { name: string; type: string; size: number; head: string; text: string } }).shared)
    expect(shared).toMatchObject({ type: 'application/pdf', head: '%PDF-1.4' })
    expect(shared.name).toMatch(/\.pdf$/)
    expect(shared.size).toBeGreaterThan(20_000)
    expect(shared.text).toContain('Please check the attached invoice PDF.')
    expect(await balance()).toBe(before - 1)
    expect(context.pages().length).toBe(pages) // no wa.me tab on a phone
  })
})
