import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Shared categories (SHARED_CATEGORIES_ENABLED, ASSIGN_TEAM_ENABLED, QUOTATIONS_ENABLED and CUSTOMER_QUOTATIONS_ENABLED
// on the API; skipped when they are off): one list of service / role pairs. A quotation row picks a service
// from its dropdown; Assign team rows pick a role, and repeated roles are numbered. Neither form has a
// category box, and renaming or deleting never changes what was already saved. WA_SHOTS=<folder> keeps screenshots.

test.describe.configure({ mode: 'serial' })
// The first tests run on the desktop; the phone checks run on the phone.
test.beforeEach(() => test.skip(test.info().project.name !== (test.info().title.includes('[phone]') ? 'mobile' : 'desktop'), 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png`, fullPage: true })
}

const tag = uniqueTag()
const customer = `Divya ${tag}`
const drone = `Drone ${tag}`
const preService = `Pre wedding photography ${tag}`
const preRole = `Pre wedding photographer ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const seed = Date.now() % 100_000_000
const phone = (k: number) => `9${String(seed + k * 7919).padStart(9, '0')}`.slice(0, 10)
const CAPTAIN_DELETE = 'Captain is the required role in Assign team, so it can’t be deleted.'

let bookingId = ''

async function on(page: Page) {
  const f = (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
  return f.sharedCategories === true && f.assignTeam === true && f.quotations === true && f.customerQuotations === true
}

async function openTeam(page: Page, name: string) {
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(name)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(name) })
  return { row }
}

test('Assign team: no category box; any role in the dropdown; repeated roles are numbered, here and in the messages', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  const res = await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98402 55555', eventName: 'Wedding', eventDate: iso(15), orderPrice: 90000, advance: 10000 } })
  bookingId = (await res.json()).id
  const { row } = await openTeam(page, customer)
  await row.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer} – Wedding`) })
  const form = dialog.getByTestId('team-form')
  await expect(form.getByTestId('category-list')).toHaveCount(0)
  await expect(form.getByText('Categories')).toHaveCount(0)
  // The top section is as before.
  await expect(form.getByLabel('Captain name')).toHaveValue('')

  const rows = form.getByRole('group', { name: /^Team member \d+$/ })
  const category = (i: number) => rows.nth(i).getByRole('combobox', { name: /^Category/ })
  const chosen = (i: number) => category(i).locator('option:checked')
  // No linked quotation: no member rows until the studio adds them.
  await expect(rows).toHaveCount(0)
  const defaults = ['Traditional photographer', 'Traditional videographer', 'Candid photographer', 'Candid videographer']
  for (let i = 0; i < defaults.length; i++) {
    await form.getByRole('button', { name: 'Add member' }).click()
    await category(i).selectOption({ label: defaults[i] })
    await expect(chosen(i)).toHaveText(defaults[i])
  }
  // The three blank ones are not needed: leave only the first.
  for (let i = defaults.length; i > 1; i--) await form.getByRole('button', { name: new RegExp(`^Remove member ${i}`) }).click()
  const options = await category(0).locator('option').allTextContents()
  expect(options).toContain('Captain')
  expect(options.at(-1)).toBe('+ Add new category…')

  // No Captain: blocked, with a clear message.
  await dialog.getByRole('button', { name: 'Assign' }).click()
  await expect(form.getByText('Add the Captain first: the Captain’s name and phone are needed before you can assign.')).toBeVisible()
  await form.getByLabel('Captain name').fill(`Karthik ${tag}`)
  await form.getByLabel('Phone').first().fill(phone(1))

  // Two Traditional photographers: numbered while both are there.
  await rows.nth(0).getByLabel('Member name').fill('Suresh')
  await rows.nth(0).getByLabel('Phone').fill(phone(2))
  await form.getByRole('button', { name: 'Add member' }).click()
  const extra = 1
  await category(extra).selectOption({ label: 'Traditional photographer' })
  await expect(chosen(0)).toHaveText('Traditional photographer 1')
  await expect(chosen(extra)).toHaveText('Traditional photographer 2')
  await shot(page, 'assign-team-numbered')
  await form.getByRole('button', { name: new RegExp(`^Remove member ${extra + 1}`) }).click()
  await expect(chosen(0)).toHaveText('Traditional photographer')
  await form.getByRole('button', { name: 'Add member' }).click()
  await category(extra).selectOption({ label: 'Traditional photographer' })
  await rows.nth(extra).getByLabel('Member name').fill('Ravi')
  await rows.nth(extra).getByLabel('Phone').fill(phone(4))

  // + Add new category from a member row: saved to the shared list and chosen.
  await form.getByRole('button', { name: 'Add member' }).click()
  await category(extra + 1).selectOption({ label: '+ Add new category…' })
  await rows.nth(extra + 1).getByLabel('New category name').fill(drone)
  await rows.nth(extra + 1).getByRole('button', { name: 'Add', exact: true }).click()
  await expect(chosen(extra + 1)).toHaveText(drone)
  await rows.nth(extra + 1).getByLabel('Member name').fill('Arjun')
  await rows.nth(extra + 1).getByLabel('Phone').fill(phone(3))

  await dialog.getByRole('button', { name: 'Assign' }).click()
  const sendTable = page.getByTestId('team-send-table')
  await expect(sendTable.locator('tbody tr')).toHaveCount(5)
  const captainRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Captain · /) })
  await expect(captainRow).toContainText('Traditional photographer 1: Suresh, +91')
  await expect(captainRow).toContainText('Traditional photographer 2: Ravi, +91')
  await expect(captainRow).toContainText(`${drone}: Arjun, +91`)
  await expect(captainRow).toContainText('Customer: +91 98402 55555')
  const customerRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Customer · /) })
  await expect(customerRow).toContainText(`Your captain is Karthik ${tag}`)
  await expect(customerRow).not.toContainText('Suresh')
  await expect(sendTable.locator('tbody tr').filter({ hasText: 'you\'re assigned as Traditional photographer 2' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(row.getByRole('button', { name: `View assigned team for ${customer}` })).toHaveText('Assigned ✓')
})

test('Customer quotation: a service dropdown per row, with add (role suggested) and edit or delete; Captain never listed', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const form = page.getByTestId('cq-form')
  await expect(form.getByTestId('category-list')).toHaveCount(0)
  await expect(form.getByText('Click a category')).toHaveCount(0)
  // The four starter descriptions, as before.
  await expect(page.locator('#cq-d-3')).toHaveValue('Drone')
  const select = (i: number) => form.getByRole('combobox', { name: `Category ${i}`, exact: true })
  const options = await select(1).locator('option').allTextContents()
  expect(options.slice(0, 5)).toEqual(['Category', 'Traditional photography', 'Traditional videography', 'Candid photography', 'Candid videography'])
  expect(options).not.toContain('Captain')
  expect(options).not.toContain(drone) // a role added in Assign team has no service

  await select(4).selectOption('Candid videography')
  await expect(page.locator('#cq-d-3')).toHaveValue('Candid videography')

  await select(4).selectOption({ label: '+ Add new category' })
  const add = form.getByRole('group', { name: 'New category' })
  await add.getByLabel('Service name').fill('Lighting')
  await expect(add.getByTestId('role-preview')).toHaveText('Will appear in Assign Team as: Lighting operator')
  await add.getByLabel('Service name').fill(preService)
  await expect(add.getByTestId('role-preview')).toHaveText(`Will appear in Assign Team as: ${preRole}`)
  await shot(page, 'quotation-new-category')
  await add.getByRole('button', { name: 'Save category' }).click()
  await expect(page.locator('#cq-d-3')).toHaveValue(preService)
  await expect(select(1).locator('option', { hasText: preService })).toHaveCount(1)
  await shot(page, 'quotation-dropdown')

  await select(1).selectOption({ label: 'Edit or delete categories…' })
  const manager = form.getByTestId('category-manager')
  await manager.getByRole('button', { name: 'Delete Captain' }).click()
  await expect(manager.getByText(CAPTAIN_DELETE)).toBeVisible()
  await shot(page, 'quotation-manage')
  // Rename: the list changes; what is typed in the row does not.
  await manager.getByRole('button', { name: `Rename ${preService}` }).click()
  await manager.getByLabel(`Service name for ${preService}`).fill(`Reels ${tag}`)
  await manager.getByLabel(`Role name for ${preService}`).fill(`Reels maker ${tag}`)
  await manager.getByRole('button', { name: `Save ${preService}` }).click()
  await expect(manager.getByRole('button', { name: `Rename Reels ${tag}` })).toBeVisible()
  await expect(page.locator('#cq-d-3')).toHaveValue(preService)
  await manager.getByRole('button', { name: `Delete Reels ${tag}` }).click()
  await manager.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(manager.getByRole('button', { name: `Delete Reels ${tag}` })).toHaveCount(0)
  await manager.getByRole('button', { name: 'Done' }).click()
  await page.keyboard.press('Escape')

  // Deleting a role the saved team uses leaves the team as it was saved.
  const list = (await (await page.request.get('/api/v1/categories')).json()) as { id: string; roleName: string }[]
  expect(list.map((c) => c.roleName)).toContain(drone)
  const saved = await (await page.request.get(`/api/v1/bookings/${bookingId}/team`)).json()
  await page.request.delete(`/api/v1/categories/${list.find((c) => c.roleName === drone)!.id}`, { headers: { 'content-type': 'application/json' } })
  const { row } = await openTeam(page, customer)
  await row.getByRole('button', { name: `View assigned team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer}`) })
  await expect(dialog.getByTestId('team-form').locator('option:checked', { hasText: `${drone} (removed)` })).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Update' }).click()
  await expect(page.getByText('Team updated')).toBeVisible()
  const after = await (await page.request.get(`/api/v1/bookings/${bookingId}/team`)).json()
  expect(after.members.map((m: { name: string; category: string }) => `${m.name}:${m.category}`)).toEqual(saved.members.map((m: { name: string; category: string }) => `${m.name}:${m.category}`))
  expect(after.messages.length).toBe(saved.messages.length)
})

test('[phone] the category dropdown, its panels and Assign team rows fit the screen', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  const fits = async () => {
    const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
    expect(doc).toBeLessThanOrEqual(win)
  }
  const name = `Phone ${tag}`
  await page.request.post('/api/v1/bookings', { data: { customerName: name, phone: '98402 66666', eventName: 'Wedding', eventDate: iso(25), orderPrice: 50000, advance: 0 } })
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(name)}`)
  await page.getByRole('button', { name: `Assign team for ${name}` }).click()
  await page.getByTestId('team-form').getByRole('button', { name: 'Add member' }).click()
  await expect(page.getByTestId('team-form').getByRole('group', { name: /^Team member \d+$/ }).first()).toBeVisible()
  await fits()
  await shot(page, 'phone-assign-team')
  await page.keyboard.press('Escape')
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const form = page.getByTestId('cq-form')
  await form.getByRole('combobox', { name: 'Category 2', exact: true }).scrollIntoViewIfNeeded()
  await shot(page, 'phone-quotation-rows')
  await form.getByRole('combobox', { name: 'Category 1', exact: true }).selectOption({ label: 'Edit or delete categories…' })
  const manager = form.getByTestId('category-manager')
  const box = (await manager.getByRole('button', { name: 'Rename Candid photography' }).boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(36)
  const area = (await manager.boundingBox())!
  expect(area.x + area.width).toBeLessThanOrEqual((await page.evaluate(() => window.innerWidth)) + 1)
  await fits()
  await shot(page, 'phone-quotation')
})
