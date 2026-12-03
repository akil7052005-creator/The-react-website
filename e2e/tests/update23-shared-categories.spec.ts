import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Shared categories (SHARED_CATEGORIES_ENABLED, ASSIGN_TEAM_ENABLED, QUOTATIONS_ENABLED and CUSTOMER_QUOTATIONS_ENABLED
// on the API; skipped when they are off): one editable list for Customer quotations and Assign team. Assign team
// opens with a blank row for each category, a category added in one form shows in the other, and renaming
// or deleting never changes what was already saved. WA_SHOTS=<folder> keeps screenshots.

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
const aerial = `Aerial ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const seed = Date.now() % 100_000_000
const phone = (k: number) => `9${String(seed + k * 7919).padStart(9, '0')}`.slice(0, 10)
const CAPTAIN_DELETE = 'Captain is the required role in Assign team, so it can’t be deleted.'
const CAPTAIN_RENAME = 'Captain is the required role in Assign team, so it can’t be renamed.'

let bookingId = ''

async function on(page: Page) {
  const f = (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
  return f.sharedCategories === true && f.assignTeam === true && f.quotations === true && f.customerQuotations === true
}

async function openTeam(page: Page, name: string) {
  await page.goto(`/reminders/customers?search=${encodeURIComponent(name)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(name) })
  return { row }
}

test('Assign team opens with a blank row for each category; blank rows are skipped; adding a category adds a row', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  const res = await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98402 55555', eventName: 'Wedding', eventDate: iso(15), orderPrice: 90000, advance: 10000 } })
  bookingId = (await res.json()).id
  const { row } = await openTeam(page, customer)
  await row.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer} – Wedding`) })
  const form = dialog.getByTestId('team-form')

  // The studio's categories, Captain first (a required role), each with its own blank row.
  const list = form.getByTestId('category-list')
  const items = list.getByTestId('category-item')
  await expect(items.first()).toContainText('Captain')
  await expect(items.first()).toContainText('Required')
  await expect(list.getByRole('button', { name: 'Traditional photographer', exact: true })).toHaveCount(0) // not a quick-add here
  const rows = form.getByRole('group', { name: /^Team member \d+$/ })
  const names = await items.allTextContents()
  const memberCategories = names.filter((n) => !n.includes('Captain')).length
  expect(memberCategories).toBeGreaterThanOrEqual(2)
  await expect(rows).toHaveCount(memberCategories)
  for (let i = 0; i < memberCategories; i++) {
    await expect(rows.nth(i).getByLabel('Member name')).toHaveValue('')
    await expect(rows.nth(i).getByLabel('Phone')).toHaveValue('')
  }
  const first = rows.nth(0).getByRole('combobox', { name: /^Category/ })
  await expect(first.locator('option:checked')).toHaveText('Traditional photographer')
  await expect(rows.nth(1).getByRole('combobox', { name: /^Category/ }).locator('option:checked')).toHaveText('Candid photographer')
  await shot(page, 'assign-team-open')

  // Captain stays required; the blank member rows ask for nothing.
  await dialog.getByRole('button', { name: 'Assign' }).click()
  await expect(form.getByText('Enter the name')).toHaveCount(1)
  await expect(form.getByText('Choose a category')).toHaveCount(0)
  await form.getByLabel('Captain name').fill(`Karthik ${tag}`)
  await form.getByLabel('Phone').first().fill(phone(1))

  // A name without a phone is still caught.
  await rows.nth(0).getByLabel('Member name').fill('Suresh')
  await dialog.getByRole('button', { name: 'Assign' }).click()
  await expect(rows.nth(0).getByText('Enter a valid 10-digit mobile number')).toBeVisible()
  await rows.nth(0).getByLabel('Phone').fill(phone(2))

  // + Add another category: saved to the shared list, with its own blank row (category chosen).
  await list.getByRole('button', { name: 'Add another category' }).click()
  await list.getByLabel('New category name').fill(drone)
  await list.getByLabel('New category name').press('Enter')
  await expect(items.filter({ hasText: drone })).toHaveCount(1)
  await expect(rows).toHaveCount(memberCategories + 1)
  const last = rows.nth(memberCategories)
  await expect(last.getByRole('combobox', { name: /^Category/ }).locator('option:checked')).toHaveText(drone)
  await expect(last.getByLabel('Member name')).toHaveValue('')
  await last.getByLabel('Member name').fill('Arjun')
  await last.getByLabel('Phone').fill(phone(3))
  // A name that is already there is refused, inline.
  await list.getByRole('button', { name: 'Add another category' }).click()
  await list.getByLabel('New category name').fill(drone.toUpperCase())
  await list.getByLabel('New category name').press('Enter')
  await expect(list.getByText('This category already exists')).toBeVisible()
  await list.getByRole('button', { name: 'Cancel', exact: true }).click()

  // Candid stays blank. Assign: the captain, two members and the customer get a message.
  await dialog.getByRole('button', { name: 'Assign' }).click()
  const sendTable = page.getByTestId('team-send-table')
  await expect(sendTable.locator('tbody tr')).toHaveCount(4)
  const customerRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Customer · /) })
  await expect(customerRow).toContainText(`Your captain is Karthik ${tag}`)
  await expect(customerRow).not.toContainText('Suresh')
  await expect(customerRow).not.toContainText('Arjun')
  await expect(sendTable.locator('tbody tr').filter({ has: page.getByText(/^Captain · /) })).toContainText('Customer: +91 98402 55555')
  await expect(sendTable.locator('tbody tr').filter({ has: page.getByText(/^Team member · /) }).filter({ hasText: 'Arjun' })).not.toContainText('98402 55555')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(row.getByRole('button', { name: `View assigned team for ${customer}` })).toHaveText('Assigned ✓')
})

test('Customer quotation: the same list (the new category is there); a category added or renamed here shows in Assign team; Captain is locked', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  const form = page.getByTestId('cq-form')
  const list = form.getByTestId('category-list')
  await expect(list.getByTestId('category-item').filter({ hasText: drone })).toHaveCount(1)
  // The form is otherwise as before: the four starter descriptions.
  await expect(page.locator('#cq-d-3')).toHaveValue('Drone')
  await expect(page.locator('#cq-d-4')).toHaveCount(0)

  // Clicking a category adds it as a description.
  await list.getByRole('button', { name: drone, exact: true }).click()
  await expect(page.locator('#cq-d-4')).toHaveValue(drone)
  await shot(page, 'quotation-categories')

  // Add here, see it in Assign team.
  await list.getByRole('button', { name: 'Add new category' }).click()
  await list.getByLabel('New category name').fill(`Album ${tag}`)
  await list.getByLabel('New category name').press('Enter')
  await expect(list.getByRole('button', { name: `Album ${tag}`, exact: true })).toBeVisible()

  // Rename: the list changes; the description already typed does not.
  await list.getByRole('button', { name: `Rename ${drone}` }).click()
  const renaming = list.getByLabel(`New name for ${drone}`)
  await renaming.fill(aerial)
  await renaming.press('Enter')
  await expect(list.getByRole('button', { name: aerial, exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: drone, exact: true })).toHaveCount(0)
  await expect(page.locator('#cq-d-4')).toHaveValue(drone)

  // Captain: required, so neither rename nor delete.
  await list.getByRole('button', { name: 'Delete Captain' }).click()
  await expect(list.getByText(CAPTAIN_DELETE)).toBeVisible()
  await list.getByRole('button', { name: 'Rename Captain' }).click()
  await expect(list.getByText(CAPTAIN_RENAME)).toBeVisible()
  await expect(list.getByTestId('category-item').first()).toContainText('Captain')

  // Delete asks first and keeps the other categories.
  await list.getByRole('button', { name: `Delete Album ${tag}` }).click()
  await expect(list.getByText(/Delete “Album .*”\?/)).toBeVisible()
  await list.getByRole('button', { name: 'Keep it' }).click()
  await expect(list.getByRole('button', { name: `Album ${tag}`, exact: true })).toBeVisible()
  await list.getByRole('button', { name: `Delete Album ${tag}` }).click()
  await list.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(list.getByRole('button', { name: `Album ${tag}`, exact: true })).toHaveCount(0)

  // Assign team shows the new name; the saved team and its messages keep the name they were saved with.
  const { row } = await openTeam(page, customer)
  await row.getByRole('button', { name: `View assigned team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer}`) })
  const teamForm = dialog.getByTestId('team-form')
  // The saved members first (Suresh, Arjun), then a blank row for the category nobody has yet.
  const teamRows = teamForm.getByRole('group', { name: /^Team member \d+$/ })
  await expect(teamForm.getByTestId('category-list').getByTestId('category-item').filter({ hasText: aerial })).toHaveCount(1)
  await expect(teamRows.nth(1).getByLabel('Member name')).toHaveValue('Arjun')
  const saved = await (await page.request.get(`/api/v1/bookings/${bookingId}/team`)).json()
  expect(saved.members.map((m: { name: string; category: string }) => `${m.name}:${m.category}`)).toEqual(['Suresh:Traditional photographer', `Arjun:${drone}`])
  expect(JSON.stringify(saved.messages)).toContain(`assigned as ${drone}`)
  expect(JSON.stringify(saved.messages)).not.toContain(aerial)
  await shot(page, 'assign-team-edit')

  // Delete the category the saved member has: the team keeps it, and saving changes nothing.
  const chips = teamForm.getByTestId('category-list')
  await chips.getByRole('button', { name: `Delete ${aerial}` }).click()
  await chips.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(chips.getByTestId('category-item').filter({ hasText: aerial })).toHaveCount(0)
  await expect(teamRows.nth(1).getByLabel('Member name')).toHaveValue('Arjun')
  await dialog.getByRole('button', { name: 'Update' }).click()
  await expect(page.getByText('Team updated')).toBeVisible()
  const after = await (await page.request.get(`/api/v1/bookings/${bookingId}/team`)).json()
  expect(after.members.map((m: { name: string; category: string }) => `${m.name}:${m.category}`)).toEqual(['Suresh:Traditional photographer', `Arjun:${drone}`])
  // Nothing new was messaged by that save.
  expect(after.messages.length).toBe(saved.messages.length)
})

test('[phone] the category list and Assign team rows fit the screen, with big enough buttons', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'SHARED_CATEGORIES_ENABLED (with Assign team and Customer quotations) is off')
  const name = `Phone ${tag}`
  await page.request.post('/api/v1/bookings', { data: { customerName: name, phone: '98402 66666', eventName: 'Wedding', eventDate: iso(25), orderPrice: 50000, advance: 0 } })
  await page.goto(`/reminders/customers?search=${encodeURIComponent(name)}`)
  await page.getByRole('button', { name: `Assign team for ${name}` }).click()
  const form = page.getByTestId('team-form')
  const list = form.getByTestId('category-list')
  await expect(list).toBeVisible()
  await expect(form.getByRole('group', { name: /^Team member \d+$/ }).first()).toBeVisible()
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc).toBeLessThanOrEqual(win)
  const box = (await list.getByRole('button', { name: 'Rename Candid photographer' }).boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(36)
  expect(box.height).toBeGreaterThanOrEqual(36)
  const listBox = (await list.boundingBox())!
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(win + 1)
  await shot(page, 'phone-assign-team')

  await page.keyboard.press('Escape')
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await expect(page.getByTestId('cq-form').getByTestId('category-list')).toBeVisible()
  const [doc2, win2] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc2).toBeLessThanOrEqual(win2)
  await shot(page, 'phone-quotation')
})
