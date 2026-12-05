import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { login, uniqueTag } from './helpers'

// Invoice "Send on WhatsApp" sends an image of the invoice and no text (share box where the browser has one, else
// copy + download + chat), and the Billing page no longer has the Key Capabilities row. WA_SHOTS=<folder> keeps
// screenshots and the PDF.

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

/** A browser with no share box: the copy and paste way. */
const noShareBox = (page: Page) => page.addInitScript(() => Object.assign(navigator, { canShare: () => false }))

/** The share box is stubbed: it records what it was given. `closedFirst`: the first time it is closed unused. */
const stubShareBox = (page: Page, closedFirst = false) =>
  page.addInitScript((closedFirst) => {
    const w = window as unknown as { shared: unknown; shares: number }
    w.shares = 0
    Object.assign(navigator, {
      canShare: (d: ShareData) => Boolean(d.files?.length),
      share: async (d: ShareData) => {
        if (++w.shares === 1 && closedFirst) throw new DOMException('Share canceled', 'AbortError')
        const f = d.files![0]
        const head = [...new Uint8Array(await f.slice(1, 4).arrayBuffer())].map((c) => String.fromCharCode(c)).join('')
        w.shared = { count: d.files!.length, isFile: f instanceof File, name: f.name, type: f.type, size: f.size, head, given: Object.keys(d) }
      },
    })
  }, closedFirst)

type Shared = { name: string; type: string; size: number; head: string; given: string[] }
const sharedOf = (page: Page) => page.evaluate(() => (window as unknown as { shared: Shared }).shared)
const balanceOf = async (page: Page) => (await (await page.request.get('/api/v1/auth/me')).json()).studio.creditBalance as number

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

test('computer: the invoice image is copied and downloaded once and the chat opens with nothing typed; the printed invoice is the short layout', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await noShareBox(page)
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
  await expect(dialog).toContainText('Paste the image (Ctrl+V) and send.')
  if (shots) await page.screenshot({ path: `${shots}/invoice-send.png` })
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))
  let sends = 0
  page.on('request', (r) => void (r.method() === 'POST' && r.url().endsWith(`/invoices/${inv.id}/send`) && sends++))
  // A double click is still one send.
  const download = page.waitForEvent('download')
  const [wa] = await Promise.all([context.waitForEvent('page'), send.dblclick()])
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.png$/)
  const png = readFileSync(await file.path())
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect(png.readUInt32BE(16)).toBe(1600) // pixels wide
  expect(png.length).toBeGreaterThan(20_000)
  if (shots) writeFileSync(`${shots}/invoice-image.png`, png)
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  const sent = decodeURIComponent(wa.url())
  expect(sent).toMatch(/wa\.me\/919840356565|phone=919840356565/)
  expect(sent).not.toMatch(/[?&]text=[^&]/) // nothing typed in the chat
  await expect(page.getByText('Image copied ✓')).toBeVisible()
  await page.waitForTimeout(1000)
  expect(downloads).toHaveLength(1)
  expect(sends).toBe(1)
  await wa.close()

  // The clipboard holds the image itself: paste it into an empty box and see it.
  await page.bringToFront()
  await page.evaluate(() => {
    const box = document.createElement('div')
    box.id = 'paste-box'
    box.contentEditable = 'true'
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;overflow:auto'
    box.addEventListener('paste', (e) => {
      e.preventDefault()
      const f = e.clipboardData!.files[0]
      box.dataset.pasted = f ? `${f.type}:${f.size}` : 'none'
      if (f) box.append(Object.assign(new Image(), { src: URL.createObjectURL(f), style: 'width:520px' }))
    })
    document.body.append(box)
    box.focus()
  })
  await page.keyboard.press('Control+V')
  await expect(page.locator('#paste-box')).toHaveAttribute('data-pasted', /^image\/png:\d{5,}$/)
  await expect(page.locator('#paste-box img')).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/invoice-pasted.png` })

  await page.goto(`/invoices/${inv.id}/print`)
  await expect(page.getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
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

test('computer: a refused copy says so, and WhatsApp opens only if chosen', async ({ page, context }) => {
  await page.addInitScript(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
  })
  await noShareBox(page)
  await login(page)
  const inv = await invoiceFor(page, `Latha ${tag}`, '98403 12121')
  await page.goto('/billing')
  await page.getByRole('button', { name: `Send ${inv.number} on WhatsApp` }).click()
  const send = page.getByRole('dialog', { name: `Send ${inv.number} on WhatsApp?` }).getByRole('button', { name: 'Send on WhatsApp' })
  await expect(send).toBeEnabled({ timeout: 30_000 })
  const tabs = context.pages().length
  const download = page.waitForEvent('download')
  await send.click()
  await download
  await expect(page.getByText('Could not copy the image')).toBeVisible()
  await expect(page.getByText('Image copied ✓')).toHaveCount(0)
  expect(context.pages()).toHaveLength(tabs) // nothing carried on by itself
  const [wa] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open WhatsApp' }).click()])
  await wa.close()
})

test('computer with a share box: the invoice picture goes to it, and pasting stays a choice', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await stubShareBox(page, true)
  await login(page)
  const inv = await invoiceFor(page, `Divya ${tag}`, '98403 23232')
  const before = await balanceOf(page)
  let downloads = 0
  page.on('download', () => downloads++)
  await page.goto('/billing')
  await page.getByRole('button', { name: `Send ${inv.number} on WhatsApp` }).click()
  const dialog = page.getByRole('dialog', { name: `Send ${inv.number} on WhatsApp?` })
  await expect(dialog).toContainText('A share box opens with the invoice image attached')
  await expect(dialog.getByRole('button', { name: /Open the chat and paste instead/ })).toBeVisible()
  const send = dialog.getByRole('button', { name: 'Send on WhatsApp' })
  await expect(send).toBeEnabled({ timeout: 30_000 })
  if (shots) await page.screenshot({ path: `${shots}/invoice-share-box.png` })
  const tabs = context.pages().length

  // Closed without choosing: nothing is charged and it can be tried again.
  await send.click()
  await expect(send).toBeEnabled()
  expect(await balanceOf(page)).toBe(before)

  await send.click()
  await expect(page.getByText(`Invoice ${inv.number} sent to Divya ${tag}`)).toBeVisible()
  const shared = await sharedOf(page)
  expect(shared).toMatchObject({ count: 1, isFile: true, type: 'image/png', head: 'PNG' })
  expect(shared.given).toEqual(['files']) // the invoice alone
  expect(shared.size).toBeGreaterThan(20_000)
  expect(await balanceOf(page)).toBe(before - 1)
  expect(context.pages()).toHaveLength(tabs)
  expect(downloads).toBe(0)

  // For a computer whose share box has no WhatsApp.
  await page.getByRole('button', { name: `Send ${inv.number} on WhatsApp` }).click()
  const instead = dialog.getByRole('button', { name: /Open the chat and paste instead/ })
  await expect(instead).toBeEnabled({ timeout: 30_000 })
  const [wa] = await Promise.all([context.waitForEvent('page'), instead.click()])
  await expect(page.getByText('Image copied ✓')).toBeVisible()
  await wa.close()
})

test.describe('on a phone', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' })

  test('[phone] Send on WhatsApp shares the invoice image file itself, then charges 1 credit', async ({ page, context }) => {
    await stubShareBox(page)
    await login(page)
    const inv = await invoiceFor(page, `Nila ${tag}`, '98403 78787')
    const before = await balanceOf(page)
    await page.goto(`/billing?invoice=${inv.id}`)
    await page.getByRole('dialog', { name: `Invoice ${inv.number}` }).getByRole('button', { name: /WhatsApp/ }).click()
    const dialog = page.getByRole('dialog', { name: `Send ${inv.number} on WhatsApp?` })
    const send = dialog.getByRole('button', { name: 'Send on WhatsApp' })
    await expect(send).toBeEnabled({ timeout: 30_000 })
    await expect(dialog.getByRole('button', { name: /paste instead/ })).toHaveCount(0)
    if (shots) await page.screenshot({ path: `${shots}/phone-invoice-send.png` })
    expect(await balanceOf(page)).toBe(before) // nothing charged until it is shared
    const pages = context.pages().length
    await send.click()
    await expect(page.getByText(`Invoice ${inv.number} sent to Nila ${tag}`)).toBeVisible()
    const shared = await sharedOf(page)
    expect(shared).toMatchObject({ count: 1, isFile: true, type: 'image/png', head: 'PNG' })
    expect(shared.name).toMatch(/\.png$/)
    expect(shared.size).toBeGreaterThan(20_000)
    expect(shared.given).toEqual(['files']) // the invoice alone: no caption, title or link
    expect(await balanceOf(page)).toBe(before - 1)
    expect(context.pages().length).toBe(pages) // no wa.me tab on a phone
  })
})
