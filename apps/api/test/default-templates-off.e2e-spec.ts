import './dt-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_REMINDER_TEMPLATES } from '@weddyzone/shared'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { DefaultTemplatesJobsService } from '../src/default-templates/default-templates-jobs.service'
import { restoreDtFlag } from './dt-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// DEFAULT_TEMPLATES_ENABLED off (the default): no new address exists, nothing is seeded, bookings get no
// automatic reminders and /auth/me is unchanged.

describe('Default reminder templates switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreDtFlag()
    await app?.close()
  })

  it('every new address answers 404 and nothing changes', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    const created = await createAdmin(prisma, { email: 'ops-dt-off@wedmanage.test', name: 'Ops' })
    const admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
    await admin.get('/api/v1/admin/default-templates').expect(404)
    await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(404)
    await A.agent.get('/api/v1/default-templates').expect(404)

    const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Priya', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 1000, advance: 0 }).expect(201)).body
    await A.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(404)
    // Even if the job is run by hand, the timer is off; nothing is seeded by the off endpoints above.
    expect(await prisma.defaultTemplate.count()).toBe(0)
    expect(app.get(DefaultTemplatesJobsService)).toBeDefined()
    expect(await prisma.reminder.count({ where: { bookingId: b.id } })).toBe(0)
    // The existing templates list is exactly as before.
    const own = (await A.agent.get('/api/v1/reminder-templates').expect(200)).body as { name: string }[]
    expect(own.map((t) => t.name).sort()).toEqual(DEFAULT_REMINDER_TEMPLATES.map((t) => t.name).sort())
  })
})
