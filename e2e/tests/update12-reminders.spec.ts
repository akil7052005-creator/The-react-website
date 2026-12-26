import { expect, test, type Page } from '@playwright/test'
import { closeNewInvoicePopup, login, openNavGroup, uniqueTag } from './helpers'

// Reminders: the sidebar group, bookings (payments → Due/Status), booking reminders from a template
// (scheduled, and Send now through the studio's WhatsApp), staff duty reminders, templates, and the
// Photo Selection Reminder button (after Upload & Download, only once the photos are sent).

test.describe.configure({ mode: 'serial' })

const tag = uniqueTag()
const customer = `Priya ${tag}`
const iso = (days: number) => new Date(Date.now() + days * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10)
const desktop = (page: Page) => (page.viewportSize()?.width ?? 1366) > 1024

/** "Send now" opens WhatsApp in a new tab: answer it locally instead of going to WhatsApp. */
async function stubWhatsApp(page: Page) {
  await page.context().route(/https:\/\/(api\.whatsapp\.com|wa\.me)\/.*/, (r) => r.fulfill({ contentType: 'text/html', body: '<title>WhatsApp</title>' }))
}

/**
 * With the default templates on, reminders work the newer way (a booking gets its template reminders by itself, each audience
 * has its own Templates screen, "Team assigned" replaces duty messages): update17-default-templates and
 * update31-reminders-by-audience check that. This file checks the way it works with them off.
 */
const templatesOn = async (page: Page) => (await (await page.request.get('/api/v1/auth/me')).json()).features?.defaultTemplates === true

test('sidebar group; booking with payments; a template reminder scheduled and one sent now', async ({ page }) => {
  await login(page)
  // With the default templates on, a new booking gets its template reminders by itself (7 of them) and the form opens on the
  // booking confirmation: that behaviour is checked by update17-default-templates and update31-reminders-by-audience.
  test.skip(await templatesOn(page), 'DEFAULT_TEMPLATES_ENABLED is on')
  await stubWhatsApp(page)

  if (desktop(page)) {
    // Reminders under Business, right after Expenses; it opens on its Customer tab.
    await openNavGroup(page, 'Business')
    await expect(page.locator('aside.sidebar').getByRole('link', { name: /Reminders$/ })).toBeVisible()
    const labels = await page.locator('#nav-group-business .nav-link > span').allInnerTexts()
    expect(labels.slice(labels.indexOf('Billing'), labels.indexOf('Billing') + 3)).toEqual(['Billing', 'Expenses', 'Reminders'])
    await page.locator('aside.sidebar').getByRole('link', { name: /Reminders$/ }).click()
    await expect(page).toHaveURL(/\/reminders\/customers$/)
    await expect(page.getByRole('tab', { name: 'Customer' })).toHaveAttribute('aria-selected', 'true')
  } else {
    await page.goto('/reminders/customers')
  }
  await expect(page.getByRole('heading', { name: 'Customer reminders' })).toBeVisible()
  // Reminders → Customer is for reminders only: bookings are added on Booking & Quotation → Booking.
  await expect(page.getByRole('button', { name: 'Add booking' })).toHaveCount(0)
  await page.goto('/booking-quotation/booking')

  // Add booking.
  await page.getByRole('button', { name: 'Add booking' }).first().click()
  const form = page.getByTestId('booking-form')
  await form.getByLabel(/Customer name/).fill(customer)
  await form.getByLabel(/Customer phone/).fill('98401 23456')
  await form.getByLabel(/Event name/).fill('Wedding')
  await form.getByLabel(/Event date/).fill(iso(20))
  await form.getByLabel(/Order price/).fill('120000')
  await form.getByLabel(/Advance paid/).fill('75000')
  await page.getByRole('dialog').getByRole('button', { name: /Add booking$/ }).click()
  await expect(page.getByText(`Booking added for ${customer}`)).toBeVisible()
  await closeNewInvoicePopup(page)

  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toContainText('Partly paid')
  await expect(row).toContainText('₹45,000')
  await expect(row).toContainText('₹1,20,000')

  // Record a payment: Due and Status update.
  await row.getByRole('button', { name: `Edit booking for ${customer}` }).click()
  await page.getByLabel('Amount (₹)').fill('20000')
  await page.getByRole('button', { name: 'Record payment' }).click()
  await expect(page.getByTestId('booking-due')).toHaveText('₹25,000')
  await page.keyboard.press('Escape')
  await expect(row).toContainText('₹25,000')

  // Reminders (on Reminders → Customer, which shows only who, the event and when): the default template, filled with the booking's values.
  await expect(row.getByRole('button', { name: `Reminders for ${customer}` })).toHaveCount(0)
  await page.goto(`/reminders/customers?search=${encodeURIComponent(customer)}`)
  const rrow = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await expect(rrow).not.toContainText('₹25,000')
  await expect(rrow.getByRole('button', { name: `Edit booking for ${customer}` })).toHaveCount(0)
  await rrow.getByRole('button', { name: `Reminders for ${customer}` }).click()
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const rform = page.getByTestId('reminder-form')
  await expect(rform.getByLabel('Template')).toHaveValue(/[0-9a-f-]{36}/)
  // The first template differs with the default templates on (booking confirmation) and off (balance reminder): both greet the customer and carry the balance.
  await expect(rform.getByTestId('message-preview')).toContainText(`Hi ${customer}, `)
  await expect(rform.getByTestId('message-preview')).toContainText('₹25,000')
  // 12-hour time: Hour : Minute and AM / PM. A time already past today is refused.
  await expect(rform.getByLabel('Hour')).toBeVisible()
  await rform.locator('#rmf-date').fill(iso(0))
  await rform.getByLabel('Hour').selectOption('12')
  await rform.getByLabel('Minute').selectOption('0')
  await rform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true }).click()
  await rform.getByRole('button', { name: 'Add reminder' }).click()
  await expect(rform.getByText('Pick a time later than now')).toBeVisible()
  // 3:30 PM tomorrow: saved as 15:30 India time, shown as 3:30 PM.
  await rform.locator('#rmf-date').fill(iso(1))
  await rform.getByLabel('Hour').selectOption('3')
  await rform.getByLabel('Minute').selectOption('30')
  await rform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'PM', exact: true }).click()
  await expect(rform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'PM', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await rform.getByRole('button', { name: 'Add reminder' }).click()
  await expect(page.getByText(/Reminder scheduled for .* at 3:30 PM/)).toBeVisible()
  const reminders = page.getByTestId('reminders-table').locator('tbody tr')
  await expect(reminders).toHaveCount(1)
  await expect(reminders.first()).toContainText('Scheduled')
  await expect(reminders.first()).toContainText('₹25,000')
  await expect(reminders.first()).toContainText('3:30 PM')
  // Edit shows the saved time back as 3 : 30 PM.
  await reminders.first().getByRole('button', { name: /^Edit reminder/ }).click()
  const eform = page.getByTestId('reminder-form')
  await expect(eform.getByLabel('Hour')).toHaveValue('3')
  await expect(eform.getByLabel('Minute')).toHaveValue('30')
  await expect(eform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'PM', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await eform.getByRole('button', { name: 'Cancel' }).click()

  // Send now: opens WhatsApp with the message and shows Sent.
  await page.getByRole('button', { name: 'Add reminder' }).click()
  await page.getByText('Send now', { exact: true }).click()
  const popup = page.waitForEvent('popup')
  await page.getByTestId('reminder-form').getByRole('button', { name: 'Send now' }).click()
  const wa = await popup
  await wa.waitForURL(/api\.whatsapp\.com\/send/)
  expect(decodeURIComponent(wa.url())).toContain(`Hi ${customer}, your balance of ₹25,000`)
  await wa.close()
  await expect(reminders).toHaveCount(2)
  await expect(reminders.nth(0)).toContainText('Sent')
})

test('templates: add with placeholder buttons and live preview; a duplicate name is refused', async ({ page }) => {
  await login(page)
  // The default templates have their own Templates screens (update17-default-templates, update31-reminders-by-audience).
  test.skip(await templatesOn(page), 'DEFAULT_TEMPLATES_ENABLED is on')
  await page.goto('/reminders/customers?tab=templates')
  const table = page.getByTestId('templates-table')
  await expect(table).toContainText('Payment due')
  // Photo selection templates are on the Photo Selection tab (checked at the end).
  await expect(table).not.toContainText('Selection pending')
  await expect(table.getByText('Ready').first()).toBeVisible()

  await page.getByRole('button', { name: 'Add template' }).click()
  const form = page.getByTestId('template-form')
  await form.getByLabel(/Template name/).fill(`Thanks ${tag}`)
  await form.getByLabel(/^Message/).fill('Thank you ')
  await form.getByRole('button', { name: 'Insert Customer name' }).click()
  await expect(form.getByTestId('message-preview')).toHaveText('Thank you Priya')
  await page.getByRole('button', { name: 'Save template' }).click()
  await expect(table).toContainText(`Thanks ${tag}`)

  await page.getByRole('button', { name: 'Add template' }).click()
  await page.getByTestId('template-form').getByLabel(/Template name/).fill('payment due')
  await page.getByTestId('template-form').getByLabel(/^Message/).fill('Hi')
  await page.getByRole('button', { name: 'Save template' }).click()
  await expect(page.getByText('A template with this name already exists').first()).toBeVisible()

  await page.goto('/reminders/photo-selection?tab=templates')
  await expect(page.getByTestId('templates-table')).toContainText('Selection pending')
  await expect(page.getByTestId('templates-table')).not.toContainText('Payment due')
})

test('staff: add staff, then a duty reminder for a booked event', async ({ page }) => {
  await login(page)
  test.skip(await templatesOn(page), 'DEFAULT_TEMPLATES_ENABLED is on')
  await page.goto('/reminders/staff')
  await page.getByRole('button', { name: 'Add staff' }).first().click()
  const form = page.getByTestId('staff-form')
  await form.getByLabel(/Staff name/).fill(`Arun ${tag}`)
  await form.getByLabel(/Phone/).fill('98401 65432')
  await form.getByLabel(/Role/).selectOption('VIDEOGRAPHER')
  await page.getByRole('dialog').getByRole('button', { name: /Add staff$/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByLabel('Search name or phone').fill(`Arun ${tag}`)
  const row = page.getByTestId('staff-table').getByRole('row', { name: new RegExp(`Arun ${tag}`) })
  await expect(row).toContainText('Videographer')

  await row.getByRole('button', { name: `Reminders for Arun ${tag}` }).click()
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const rform = page.getByTestId('reminder-form')
  const eventValue = await rform.getByLabel('Event', { exact: true }).locator('option', { hasText: customer }).first().getAttribute('value')
  await rform.getByLabel('Event', { exact: true }).selectOption(eventValue!)
  await rform.getByLabel('Venue', { exact: true }).fill('Sri Mahal')
  await rform.getByLabel('Report time', { exact: true }).fill('7:30 AM')
  await expect(rform.getByTestId('message-preview')).toContainText(`Hi Arun ${tag}, you have Wedding duty on`)
  await expect(rform.getByTestId('message-preview')).toContainText('at Sri Mahal. Please report by 7:30 AM.')
  await rform.getByRole('button', { name: 'Add reminder' }).click()
  await expect(page.getByTestId('reminders-table').locator('tbody tr')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(row).toContainText('Wedding') // upcoming duty
})

test('Photo Selection: Reminder after Upload & Download, only once the photos are sent', async ({ page }) => {
  await login(page)
  test.skip(await templatesOn(page), 'DEFAULT_TEMPLATES_ENABLED is on')
  const name = `Divya ${tag}`
  const client = await (await page.request.post('/api/v1/clients', { data: { name, phone: '98401 11122', city: 'Chennai' } })).json()
  const event = await (await page.request.post('/api/v1/events', { data: { clientId: client.id, title: 'Reception', type: 'RECEPTION', date: iso(5), venue: 'Hall', city: 'Chennai' } })).json()
  const sel = await (await page.request.post('/api/v1/selections', { data: { eventId: event.id, quota: 5, deadline: iso(15) } })).json()

  await page.goto(`/photo-selection?search=${encodeURIComponent(name)}`)
  if (desktop(page)) {
    const actions = page.getByTestId('selections-table').getByRole('row', { name: new RegExp(name) }).locator('.pl-actions')
    await expect(actions.locator('.pl-act')).toHaveText([/Upload & Download/, /Reminder/, /Manage/, /Delete/])
    const btn = actions.getByRole('button', { name: /^Reminder for/ })
    await expect(btn).toHaveAttribute('aria-disabled', 'true')
    await expect(btn).toHaveAttribute('title', 'Send the photos first')
  }

  // Shared with the customer: the Reminder opens.
  await page.request.post(`/api/v1/selections/${sel.id}/mark-shared`)
  await page.reload()
  if (desktop(page)) {
    await page.getByTestId('selections-table').getByRole('button', { name: `Reminder for Reception` }).click()
  } else {
    await page.getByRole('button', { name: 'More actions for Reception' }).first().click()
    await page.getByRole('button', { name: 'Reminder' }).click()
  }
  const form = page.getByTestId('reminder-form')
  await expect(form.getByTestId('message-preview')).toContainText(`Hi ${name}, your Reception photos are waiting!`)
  await form.getByText('Auto-repeat until photos are selected').click()
  await form.getByRole('button', { name: 'Add reminder' }).click()
  await expect(page.getByText('3 reminders scheduled')).toBeVisible()
  await expect(page.getByTestId('reminders-table').locator('tbody tr')).toHaveCount(3)
})

test('the Photo Selection studio default is off for an existing studio', async ({ page }) => {
  await login(page)
  test.skip(await templatesOn(page), 'DEFAULT_TEMPLATES_ENABLED is on')
  await page.goto('/photo-selection')
  const card = page.locator('.rm-auto-card')
  await expect(card).toBeVisible()
  await expect(card.getByRole('checkbox')).not.toBeChecked()
})
