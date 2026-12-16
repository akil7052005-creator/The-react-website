import './face-flag-on'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, putOnPlan, resetDb, signup, type SignedUp } from './helpers'

// Face Recognition and QR & Setup are VIP only. A studio that isn't on VIP keeps the events it had
// set up (marked by the migration), can't set up new ones, and never loses any data.

const DEVICE = 'device-bbbbbbbbbbbbbbbb'
const solid = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 480, channels: 3, background: { r, g, b } } }).png().toBuffer()
/** The migration's own marking statement. */
const MARK = readFileSync(join(__dirname, '../prisma/migrations/20261221100000_face_kept_access/migration.sql'), 'utf8').match(/UPDATE "face_events"[\s\S]*?;/)![0]

describe('Face Recognition by plan', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let had: SignedUp // had Face Recognition, then moved to Pro
  let never: SignedUp // Pro, never used it
  let vip: SignedUp
  let admin: ReturnType<typeof request.agent>
  let old: { project: string; code: string; guest: string; photo: string }
  const pub = () => request(app.getHttpServer())
  const fr = (project: string, path = '') => `/api/v1/face-recognition/${project}${path}`
  const summary = async (S: SignedUp) => (await S.agent.get('/api/v1/face-recognition/summary').expect(200)).body

  const newProject = async (S: SignedUp, n: string) => (await S.agent.post('/api/v1/selections/details').send({ customerName: n, customerPhone: '98400 12345', eventName: `${n} Wedding`, quota: 5 }).expect(201)).body.id as string
  const register = (code: string, name: string, phone: string, selfie: Buffer) => {
    const r = pub().post(`/api/v1/public/face/${code}/register`)
    for (const [k, v] of Object.entries({ deviceId: DEVICE, consent: 'true', name, phone })) r.field(k, v)
    return r.attach('selfie', selfie, 'selfie.jpg')
  }
  /** A project with one photo, Face Recognition set up and registration open. */
  const setUp = async (S: SignedUp, name: string) => {
    const project = await newProject(S, name)
    const folder = (await S.agent.post(`/api/v1/selections/${project}/folders`).send({ name: 'Edited' }).expect(201)).body
    const photo = (await S.agent.post(`/api/v1/selections/${project}/photos`).field('folderId', folder.id).attach('file', await solid(200, 30, 30), 'red.png').expect(201)).body.id as string
    const dto = (await S.agent.post('/api/v1/face-recognition/events').send({ projectId: project }).expect(201)).body
    await S.agent.put(fr(project)).send({ ...dto.setup, enabled: true }).expect(200)
    return { project, code: dto.code as string, photo }
  }
  const data = async (S: SignedUp) => ({
    events: await prisma.faceEvent.count({ where: { studioId: S.studioId } }),
    guests: await prisma.faceGuest.count({ where: { event: { studioId: S.studioId } } }),
    matches: await prisma.faceMatch.count({ where: { guest: { event: { studioId: S.studioId } } } }),
    photos: await prisma.photo.count({ where: { studioId: S.studioId, deletedAt: null } }),
  })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    had = await signup(app) // VIP
    vip = await signup(app) // VIP
    never = await signup(app, { plan: 'PRO' })
    const made = await setUp(had, 'Old')
    await register(made.code, 'Old Guest', '98400 11111', await solid(200, 30, 30)).expect(201)
    const guest = (await had.agent.get(fr(made.project, '/guests')).expect(200)).body[0].id as string
    await had.agent.post(fr(made.project, `/guests/${guest}/matches`)).send({ photoIds: [made.photo] }).expect(200)
    old = { ...made, guest }
    const created = await createAdmin(prisma, { email: 'ops-plan@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  it('a Pro studio that never used it gets the upgrade answer everywhere', async () => {
    expect(await summary(never)).toMatchObject({ available: false, canEnable: false, unavailableReason: 'NOT_VIP' })
    await never.agent.get('/api/v1/face-recognition/events').expect(403)
    await never.agent.get('/api/v1/face-recognition/candidates').expect(403)
    const fresh = await newProject(never, 'Never')
    await never.agent.post('/api/v1/face-recognition/events').send({ projectId: fresh }).expect(403)
    expect(await summary(vip)).toMatchObject({ available: true, canEnable: true, unavailableReason: null })
  })

  it('moving to Pro locks it and deletes nothing', async () => {
    const before = await data(had)
    await putOnPlan(prisma, had.studioId, 'PRO')
    await had.agent.get(fr(old.project)).expect(403)
    await had.agent.get(fr(old.project, '/people')).expect(403)
    expect((await pub().get(`/api/v1/public/face/${old.code}`).expect(200)).body.state).toBe('inactive')
    expect(await data(had)).toEqual(before)
  })

  it('the migration keeps the events such a studio had: they work as before, data and all', async () => {
    const before = await data(had)
    await setUp(vip, 'Vip')
    await prisma.$executeRawUnsafe(MARK)
    // Only the studio not on VIP is marked.
    expect(await prisma.faceEvent.count({ where: { keptAccess: true } })).toBe(1)
    expect(await data(had)).toEqual(before)

    expect(await summary(had)).toMatchObject({ available: true, canEnable: false, unavailableReason: null, events: 1, guests: 1 })
    expect((await had.agent.get('/api/v1/face-recognition/events').expect(200)).body.meta.total).toBe(1)
    expect((await had.agent.get(fr(old.project)).expect(200)).body).toMatchObject({ canSetUpAgain: false, stats: { guests: 1 } })
    expect((await had.agent.get(fr(old.project, `/guests/${old.guest}/review`)).expect(200)).body.matches).toHaveLength(1)
    await had.agent.get(fr(old.project, '/people')).expect(200)
    // QR & Setup still works: the guest's page is open and new guests can register.
    expect((await pub().get(`/api/v1/public/face/${old.code}`).expect(200)).body.state).toBe('open')
    await register(old.code, 'New Guest', '98400 33333', await solid(30, 30, 200)).expect(201)
  })

  it('but no Face Recognition on a new event without VIP', async () => {
    const later = await newProject(had, 'Later')
    await had.agent.post('/api/v1/face-recognition/events').send({ projectId: later }).expect(403)
    await had.agent.get('/api/v1/face-recognition/candidates').expect(403)
  })

  it('the admin’s off switch still applies to a kept event', async () => {
    const off = (disabled: boolean) => admin.put(`/api/v1/admin/face-recognition/studios/${had.studioId}`).send({ disabled, maxPerEvent: 10_000, maxPerMonth: 50_000 }).expect(200)
    await off(true)
    await had.agent.get(fr(old.project)).expect(403)
    expect((await pub().get(`/api/v1/public/face/${old.code}`).expect(200)).body.state).toBe('inactive')
    await off(false)
    await had.agent.get(fr(old.project)).expect(200)
  })

  it('an event set up later, on VIP, is not kept after leaving VIP (its data stays)', async () => {
    await putOnPlan(prisma, had.studioId, 'ALL_ACCESS')
    const later = await setUp(had, 'On VIP')
    await putOnPlan(prisma, had.studioId, 'PRO')
    const before = await data(had)
    await had.agent.get(fr(later.project)).expect(403)
    await had.agent.get(fr(old.project)).expect(200)
    expect((await had.agent.get('/api/v1/face-recognition/events').expect(200)).body.meta.total).toBe(1)
    expect(await data(had)).toEqual(before)
  })
})
