import { expect, test } from '@playwright/test'
import { login, openNavGroup, uniqueTag } from './helpers'

// Assign team starts from the linked quotation; the Captain may also be a member; editing a booking's advance
// makes a new invoice version; Gallery Banner is out of the sidebar. WA_SHOTS=<folder> keeps screenshots.
// Needs SHARED_CATEGORIES_ENABLED, ASSIGN_TEAM_ENABLED and CUSTOMER_QUOTATIONS_ENABLED for the team test.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const tag = uniqueTag()
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

test('Assign team opens with the quotation’s rows, numbered; the Captain can be one of them', async ({ page }) => {
  await login(page)
  const features = (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
  test.skip(!(features.sharedCategories && features.assignTeam && features.customerQuotations), 'The switches for this are off')
  const customer = `Anu ${tag}`
  const booking = await (await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98404 11111', eventName: 'Wedding', eventDate: iso(30), orderPrice: 100000, advance: 0 } })).json()
  // A service that is neither photography nor videography gets "<name> operator".
  const drone = await page.request.post('/api/v1/categories', { data: { serviceName: 'Drone' } })
  expect([201, 409]).toContain(drone.status())
  const quotation = await page.request.post('/api/v1/customer-quotations', {
    data: {
      customerName: customer,
      phone: '98404 11111',
      event: 'Wedding',
      eventDate: iso(30),
      location: 'Madurai',
      title: 'Wedding package',
      price: 100000,
      descriptions: [
        { label: 'Traditional photography', quantity: 2 },
        { label: 'Traditional videography', quantity: 1 },
        { label: 'Candid photography', quantity: 2 },
        { label: 'Drone', quantity: 1 },
      ],
      items: [{ label: 'Album' }],
    },
  })
  expect(quotation.status(), await quotation.text()).toBe(201)
  const linked = await page.request.post(`/api/v1/customer-quotations/${(await quotation.json()).id}/link`, { data: { bookingId: booking.id } })
  expect(linked.ok()).toBe(true)

  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  await page.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer}`) })
  const form = dialog.getByTestId('team-form')
  const rows = form.getByRole('group', { name: /^Team member \d+$/ })
  await expect(rows).toHaveCount(6)
  await expect(rows.locator('select option:checked')).toHaveText(['Traditional photographer 1', 'Traditional photographer 2', 'Traditional videographer', 'Candid photographer 1', 'Candid photographer 2', 'Drone operator'])
  await expect(rows.nth(0).getByLabel('Member name')).toHaveValue('')
  await expect(rows.nth(0).getByLabel('Phone')).toHaveValue('')
  if (shots) await page.screenshot({ path: `${shots}/team-autofill.png`, fullPage: true })

  await form.getByLabel('Captain name').fill('Karthik')
  await form.getByLabel('Phone').first().fill('98404 22222')
  await rows.nth(0).getByLabel('Member name').fill('Karthik')
  await rows.nth(0).getByLabel('Phone').fill('98404 22222')
  await rows.nth(1).getByLabel('Member name').fill('Suresh')
  await rows.nth(1).getByLabel('Phone').fill('98404 33333')
  await dialog.getByRole('button', { name: 'Assign' }).click()
  const sendTable = page.getByTestId('team-send-table')
  // Customer, Captain and Suresh: no second message to the Captain's number.
  await expect(sendTable.locator('tbody tr')).toHaveCount(3)
})

test('a service typed into a quotation (TV ×2) fills Assign team as "TV operator" and joins the Category list', async ({ page }) => {
  await login(page)
  const features = (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
  test.skip(!(features.sharedCategories && features.assignTeam && features.customerQuotations), 'The switches for this are off')
  const customer = `Akil ${tag}`
  const service = `TV ${tag}`
  const booking = await (await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98404 55555', eventName: 'Wedding', eventDate: iso(30), orderPrice: 200000, advance: 0 } })).json()
  // Typed into the Description box, never picked from Category or added as a category.
  const quotation = await page.request.post('/api/v1/customer-quotations', {
    data: { customerName: customer, phone: '98404 55555', event: 'Wedding', eventDate: iso(30), location: 'Madurai', title: 'Wedding package', price: 200000, descriptions: [{ label: 'Traditional photography', quantity: 1 }, { label: service, quantity: 2 }] },
  })
  expect(quotation.status(), await quotation.text()).toBe(201)
  expect((await page.request.post(`/api/v1/customer-quotations/${(await quotation.json()).id}/link`, { data: { bookingId: booking.id } })).ok()).toBe(true)

  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  await page.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const rows = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer}`) }).getByTestId('team-form').getByRole('group', { name: /^Team member \d+$/ })
  await expect(rows).toHaveCount(3)
  await expect(rows.locator('select option:checked')).toHaveText(['Traditional photographer', `${service} operator 1`, `${service} operator 2`])
  await page.keyboard.press('Escape')

  // The quotation form's Category dropdown now offers it, like any other service.
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await expect(page.getByRole('combobox', { name: 'Category 1' }).locator('option', { hasText: service })).toHaveCount(1)
})

test('editing the advance makes a new invoice; the dialog shows the latest and keeps the earlier one', async ({ page }) => {
  await login(page)
  const customer = `Bala ${tag}`
  const details = { customerName: customer, phone: '98404 44444', eventName: 'Wedding', eventDate: iso(40), orderPrice: 100000, advance: 10000 }
  const booking = await (await page.request.post('/api/v1/bookings', { data: details })).json()
  const first = await (
    await page.request.post('/api/v1/booking-invoices', {
      data: { bookingId: booking.id, issueDate: iso(0), dueDate: iso(15), placeOfSupply: '33', description: 'Wedding photography', amount: 100000, gstRate: 18, priceIncludesGst: true, received: 10000 },
    })
  ).json()

  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  await page.getByRole('button', { name: `Edit booking for ${customer}` }).click()
  const edit = page.getByRole('dialog', { name: 'Edit booking' })
  await edit.getByLabel(/^Advance/).fill('25000')
  await edit.getByRole('button', { name: /Save booking/ }).click()
  await expect(page.getByText(/Booking saved · new invoice INV-/)).toBeVisible()

  const view = page.getByTestId('bookings-table').getByRole('button', { name: new RegExp(`^View invoice .* for ${customer}$`) })
  await expect(view).not.toHaveAccessibleName(new RegExp(first.number))
  await view.click()
  const dialog = page.getByRole('dialog', { name: /^Invoice INV-/ })
  const versions = dialog.getByLabel('Invoice versions for this booking')
  await expect(versions.locator('option')).toHaveCount(2)
  await expect(versions.locator('option:checked')).toContainText('(latest)')
  await expect(dialog.getByText('₹75,000').first()).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/invoice-versions.png` })

  await versions.selectOption(first.id)
  const old = page.getByRole('dialog', { name: `Invoice ${first.number}` })
  await expect(old.getByText(/An earlier version, kept as it was/)).toBeVisible()
  await expect(old.getByRole('button', { name: 'Record payment' })).toHaveCount(0)
  // Sending from the earlier version sends the latest.
  await old.getByRole('button', { name: 'WhatsApp' }).click()
  const send = page.getByRole('dialog', { name: /^Send INV-.* on WhatsApp\?$/ })
  await expect(send).toBeVisible()
  await expect(send).not.toHaveAccessibleName(new RegExp(first.number))
})

test('Gallery Banner is not in the sidebar; its page still opens', async ({ page }) => {
  await login(page)
  const sidebar = page.locator('aside.sidebar')
  await openNavGroup(page, 'Business')
  await expect(sidebar.getByRole('link', { name: 'Billing' })).toBeVisible()
  await expect(sidebar.getByText('Gallery Banner')).toHaveCount(0)
  if (shots) await page.screenshot({ path: `${shots}/sidebar.png` })
  await page.goto('/gallery-banner')
  await expect(page.getByRole('heading', { name: /Gallery .*Banners/i }).first()).toBeVisible()
})
