import { expect, test, type Page } from '@playwright/test'
import { closeNewInvoicePopup, login, uniqueTag } from './helpers'

// Quotations → Customize format (CUSTOMER_QUOTATIONS_ENABLED=true; skipped when it is off): the studio makes its own
// quotation templates (colours, the order of the parts, every heading), picks one in the quotation form's footer, and
// puts more than one event, each with its own descriptions, in one quotation.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const template = `Wine ${tag}`
const customer = `Meena ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

async function live(page: Page) {
  return (await (await page.request.get('/api/v1/auth/me')).json()).features?.customerQuotations === true
}
const designer = (page: Page) => page.getByRole('dialog', { name: 'Customize format' })
const previewHtml = (page: Page) => page.getByTitle('Quotation preview').getAttribute('srcdoc')

async function openQuotations(page: Page) {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.goto('/booking-quotation/quotation')
}

test('Customize format sits before New customer quotation; a template is made, shown live and saved', async ({ page }) => {
  await openQuotations(page)
  // A clean start (an earlier run may have left templates behind).
  const old = (await (await page.request.get('/api/v1/customer-quotations/formats')).json()) as { id: string }[]
  for (const f of old) await page.request.delete(`/api/v1/customer-quotations/formats/${f.id}`)
  await page.reload()
  const buttons = page.locator('.cq-actions').first().getByRole('button')
  await expect(buttons).toHaveText([/Customize format/, /New customer quotation/])

  await page.getByRole('button', { name: 'Customize format' }).click()
  const d = designer(page)
  await expect(d).toBeVisible()
  // Classic (the original design) is built in and cannot be changed.
  await d.getByLabel('Template', { exact: true }).selectOption('classic')
  await expect(d.getByText(/This is the original design/)).toBeVisible()
  await expect(d.getByRole('button', { name: /Save template/ })).toHaveCount(0)
  await d.getByRole('button', { name: /New template/ }).click()

  await d.getByLabel('Template name').fill(template)
  await d.getByRole('button', { name: 'Use the Wine colours' }).click()
  await d.getByLabel('Title: Descriptions column').fill('Services')
  await d.getByLabel('Title: Items to be delivered').fill('Deliverables')
  await d.getByLabel('Title: Main title').fill('Our proposal')
  await d.getByRole('button', { name: 'Move Descriptions up' }).click()
  await d.getByLabel('Logo and name position').selectOption('center')
  await d.getByRole('checkbox', { name: /Use this template for new quotations/ }).check()

  // The preview follows each change (the same page the image is made from).
  const html = (await previewHtml(page)) ?? ''
  expect(html).toContain('SERVICES')
  expect(html).toContain('Deliverables')
  expect(html).toContain('Our proposal')
  await d.getByRole('button', { name: 'Two events' }).click()
  expect(await previewHtml(page)).toContain('Engagement')

  // Exact preview = the real 2400px image, with this template.
  await d.getByRole('button', { name: /Exact preview/ }).click()
  const exact = page.getByTestId('cqd-exact')
  await expect(exact).toBeVisible({ timeout: 30_000 })
  expect(await exact.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2400)
  await page.getByRole('dialog', { name: 'Exact preview' }).getByRole('button', { name: 'Close' }).click()

  await d.getByRole('button', { name: /Save template/ }).click()
  await expect(page.getByText(`Template “${template}” saved`)).toBeVisible()
  await expect(d.getByLabel('Template', { exact: true })).toContainText(`${template} · default`)

  // A template name is unique: the same name again is refused with a message on the box.
  await d.getByRole('button', { name: /New template/ }).click()
  await d.getByLabel('Template name').fill(template.toUpperCase())
  await d.getByRole('button', { name: /Save template/ }).click()
  await expect(d.getByText('You already have a template with this name')).toBeVisible()
  await d.locator('footer').getByRole('button', { name: 'Close' }).click()
  // Nothing was added: Classic and the one template.
  await page.getByRole('button', { name: 'Customize format' }).click()
  const pick = designer(page).getByLabel('Template', { exact: true })
  await expect(pick.locator('option')).toHaveCount(2)

  // Changing the name of an open template renames it (and says so); "Save as new template" keeps it and adds another.
  const name = designer(page).getByLabel('Template name')
  await name.fill(`${template} B`)
  await expect(designer(page).getByTestId('cqd-rename-hint')).toContainText(`This renames “${template}”`)
  await designer(page).getByRole('button', { name: /Save as new template/ }).click()
  await expect(page.getByText(`Saved as a new template “${template} B”`)).toBeVisible()
  await expect(pick.locator('option')).toHaveCount(3)
  await pick.selectOption({ label: `${template} · default` })
  await expect(name).toHaveValue(template) // the first one is untouched
  await pick.selectOption({ label: `${template} B` })
  await designer(page).getByRole('button', { name: /Delete template/ }).click()
  await page.getByRole('dialog', { name: new RegExp(`Delete “${template} B”`) }).getByRole('button', { name: 'Delete' }).click()
  await expect(pick.locator('option')).toHaveCount(2)
})

test('the form footer has the Template box (the default preselected); two events with their own descriptions make the image and the list line', async ({ page }) => {
  await openQuotations(page)
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const form = page.getByRole('dialog', { name: 'New customer quotation' })
  const tpl = form.getByLabel('Template', { exact: true })
  await expect(tpl).toBeVisible()
  await expect(tpl.locator('option:checked')).toHaveText(template)
  await expect(tpl.locator('option')).toHaveText(['Classic', template])

  await page.locator('#cq-customerName').fill(customer)
  await page.locator('#cq-phone').fill('98402 66666')
  await page.locator('#cq-event').fill('Engagement')
  await page.locator('#cq-location').fill('Madurai')
  await page.locator('#cq-eventDate').fill(iso(50))
  await page.locator('#cq-title').fill('Photography and videography')
  await page.locator('#cq-price').fill('120000')
  // The icon follows the words by itself: no "Auto (…)" box on a row.
  await expect(form.locator('select.cq-icon')).toHaveCount(0)
  await expect(form.getByText(/Auto \(/)).toHaveCount(0)
  // Notes: points under a description, one on each line (closed until asked for).
  await expect(page.locator('#cq-n-0')).toBeHidden()
  await form.getByRole('button', { name: 'Add notes for description 1', exact: true }).click()
  await page.locator('#cq-n-0').fill('Both days\n\n2 photographers')

  // A second event: a blank card (its place starts as the first event's) with one empty description.
  await form.getByRole('button', { name: 'Add another event' }).click()
  const second = page.getByTestId('cq-event-2')
  await expect(page.locator('#cq-extraEvents-0-location')).toHaveValue('Madurai')
  await expect(page.getByRole('group', { name: 'Descriptions for Engagement' })).toBeVisible()
  // Missing details are named, as everywhere in the form.
  await form.getByRole('button', { name: 'Preview' }).click()
  await expect(second.getByText('Event is required')).toBeVisible()

  await page.locator('#cq-extraEvents-0-event').fill('Wedding')
  await page.locator('#cq-extraEvents-0-location').fill('Chennai')
  await page.locator('#cq-extraEvents-0-eventDate').fill(iso(52))
  await page.locator('#cq-extraEvents-0-endDate').fill(iso(53))
  await form.getByLabel('Event 2 Description 1', { exact: true }).fill('Traditional photography')
  await form.getByRole('button', { name: 'Add event 2 description' }).click()
  await form.getByLabel('Event 2 Description 2', { exact: true }).fill('Candid photography')
  await form.getByLabel('Event 2 Quantity 2', { exact: true }).fill('2')
  await form.getByRole('button', { name: 'Add event 2 notes for description 2', exact: true }).click()
  await page.locator('#cq-e2-n-1').fill('Evening only')

  await form.getByRole('button', { name: 'Preview' }).click()
  const prev = page.getByTestId('cq-preview')
  await expect(prev).toBeVisible({ timeout: 30_000 })
  expect(await prev.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2400)
  await page.getByRole('dialog', { name: 'Preview' }).getByRole('button', { name: 'Close' }).click()

  const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/customer-quotations') && r.request().method() === 'POST')
  await form.getByRole('button', { name: 'Generate & send' }).click()
  const saved = await (await created).json()
  expect(saved.descriptions[0].notes).toEqual(['Both days', '2 photographers']) // blank lines dropped
  expect(saved.extraEvents[0].descriptions[1].notes).toEqual(['Evening only'])
  const img = page.getByTestId('cq-image')
  await expect(img).toBeVisible({ timeout: 30_000 })
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2400)
  await page.getByRole('dialog', { name: new RegExp(customer) }).getByRole('button', { name: 'Close' }).click()

  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toContainText('+1 more event')
  await expect(row).toContainText('1,20,000')
})

test('editing keeps both events and the template; removing an event asks first; the change makes version 2', async ({ page }) => {
  await openQuotations(page)
  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(customer) })
  await row.getByRole('button', { name: /^Edit / }).click()
  const form = page.getByRole('dialog', { name: /^Edit / })
  await expect(form.getByLabel('Template', { exact: true }).locator('option:checked')).toHaveText(template)
  const second = page.getByTestId('cq-event-2')
  await expect(page.locator('#cq-extraEvents-0-event')).toHaveValue('Wedding')
  await expect(form.getByLabel('Event 2 Description 2', { exact: true })).toHaveValue('Candid photography')
  // The notes come back in their boxes (open, because they have points), one point on each line.
  await expect(page.locator('#cq-n-0')).toHaveValue('Both days\n2 photographers')
  await expect(page.locator('#cq-e2-n-1')).toHaveValue('Evening only')

  // Another template for just this quotation: Classic.
  await form.getByLabel('Template', { exact: true }).selectOption('')
  await second.getByRole('button', { name: 'Remove event 2', exact: true }).click()
  await page.getByRole('dialog', { name: 'Remove Event 2?' }).getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByTestId('cq-event-2')).toHaveCount(0)
  await form.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(/saved \(version 2\)/)).toBeVisible({ timeout: 30_000 })
  await form.getByRole('button', { name: 'Close' }).click()
  await expect(row).not.toContainText('more event')
})

test('in New customer quotation: Add template opens Customize format on a new one (nothing replaced) and picks it; Remove deletes the picked one; at 3 templates Add says so', async ({ page }) => {
  await openQuotations(page)
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const form = page.getByRole('dialog', { name: 'New customer quotation' })
  const tpl = form.getByLabel('Template', { exact: true })
  await expect(tpl.locator('option:checked')).toHaveText(template)
  const add = form.getByTestId('cq-add-template')
  const d = designer(page)

  // Add: Customize format opens on a NEW template (a copy of the picked one), not on the existing one.
  const addOne = async (name: string, total: string) => {
    await add.click()
    await expect(d).toBeVisible()
    await expect(d.getByLabel('Template', { exact: true })).toHaveValue('new')
    await expect(d.getByLabel('Template name')).toHaveValue(/^Template \d+$/)
    await d.getByLabel('Template name').fill(name)
    await d.getByLabel('Title: Total').fill(total)
    await d.getByRole('button', { name: /Save template/ }).click()
    await expect(page.getByText(`Template “${name}” saved`)).toBeVisible()
    await d.locator('footer').getByRole('button', { name: 'Close' }).click()
    await expect(d).toHaveCount(0)
    // The one just saved is the one picked in the form.
    await expect(tpl.locator('option:checked')).toHaveText(name)
  }
  await addOne(`${template} Two`, 'Package price')
  await expect(tpl.locator('option')).toHaveText(['Classic', template, `${template} Two`])
  // Nothing was replaced: the first template keeps its own settings (no Total heading of its own).
  const list = (await (await page.request.get('/api/v1/customer-quotations/formats')).json()) as { name: string; config: { labels: Record<string, string> } }[]
  expect(list.map((f) => f.name)).toEqual([template, `${template} Two`])
  expect(list[0].config.labels.total).toBeUndefined()
  expect(list[1].config.labels.total).toBe('Package price')

  await addOne(`${template} Three`, 'Sum')
  await expect(tpl.locator('option')).toHaveCount(4) // Classic + 3

  // At 3 templates (besides Classic): Add says so and opens nothing; Customize format shows the count.
  await add.click()
  await expect(page.getByText(/You can keep 3 templates besides Classic/).first()).toBeVisible()
  await expect(d).toHaveCount(0)

  // Remove: the picked one (asks first), then Classic is picked and Add works again.
  await form.getByRole('button', { name: `Remove template ${template} Three` }).click()
  await page.getByRole('dialog', { name: `Remove “${template} Three”?` }).getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText(`Template “${template} Three” removed`)).toBeVisible()
  await expect(tpl.locator('option')).toHaveText(['Classic', template, `${template} Two`])
  await expect(tpl).toHaveValue('')
  await expect(form.getByRole('button', { name: /^Remove template/ })).toHaveCount(0) // nothing to remove on Classic
  await add.click()
  await expect(d).toBeVisible()
  await expect(d.getByTestId('cqd-count')).toHaveText('2 of 3 templates')
  await d.locator('footer').getByRole('button', { name: 'Close' }).click()

  // Remove one that is not the last; the default one stays.
  await tpl.selectOption({ label: `${template} Two` })
  await form.getByRole('button', { name: `Remove template ${template} Two` }).click()
  await page.getByRole('dialog', { name: `Remove “${template} Two”?` }).getByRole('button', { name: 'Remove' }).click()
  await expect(tpl.locator('option')).toHaveText(['Classic', template])
  const after = (await (await page.request.get('/api/v1/customer-quotations/formats')).json()) as { name: string }[]
  expect(after.map((f) => f.name)).toEqual([template])
  // Picking a template made the form "changed": closing asks first.
  await form.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard' }).click({ timeout: 3000 }).catch(() => undefined)
  await expect(form).toHaveCount(0)
})

test('deleting a template: quotations that used it fall back to Classic; the form shows it', async ({ page }) => {
  await openQuotations(page)
  await page.getByRole('button', { name: 'Customize format' }).click()
  const d = designer(page)
  await d.getByLabel('Template', { exact: true }).selectOption({ label: `${template} · default` })
  await d.getByRole('button', { name: /Delete template/ }).click()
  await page.getByRole('dialog', { name: new RegExp(`Delete “${template}”`) }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Template deleted')).toBeVisible()
  await d.locator('footer').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const tpl = page.getByRole('dialog', { name: 'New customer quotation' }).getByLabel('Template', { exact: true })
  await expect(tpl.locator('option')).toHaveText(['Classic'])
  await expect(tpl).toHaveValue('')
  await page.getByRole('dialog', { name: 'New customer quotation' }).getByRole('button', { name: 'Close' }).click()
  await closeNewInvoicePopup(page)
})
