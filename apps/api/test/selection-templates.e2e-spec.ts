import './dt-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DT_SEED, DT_SEED_FIRST_KEYS, reminderTemplateKey, toIstParts, todayIST } from '@weddyzone/shared'
import request from 'supertest'
import { cleanupSelectionTemplates, selectionTemplateKey, undoSelectionTemplateCleanup } from '../src/default-templates/cleanup-selection-templates'
import { DefaultTemplatesJobsService } from '../src/default-templates/default-templates-jobs.service'
import { ReminderSenderService } from '../src/reminders/reminder-sender.service'
import { restoreDtFlag } from './dt-flag'
import { createTestApp, isoDaysFromToday, pngBuffer, resetDb, signup, type SignedUp } from './helpers'

// The admin's Photo selection templates as they were on the live site (typo'd copies, event-date timings), the
// one-time clean-up that fixes them, and the selection triggers they now use: Before selection (photos sent, not
// submitted), After submission (a real submission by the customer) and After delivery.

const DAY = 86_400_000
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)

describe('Photo selection templates: clean-up and selection triggers', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jobs: DefaultTemplatesJobsService
  let sender: ReminderSenderService
  let A: SignedUp
  let B: SignedUp
  const ids: Record<string, string> = {}
  const pub = () => request(app.getHttpServer())
  const photoTemplates = () => prisma.defaultTemplate.findMany({ where: { type: 'PHOTO_SELECTION' }, orderBy: { createdAt: 'asc' } })
  const tpl = async (name: string, timingType: string, days: number, extra: Record<string, unknown> = {}) =>
    (ids[name] = (
      await prisma.defaultTemplate.create({ data: { type: 'PHOTO_SELECTION', name, nameKey: reminderTemplateKey(name), message: `Hi {name}, ${name.toLowerCase()} – {studio}`, timingType, days, defaultTime: '10:00', ...extra } })
    ).id)

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    jobs = app.get(DefaultTemplatesJobsService)
    sender = app.get(ReminderSenderService)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
    // As on the live site: set up before the new Photo selection defaults existed, so only the first eight are there.
    await prisma.platformSetting.create({ data: { key: 'default_templates', value: { autoSendingEnabled: true, autoSinceAt: new Date(Date.now() - DAY).toISOString(), seeded: DT_SEED_FIRST_KEYS } } })
    for (const s of DT_SEED.filter((x) => DT_SEED_FIRST_KEYS.includes(x.seedKey))) {
      const row = await prisma.defaultTemplate.create({ data: { seedKey: s.seedKey, type: s.type, name: s.name, nameKey: reminderTemplateKey(s.name), message: s.message, timingType: s.timingType, days: s.days, defaultTime: s.defaultTime, sendingMode: s.sendingMode } })
      ids[s.name] = row.id
    }
    // The admin's own, as listed on the live Photo selection tab.
    await tpl('2 SELECTION BENDING', 'AFTER_EVENT', 2)
    await tpl('3SELECTION BENDING', 'AFTER_EVENT', 3)
    await tpl('4SELCTION BENDING', 'AFTER_EVENT', 4)
    await tpl('5SELCETION BENDING', 'AFTER_EVENT', 5)
    await tpl('SELCTION COMPLETED', 'AFTER_EVENT', 1)
    await tpl('1 AFTER SELECTION', 'AFTER_EVENT', 10)
    await tpl('2 AFTER PHOTO SELECTION', 'AFTER_EVENT', 20)
    await tpl('03AFTER PHOTO SELECTION', 'BEFORE_EVENT', 40)
    await tpl('AFTER DELEIVERY', 'BEFORE_EVENT', 1)
    // Studio A changed the message of one copy and moved "03AFTER…" for itself; B changed the seeded one and a copy.
    await prisma.studioTemplateOverride.create({ data: { studioId: A.studioId, defaultTemplateId: ids['3SELECTION BENDING'], message: 'A: please pick your photos, {name}' } })
    await prisma.studioTemplateOverride.create({ data: { studioId: A.studioId, defaultTemplateId: ids['03AFTER PHOTO SELECTION'], timingType: 'BEFORE_EVENT', days: 40 } })
    await prisma.studioTemplateOverride.create({ data: { studioId: B.studioId, defaultTemplateId: ids['Selection pending'], message: 'B: pending, {name}' } })
    await prisma.studioTemplateOverride.create({ data: { studioId: B.studioId, defaultTemplateId: ids['2 SELECTION BENDING'], message: 'B: copy' } })
  })
  afterAll(async () => {
    restoreDtFlag()
    await app?.close()
  })

  it('names are read with their typos put right', () => {
    expect(['Selection pending', '2 SELECTION BENDING', '3SELECTION BENDING', '4SELCTION BENDING', '5SELCETION BENDING'].map(selectionTemplateKey)).toEqual(Array(5).fill('selectionpending'))
    expect(selectionTemplateKey('SELCTION COMPLETED')).toBe('selectioncompleted')
    expect(selectionTemplateKey('03AFTER PHOTO SELECTION')).toBe('afterphotoselection')
    expect(selectionTemplateKey('AFTER DELEIVERY')).toBe('afterdelivery')
  })

  describe('the one-time clean-up', () => {
    let manual: string
    let customerBefore: unknown

    it('leaves one clean, correctly timed list: no copies, no typos', async () => {
      // A reminder the studio made by hand from one of the copies.
      const sel = await selection(A)
      manual = (await prisma.reminder.create({ data: { studioId: A.studioId, type: 'PHOTO_SELECTION', refId: sel.id, selectionId: sel.id, body: 'Hand-made text', toName: 'Divya', phone: '+919840055555', sendAt: new Date(Date.now() + DAY), nextAttemptAt: new Date(Date.now() + DAY), defaultTemplateId: ids['4SELCTION BENDING'] } })).id
      customerBefore = await prisma.defaultTemplate.findMany({ where: { type: { not: 'PHOTO_SELECTION' } }, orderBy: { name: 'asc' } })

      const changes = await cleanupSelectionTemplates(prisma)
      expect(changes!.filter((c) => c.action === 'merged')).toHaveLength(4)
      const rows = await photoTemplates()
      expect(rows.map((r) => `${r.name} | ${r.timingType} ${r.days}`)).toEqual([
        'Selection pending | AFTER_SENT 3',
        'Selection completed | AFTER_SUBMITTED 0',
        'After selection 1 | AFTER_SUBMITTED 10',
        'After selection 2 | AFTER_SUBMITTED 20',
        'After selection 3 | AFTER_SUBMITTED 40',
        'After delivery | AFTER_DELIVERED 1',
      ])
      // Clean and distinct.
      expect(rows.some((r) => /bending|selction|selcetion|deleivery/i.test(r.name))).toBe(false)
      expect(new Set(rows.map((r) => r.nameKey)).size).toBe(rows.length)
      // The kept "Selection pending" is the seeded one; its message and the other templates' messages are unchanged.
      expect(rows[0].id).toBe(ids['Selection pending'])
      expect(rows[1].message).toBe('Hi {name}, selction completed – {studio}')
      // Customer and Staff templates are not touched.
      expect(await prisma.defaultTemplate.findMany({ where: { type: { not: 'PHOTO_SELECTION' } }, orderBy: { name: 'asc' } })).toEqual(customerBefore)
    })

    it('nothing a studio had is lost', async () => {
      const keep = ids['Selection pending']
      // A's own message on a copy moved to the kept one; B already had its own there, so that one stays.
      expect(await prisma.studioTemplateOverride.findUnique({ where: { studioId_defaultTemplateId: { studioId: A.studioId, defaultTemplateId: keep } } })).toMatchObject({ message: 'A: please pick your photos, {name}' })
      expect(await prisma.studioTemplateOverride.findUnique({ where: { studioId_defaultTemplateId: { studioId: B.studioId, defaultTemplateId: keep } } })).toMatchObject({ message: 'B: pending, {name}' })
      // A's own "40 days before the event" follows the fixed timing now.
      expect(await prisma.studioTemplateOverride.findFirst({ where: { studioId: A.studioId, defaultTemplateId: ids['03AFTER PHOTO SELECTION'] } })).toMatchObject({ timingType: null, days: null })
      // The hand-made reminder keeps its text and points at the kept template.
      expect(await prisma.reminder.findUnique({ where: { id: manual } })).toMatchObject({ body: 'Hand-made text', defaultTemplateId: keep, status: 'SCHEDULED' })
    })

    it('runs once; the new defaults are not added next to the admin’s own equivalents', async () => {
      expect(await cleanupSelectionTemplates(prisma)).toBeNull()
      await jobs.run()
      const names = (await photoTemplates()).map((r) => r.name)
      expect(names).toEqual(expect.arrayContaining(['Photos sent', 'Gallery closing soon']))
      expect(names).not.toContain('Selection received')
      expect(names).not.toContain('Editing update')
    })

    it('can be undone, every row as it was', async () => {
      const snapshot = await prisma.defaultTemplate.findMany({ where: { type: 'PHOTO_SELECTION' } })
      expect(await undoSelectionTemplateCleanup(prisma)).toBe(true)
      const back = (await photoTemplates()).map((r) => `${r.name} | ${r.timingType} ${r.days}`)
      expect(back).toEqual(
        expect.arrayContaining(['Selection pending | BOOKING_DAY 0', '2 SELECTION BENDING | AFTER_EVENT 2', '03AFTER PHOTO SELECTION | BEFORE_EVENT 40', 'AFTER DELEIVERY | BEFORE_EVENT 1', 'SELCTION COMPLETED | AFTER_EVENT 1']),
      )
      expect(await prisma.studioTemplateOverride.findUnique({ where: { studioId_defaultTemplateId: { studioId: B.studioId, defaultTemplateId: ids['2 SELECTION BENDING'] } } })).toMatchObject({ message: 'B: copy' })
      expect(await prisma.reminder.findUnique({ where: { id: manual } })).toMatchObject({ defaultTemplateId: ids['4SELCTION BENDING'] })
      // And applied again for the rest of these tests.
      expect(snapshot.length).toBeGreaterThan(0)
      expect((await cleanupSelectionTemplates(prisma))!.length).toBeGreaterThan(0)
      await prisma.reminder.delete({ where: { id: manual } })
    })
  })

  /** A customer, an event two months away and a selection closing in 20 days. */
  async function selection(who: SignedUp) {
    const client = (await who.agent.post('/api/v1/clients').send({ name: 'Divya', phone: `98400 5${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`, city: 'Chennai' }).expect(201)).body
    const event = (await who.agent.post('/api/v1/events').send({ clientId: client.id, title: 'Wedding', type: 'WEDDING', date: isoDaysFromToday(60), venue: 'Hall', city: 'Chennai' }).expect(201)).body
    return (await who.agent.post('/api/v1/selections').send({ eventId: event.id, quota: 2, deadline: isoDaysFromToday(20) }).expect(201)).body as { id: string; publicToken: string }
  }

  describe('the triggers, with a real selection', () => {
    const auto = async (selectionId: string) =>
      (await prisma.reminder.findMany({ where: { selectionId, source: 'auto' }, include: { defaultTemplate: true }, orderBy: { createdAt: 'asc' } })).map((r) => ({ name: r.defaultTemplate?.name, at: toIstParts(r.sendAt), status: r.status, id: r.id }))
    let s: { id: string; publicToken: string }

    beforeAll(async () => {
      // The admin switches the fixed templates to Auto.
      await prisma.defaultTemplate.updateMany({ where: { type: 'PHOTO_SELECTION', name: { in: ['Selection pending', 'Selection completed', 'After selection 1', 'After delivery'] } }, data: { sendingMode: 'AUTO' } })
      s = await selection(A)
      await A.agent.post(`/api/v1/selections/${s.id}/photos`).attach('file', pngBuffer(40, 64), 'IMG_1.png').expect(201)
    })

    it('Before selection waits for the photos, and follows them, not the event date', async () => {
      await jobs.run()
      expect(await auto(s.id)).toEqual([])
      await A.agent.post(`/api/v1/selections/${s.id}/mark-shared`).expect(200)
      await jobs.run()
      const pending = (await auto(s.id)).find((r) => r.name === 'Selection pending')!
      // 3 days after the photos were sent (the event is 60 days away).
      expect(pending.at).toEqual({ date: addDays(todayIST(), 3), time: '10:00' })
      // Made once.
      await jobs.run()
      expect((await auto(s.id)).filter((r) => r.name === 'Selection pending')).toHaveLength(1)
    })

    it('After submission is made the moment the customer submits, and queued to send right away', async () => {
      expect((await auto(s.id)).some((r) => r.name === 'Selection completed')).toBe(false)
      // The customer picks a photo and submits, on the selection page.
      const view = (await pub().get(`/api/v1/public/selections/${s.publicToken}`).expect(200)).body
      const member = view.members[0].id
      await pub().post(`/api/v1/public/selections/${s.publicToken}/picks`).send({ photoId: view.photos[0].id, memberId: member, picked: true }).expect(200)
      await pub().post(`/api/v1/public/selections/${s.publicToken}/submit`).send({ memberId: member }).expect(200)
      await jobs.run()
      const rows = await auto(s.id)
      const done = rows.find((r) => r.name === 'Selection completed')!
      expect(done.at.date).toBe(todayIST())
      // The editing sequence starts from the submission: 10 days later.
      expect(rows.find((r) => r.name === 'After selection 1')!.at).toEqual({ date: addDays(todayIST(), 10), time: '10:00' })
      // It is sent like any reminder ("Ready to send": the studio taps Send; or the WhatsApp Business API).
      await sender.run(new Date(Date.now() + 60_000))
      expect((await prisma.reminder.findUniqueOrThrow({ where: { id: done.id } })).status).toBe('READY')
      // The "pending" one is not sent now that the customer has submitted.
      await sender.run(new Date(Date.now() + 4 * DAY))
      expect(await prisma.reminder.findFirstOrThrow({ where: { selectionId: s.id, defaultTemplate: { name: 'Selection pending' } } })).toMatchObject({ status: 'CANCELLED', error: 'Photos already selected' })
    })

    it('After delivery waits for the photos to be marked delivered', async () => {
      expect((await auto(s.id)).some((r) => r.name === 'After delivery')).toBe(false)
      await A.agent.post(`/api/v1/selections/${s.id}/deliver`).expect(200)
      await jobs.run()
      expect((await auto(s.id)).find((r) => r.name === 'After delivery')!.at).toEqual({ date: addDays(todayIST(), 1), time: '10:00' })
    })

    it('a studio’s own reminders sent by hand work as before', async () => {
      const made = (await A.agent.post(`/api/v1/photo-selection/${s.id}/reminders`).send({ body: 'Hi {name}, your album is being designed.', sendNow: true }).expect(201)).body
      const row = await prisma.reminder.findUniqueOrThrow({ where: { id: made[0].id } })
      expect(row.source).not.toBe('auto')
      expect(row.defaultTemplateId).toBeNull()
      const other = await selection(A)
      await A.agent.post(`/api/v1/selections/${other.id}/mark-shared`).expect(200)
      await A.agent.post(`/api/v1/photo-selection/${other.id}/reminders`).send({ body: 'Hi {name}, please pick your photos.', sendNow: true }).expect(201)
    })
  })
})
