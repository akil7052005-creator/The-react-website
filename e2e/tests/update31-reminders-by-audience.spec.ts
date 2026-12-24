import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Reminders by audience: each Reminders tab has its own Templates. Customer has the customer templates and
// "After delivery" (still a Photo selection template, made and sent as before); Photo Selection has the other
// photo selection templates; Team has the Team templates ("Team assigned": to the Captain and team members,
// with On, Timing and Sending) and the team messages' wording.
// Needs DEFAULT_TEMPLATES_ENABLED (and ASSIGN_TEAM_ENABLED for the Team tab).

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }
const tag = uniqueTag()
const delivery = `After delivery ${tag}`
const features = async (page: Page) => ((await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}) as Record<string, boolean>

let deliveryId = ''

test('admin adds an "After delivery" template (Photo selection, after delivery)', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await login(page, ADMIN.email, ADMIN.password)
  test.skip(!(await features(page)).defaultTemplates, 'DEFAULT_TEMPLATES_ENABLED is off')
  const r = await page.request.post('/api/v1/admin/default-templates', {
    data: { name: delivery, type: 'PHOTO_SELECTION', message: 'Hi {name}, your {event} album is delivered. Thank you! – {studio}', timingType: 'AFTER_DELIVERED', days: 1, defaultTime: '10:00', sendingMode: 'AUTO', active: true },
  })
  expect(r.status(), await r.text()).toBe(201)
  deliveryId = (await r.json()).id
  // Admin lists it under Customer too.
  await page.goto('/admin/reminder-templates')
  await expect(page.getByTestId('dt-admin-table').getByRole('row', { name: new RegExp(delivery) })).toContainText('After delivery: 1 day later')
  await page.getByRole('tab', { name: 'Photo selection' }).click()
  await expect(page.getByTestId('dt-admin-table').getByRole('row', { name: /Photos sent/ })).toBeVisible()
  await expect(page.getByTestId('dt-admin-table').getByRole('row', { name: new RegExp(delivery) })).toHaveCount(0)
  await ctx.close()
})

test('Customer tab: the customer templates as they were, and "After delivery" with its timing and Auto', async ({ page }) => {
  await login(page)
  test.skip(!deliveryId, 'DEFAULT_TEMPLATES_ENABLED is off')
  await page.goto('/reminders/customers')
  await page.getByRole('tab', { name: 'Templates' }).click()
  await expect(page).toHaveURL(/\/reminders\/customers\?tab=templates$/)
  const table = page.getByTestId('dt-studio-table')
  await expect(table.getByRole('row', { name: /^Booking confirmed/ })).toContainText('On booking day')
  await expect(table.getByRole('row', { name: /^Payment due/ })).toContainText('7 days before event')
  await expect(table.getByRole('row', { name: /^Event reminder/ })).toContainText('2 days before event')
  await expect(table.getByRole('row', { name: /^Thank you/ })).toContainText('1 day after event')
  const row = table.getByRole('row', { name: new RegExp(delivery) })
  await expect(row).toContainText('After delivery: 1 day later')
  await expect(row).toContainText('10:00 AM')
  await expect(row.getByRole('button', { name: `${delivery}: Auto. Change` })).toBeVisible()
  // No photo selection or team templates here.
  await expect(table.getByRole('row', { name: /Photos sent|Team assigned/ })).toHaveCount(0)
  await expect(page.getByTestId('dt-studio-selection-table')).toHaveCount(0)
  await expect(page.getByTestId('team-templates-table')).toHaveCount(0)
})

test('Photo Selection tab: the photo selection templates, without "After delivery"', async ({ page }) => {
  await login(page)
  test.skip(!deliveryId, 'DEFAULT_TEMPLATES_ENABLED is off')
  await page.goto('/reminders/photo-selection')
  await expect(page.getByTestId('selection-reminders-table').or(page.getByText('No projects yet'))).toBeVisible()
  await page.getByRole('tab', { name: 'Templates' }).click()
  await expect(page).toHaveURL(/\/reminders\/photo-selection\?tab=templates$/)
  const photo = page.getByTestId('dt-studio-selection-table')
  await expect(photo.getByRole('row', { name: /Selection pending/ })).toBeVisible()
  await expect(photo.getByRole('row', { name: /Photos sent/ })).toContainText('Before selection: when photos are sent')
  await expect(photo.getByRole('row', { name: /Gallery closing soon/ })).toContainText('2 days before the gallery closes')
  await expect(photo.getByRole('row', { name: /Selection received/ })).toContainText('After submission: right away')
  await expect(photo.getByRole('row', { name: /Editing update/ })).toContainText('After submission: 7 days later')
  await expect(photo.getByRole('row', { name: new RegExp(delivery) })).toHaveCount(0)
  await expect(page.getByTestId('dt-studio-table')).toHaveCount(0)
  // Back to the projects.
  await page.getByRole('tab', { name: 'Projects' }).click()
  await expect(page).toHaveURL(/\/reminders\/photo-selection$/)
})

test('Team tab: "Team assigned" with On, Timing and Sending; edit, reset; the team messages are here too', async ({ page }) => {
  await login(page)
  const f = await features(page)
  test.skip(!f.defaultTemplates || !f.assignTeam, 'DEFAULT_TEMPLATES_ENABLED or ASSIGN_TEAM_ENABLED is off')
  await page.goto('/reminders/team')
  await page.getByRole('tab', { name: 'Templates' }).click()
  await expect(page).toHaveURL(/\/reminders\/team\?tab=templates$/)
  await expect(page.getByRole('heading', { name: 'Team templates' })).toBeVisible()
  const table = page.getByTestId('dt-studio-team-table')
  const row = table.getByRole('row', { name: /Team assigned/ })
  await expect(row).toContainText("you've been assigned as {role} for {event} on {event_date}. Customer: {name}, contact: {phone}")
  await expect(row).toContainText('When the team is assigned')
  await expect(table.locator('tbody tr')).toHaveCount(1)

  // Sending: Manual → Auto → Manual.
  await row.getByRole('button', { name: 'Team assigned: Manual. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Make Auto' }).click()
  await expect(row.getByRole('button', { name: 'Team assigned: Auto. Change' })).toBeVisible()
  await row.getByRole('button', { name: 'Team assigned: Auto. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Make Manual' }).click()
  await expect(row.getByRole('button', { name: 'Team assigned: Manual. Change' })).toBeVisible()

  // On / Off.
  const on = row.getByRole('checkbox', { name: 'Use Team assigned' })
  await expect(on).toBeChecked()
  await row.locator('.toggle').click()
  await expect(on).not.toBeChecked()
  await row.locator('.toggle').click()
  await expect(on).toBeChecked()

  // Edit: one timing, no day or time; the preview fills the team values.
  await row.getByRole('button', { name: 'Edit template Team assigned' }).click()
  const form = page.getByTestId('dt-form')
  await expect(form.getByLabel('Timing').locator('option')).toHaveText(['When the team is assigned'])
  await expect(form.getByLabel('Days')).toHaveCount(0)
  await expect(form.getByLabel('Hour')).toHaveCount(0)
  await expect(form.getByTestId('dt-preview')).toContainText("Hi Suresh, you've been assigned as Photographer for Wedding")
  await form.getByLabel(/^Message/).fill(`Hi {member_name}, you are our {role} for {event}. ${tag} – {studio}`)
  await page.getByRole('button', { name: 'Save template' }).click()
  await expect(row).toContainText('Edited')
  await expect(row).toContainText(tag)
  await row.getByRole('button', { name: 'Reset Team assigned to default' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to default' }).click()
  await expect(row).toContainText('Wedmanage default')
  await expect(row).not.toContainText(tag)

  // The team messages' wording (customer, Captain, member) is on this tab too.
  await expect(page.getByTestId('team-templates-table').getByRole('row', { name: /Duty assigned – member/ })).toBeVisible()
  // And the bookings list is one tab away.
  await page.getByRole('tab', { name: 'Bookings' }).click()
  await expect(page).toHaveURL(/\/reminders\/team$/)
})

test('Assign team: the Captain and each member get "Team assigned" (Ready to send); an update messages only the new person; the Team tab lists them', async ({ page, context }) => {
  await login(page)
  const f = await features(page)
  test.skip(!f.defaultTemplates || !f.assignTeam, 'DEFAULT_TEMPLATES_ENABLED or ASSIGN_TEAM_ENABLED is off')
  const customer = `Kavya ${tag}`
  const stamp = String(Date.now()).slice(-5)
  const phones = { customer: `98410${stamp}`, captain: `98411${stamp}`, suresh: `98412${stamp}`, vijay: `98413${stamp}` }
  const label = (p: string) => `+91 ${p.slice(0, 5)} ${p.slice(5)}`
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 25 * 86_400_000))
  expect((await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: phones.customer, eventName: 'Wedding', eventDate: iso, orderPrice: 90000, advance: 10000 } })).status()).toBe(201)

  // Assign team is on Booking & Quotation → Booking (Reminders → Customer shows only reminders).
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await row.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const form = page.getByTestId('team-form')
  await form.getByLabel('Captain name').fill(`Karthik ${tag}`)
  await form.getByLabel('Phone').first().fill(phones.captain)
  await form.getByRole('button', { name: 'Add member' }).click()
  const m1 = form.getByRole('group', { name: 'Team member 1' })
  await m1.getByRole('combobox', { name: /^Category/ }).selectOption({ label: 'Traditional photographer' })
  await m1.getByLabel('Member name').fill('Suresh')
  await m1.getByLabel('Phone').fill(phones.suresh)
  await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click()

  // The customer's own message, and one "Team assigned" each for the Captain and Suresh (no "Duty assigned" ones).
  const sendTable = page.getByTestId('team-send-table')
  await expect(sendTable.locator('tbody tr')).toHaveCount(3)
  await expect(sendTable.locator('tbody tr').filter({ has: page.getByText(/^Customer · /) })).toContainText(`Your captain is Karthik ${tag}`)
  const cap = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Captain · /) })
  await expect(cap).toContainText(`Hi Karthik ${tag}, you've been assigned as Captain for Wedding`)
  await expect(cap).toContainText(`Customer: ${customer}, contact: ${label(phones.customer)}`)
  const sur = sendTable.locator('tbody tr').filter({ hasText: 'Suresh' })
  await expect(sur).toContainText("Hi Suresh, you've been assigned as Traditional photographer for Wedding")
  await expect(sur).toContainText('Ready to send')
  await expect(sendTable).not.toContainText("you're the Captain")
  await expect(sendTable).not.toContainText("you're assigned as")

  const [wa] = await Promise.all([context.waitForEvent('page'), sur.getByRole('button', { name: 'Send on WhatsApp to Suresh' }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  expect(decodeURIComponent(wa.url())).toContain("you've been assigned as Traditional photographer")
  await wa.close()
  await expect(sur).toContainText('Sent')
  await page.getByRole('button', { name: 'Done' }).click()

  // Update: Vijay added; only Vijay gets one (the Captain and Suresh are unchanged).
  await row.getByRole('button', { name: `View assigned team for ${customer}` }).click()
  await form.getByRole('button', { name: 'Add member' }).click()
  const m2 = form.getByRole('group', { name: 'Team member 2' })
  await m2.getByRole('combobox', { name: /^Category/ }).selectOption({ label: 'Candid photographer' })
  await m2.getByLabel('Member name').fill('Vijay')
  await m2.getByLabel('Phone').fill(phones.vijay)
  await page.getByRole('button', { name: 'Update' }).click()
  await expect(sendTable.locator('tbody tr')).toHaveCount(1)
  await expect(sendTable).toContainText("Hi Vijay, you've been assigned as Candid photographer")
  await page.getByRole('button', { name: 'Done' }).click()

  // Reminders → Team: the booking's messages list them, Suresh's as Sent.
  await page.goto('/reminders/team')
  await page.getByLabel('Search name or phone').fill(customer)
  await page.getByTestId('team-reminders-table').getByRole('button', { name: `Team reminders for ${customer}` }).click()
  const list = page.getByRole('dialog', { name: new RegExp(`Team reminders · ${customer}`) }).getByTestId('team-messages-table')
  await expect(list.locator('tbody tr')).toHaveCount(4)
  await expect(list.locator('tbody tr').filter({ hasText: 'Suresh' })).toContainText('Sent')
  await expect(list.locator('tbody tr').filter({ hasText: 'Vijay' })).toContainText('Ready to send')
  await expect(list.locator('tbody tr').filter({ has: page.getByText(/^Captain · /) })).toContainText("you've been assigned as Captain")
})

const headersOf = async (page: Page, testId: string) => (await page.getByTestId(testId).locator('thead th').allTextContents()).map((h) => h.trim())

test('Customer tab: only who, the event and when, with Reminders; Add reminder picks a booking and opens its form; the Booking tab keeps its own columns without Reminders', async ({ page, context }) => {
  await login(page)
  const f = await features(page)
  // The booking it looks for is made by the "Assign team" test above, which only runs with both switches on.
  test.skip(!f.defaultTemplates || !f.assignTeam, 'DEFAULT_TEMPLATES_ENABLED or ASSIGN_TEAM_ENABLED is off')
  const customer = `Kavya ${tag}`
  await page.goto('/reminders/customers')
  await expect(page.getByRole('button', { name: 'Add booking' })).toHaveCount(0)
  await expect(page.getByLabel('Status', { exact: true })).toHaveCount(0)
  await page.getByLabel('Search name or phone').fill(customer)
  await expect(page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })).toBeVisible()
  expect(await headersOf(page, 'bookings-table')).toEqual(['S.No', 'Date', 'Name', 'Event', 'Event Date', 'Reminders'])

  // Add reminder → choose the booking → its Reminders popup with the form open (to the customer).
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const pick = page.getByRole('dialog', { name: 'Add reminder · choose a booking' })
  await pick.getByLabel('Search name or phone').fill(customer)
  await pick.getByRole('button', { name: `Choose ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: `Reminders · ${customer}` })
  const rform = dialog.getByTestId('reminder-form')
  await expect(rform).toBeVisible()
  await expect(dialog.getByLabel('Send to')).toHaveCount(0)
  await rform.getByLabel(/^Message/).fill(`Hi {name}, see you soon. ${tag}`)
  await rform.getByText('Send now', { exact: true }).click()
  const [wa] = await Promise.all([context.waitForEvent('page'), rform.getByRole('button', { name: 'Send now' }).click()])
  await wa.close()
  await expect(dialog.getByTestId('reminders-table')).toContainText(`see you soon. ${tag}`)
  await page.keyboard.press('Escape')

  // Booking & Quotation → Booking: everything it had, but no Reminders column.
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  await expect(page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })).toBeVisible()
  const headers = await headersOf(page, 'bookings-table')
  expect(headers).toEqual(expect.arrayContaining(['Status', 'Due', 'Order Price', 'Invoice', 'Edit', 'Delete', ...(f.assignTeam ? ['Team'] : [])]))
  expect(headers).not.toContain('Reminders')
  await expect(page.getByRole('button', { name: 'Add booking' }).first()).toBeVisible()
})

test('Team tab: only who, the event and when, with Reminders; Add reminder sends a one-off to a team member, or schedules one that can be cancelled', async ({ page, context }) => {
  await login(page)
  const f = await features(page)
  test.skip(!f.assignTeam, 'ASSIGN_TEAM_ENABLED is off')
  const customer = `Kavya ${tag}`
  await page.goto('/reminders/team')
  await page.getByLabel('Search name or phone').fill(customer)
  await expect(page.getByTestId('team-reminders-table').getByRole('row', { name: new RegExp(customer) })).toBeVisible()
  expect(await headersOf(page, 'team-reminders-table')).toEqual(['S.No', 'Name', 'Event', 'Event Date', 'Reminders'])

  // Add reminder → a booking without a team can't be chosen; this one can.
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const pick = page.getByRole('dialog', { name: 'Add reminder · choose a booking' })
  await pick.getByLabel('Search name or phone').fill(customer)
  await pick.getByRole('button', { name: `Choose ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Team reminders · ${customer}`) })
  const form = dialog.getByTestId('team-reminder-form')
  await form.getByLabel('Send to').selectOption({ label: 'Traditional photographer · Suresh' })
  await form.getByLabel(/^Message/).fill(`Hi {member_name}, please reach by 6 AM as {role}. ${tag}`)
  await expect(form.getByTestId('dt-preview')).toContainText('Hi Suresh, please reach by 6 AM as Photographer')
  await form.getByRole('button', { name: 'Add reminder' }).click()
  const list = dialog.getByTestId('team-messages-table')
  const now = list.locator('tbody tr').filter({ hasText: `please reach by 6 AM as Traditional photographer. ${tag}` })
  await expect(now).toContainText('Ready to send')
  const [wa] = await Promise.all([context.waitForEvent('page'), now.getByRole('button', { name: 'Send on WhatsApp to Suresh' }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  expect(decodeURIComponent(wa.url())).toContain(`Hi Suresh, please reach by 6 AM as Traditional photographer. ${tag}`)
  await wa.close()
  await expect(now).toContainText('Sent')

  // Scheduled for tomorrow, to the Captain; then cancelled.
  await dialog.getByRole('button', { name: 'Add reminder' }).click()
  const later = dialog.getByTestId('team-reminder-form')
  await later.getByLabel(/^Message/).fill(`Hi {member_name}, tomorrow's plan. ${tag}`)
  await later.getByText('Schedule', { exact: true }).click()
  await later.locator('#tmr-date').fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 86_400_000)))
  await later.getByLabel('Hour').selectOption('9')
  await later.getByLabel('Minute').selectOption('0')
  await later.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true }).click()
  await later.getByRole('button', { name: 'Schedule reminder' }).click()
  const scheduled = list.locator('tbody tr').filter({ hasText: `tomorrow's plan. ${tag}` })
  await expect(scheduled).toContainText('Scheduled')
  await expect(scheduled).toContainText(`Karthik ${tag}`)
  await scheduled.getByRole('button', { name: `Cancel reminder to Karthik ${tag}` }).click()
  await expect(scheduled).toHaveCount(0)
})

test('Photo Selection tab: Projects keep only what identifies the project, with Reminder; Add reminder picks a project (photos sent) and opens its Reminder', async ({ page }) => {
  await login(page)
  await page.goto('/reminders/photo-selection')
  await expect(page.getByRole('heading', { name: 'Selection reminders', exact: true })).toBeVisible()
  if (await page.getByTestId('selection-reminders-table').count()) {
    expect(await headersOf(page, 'selection-reminders-table')).toEqual(['S.No', 'Name', 'Event', 'Status', 'Last reminded', 'Reminder'])
  }
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const pick = page.getByRole('dialog', { name: 'Add reminder · choose a project' })
  await expect(pick.getByTestId('pick-table').or(pick.getByText('No projects yet.'))).toBeVisible()
  const choose = pick.getByRole('button', { name: /^Choose / })
  if (await choose.count()) {
    await choose.first().click()
    await expect(page.getByRole('dialog', { name: /^Reminder · / }).getByTestId('reminder-form')).toBeVisible()
  }
})

test('clean up the admin template', async ({ browser }) => {
  test.skip(!deliveryId, 'nothing to clean up')
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await login(page, ADMIN.email, ADMIN.password)
  expect((await page.request.delete(`/api/v1/admin/default-templates/${deliveryId}`)).status()).toBe(200)
  await ctx.close()
})
