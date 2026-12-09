import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { backfillBookingReminders } from '../src/default-templates/backfill-booking-reminders'
import { cleanupSelectionTemplates } from '../src/default-templates/cleanup-selection-templates'
import { backfillAllRoleNames, backfillRoleNames, removeCaptainServices } from '../src/shared-categories/backfill-role-names'
import { seedReference } from './seed/reference'

// Production seed: only the reference data the app needs (plans, WhatsApp templates, FAQs).
// It never creates studios, users or passwords, and is safe to run again (plans and templates are
// upserted; FAQs are only added when there are none).
async function main() {
  const prisma = new PrismaClient()
  try {
    await seedReference(prisma)
    // One-time category fix. A problem here is logged and never stops the app from starting.
    try {
      const changes = await backfillRoleNames(prisma)
      if (changes) {
        console.log(`Role-name backfill: ${changes.length} category row(s) changed.`)
        for (const c of changes) console.log(`Role-name backfill: ${c.action} ${c.from ?? '(none)'} -> ${c.to} (category ${c.categoryId})`)
      }
    } catch (e) {
      console.error('Role-name backfill failed:', e)
    }
    // The same for every service typed into a quotation, not only Drone ("TV" -> "TV operator"). Once; never stops the app.
    try {
      const changes = await backfillAllRoleNames(prisma)
      if (changes) {
        console.log(`Role-name backfill v2: ${changes.length} category row(s) changed.`)
        for (const c of changes) console.log(`Role-name backfill v2: ${c.action} ${c.from ?? '(none)'} -> ${c.to}${c.service ? ` for service "${c.service}"` : ''} (studio ${c.studioId}, category ${c.categoryId})`)
      }
    } catch (e) {
      console.error('Role-name backfill v2 failed:', e)
    }
    // Once: "Captain" is a role, not a service; a "Captain operator" category made by v2 is removed. Never stops the app.
    try {
      const removed = await removeCaptainServices(prisma)
      if (removed) {
        console.log(`Captain service clean-up: ${removed.length} category row(s) removed.`)
        for (const r of removed) console.log(`Captain service clean-up: removed ${r.name} (studio ${r.studioId}, category ${r.categoryId})`)
      }
    } catch (e) {
      console.error('Captain service clean-up failed:', e)
    }
    // One-time clean-up of the admin's Photo selection templates (names, copies, timings). Never stops the app.
    try {
      const fixed = await cleanupSelectionTemplates(prisma)
      if (fixed) {
        console.log(`Photo selection templates clean-up: ${fixed.length} change(s).`)
        for (const c of fixed) console.log(`Photo selection templates clean-up: ${c.action} ${c.from} -> ${c.to}`)
      }
    } catch (e) {
      console.error('Photo selection templates clean-up failed:', e)
    }
    // Once: every existing booking gets the reminders it is missing for the studio's Active Customer templates
    // (a time already past is made Overdue, not sent). Never stops the app.
    try {
      const done = await backfillBookingReminders(prisma)
      if (done) {
        console.log(`Booking reminders backfill: ${done.bookings} booking(s) checked, ${done.created} reminder(s) added (${done.overdue} overdue).`)
        for (const b of done.perBooking.slice(0, 100)) console.log(`Booking reminders backfill: ${b.customerName} (booking ${b.bookingId}) +${b.added} (${b.overdue} overdue), ${b.total} reminder(s) now`)
      }
    } catch (e) {
      console.error('Booking reminders backfill failed:', e)
    }
    const [plans, templates, faqs, users] = await Promise.all([
      prisma.plan.count(),
      prisma.whatsAppTemplate.count(),
      prisma.faq.count(),
      prisma.user.count(),
    ])
    console.log(`Reference data is up to date: ${plans} plans, ${templates} WhatsApp templates, ${faqs} FAQs.`)
    console.log(`No accounts were created (the database has ${users} user account(s)).`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
