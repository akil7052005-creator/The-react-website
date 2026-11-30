import './face-flag-on'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app.setup'
import { FACE_PROVIDER, type DetectedFace, type FaceProvider } from '../src/face-recognition/face-provider'
import { FaceJobsService } from '../src/face-recognition/face-jobs.service'
import { PrismaService } from '../src/prisma/prisma.service'
import { restoreFaceFlag } from './face-flag'
import { putOnPlan, resetDb, signup, type SignedUp } from './helpers'

// Face Recognition with FACE_RECOGNITION_ENABLED on, against a scripted provider (no AWS): a photo's
// "person" is its main colour (red = Priya, blue = Arun, green = nobody); a selfie finds the photos of
// its colour.

const DEVICE = 'device-aaaaaaaaaaaaaaaa'
const solid = (r: number, g: number, b: number, w = 640, h = 480) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer()

async function colourOf(img: Buffer): Promise<'red' | 'blue' | 'green' | null> {
  const s = await sharp(img).stats()
  const [r, g, b] = s.channels.map((c) => c.mean)
  if (r > g + 60 && r > b + 60) return 'red'
  if (b > r + 60 && b > g + 60) return 'blue'
  if (g > r + 60 && g > b + 60) return 'green'
  return null
}

class ScriptedProvider implements FaceProvider {
  readonly name = 'scripted'
  collections = new Map<string, Map<string, string>>()
  nextDetect: DetectedFace[] | null = null
  indexed = 0
  configured() {
    return true
  }
  async ensureCollection(id: string) {
    if (!this.collections.has(id)) this.collections.set(id, new Map())
  }
  async detectFaces(): Promise<DetectedFace[]> {
    const out = this.nextDetect ?? [{ width: 0.4, height: 0.5, sharpness: 80, brightness: 70 }]
    this.nextDetect = null
    return out
  }
  async indexPhoto(collectionId: string, image: Buffer, photoId: string) {
    this.indexed++
    const c = await colourOf(image)
    if (!c || c === 'green') return []
    const faceId = `${c}-${photoId}`
    this.collections.get(collectionId)!.set(faceId, c)
    return [faceId]
  }
  async searchBySelfie(collectionId: string, selfie: Buffer) {
    const c = await colourOf(selfie)
    return [...(this.collections.get(collectionId) ?? new Map<string, string>()).entries()].filter(([, who]) => who === c).map(([faceId]) => ({ faceId, similarity: 97.5 }))
  }
  async deleteFaces(collectionId: string, faceIds: string[]) {
    faceIds.forEach((f) => this.collections.get(collectionId)?.delete(f))
  }
  async deleteCollection(collectionId: string) {
    this.collections.delete(collectionId)
  }
}

describe('Face Recognition', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jobs: FaceJobsService
  const provider = new ScriptedProvider()
  let A: SignedUp
  let B: SignedUp
  let P: SignedUp
  let admin: ReturnType<typeof request.agent>
  let project: { id: string }
  let code: string
  let photos: Record<'red' | 'blue' | 'green', string>
  let priyaToken: string
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`

  const register = (fields: Record<string, string>, selfie: Buffer | null, c = code) => {
    const r = pub().post(`/api/v1/public/face/${c}/register`)
    for (const [k, v] of Object.entries({ deviceId: DEVICE, consent: 'true', ...fields })) r.field(k, v)
    return selfie ? r.attach('selfie', selfie, 'selfie.jpg') : r
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FACE_PROVIDER).useValue(provider).compile()
    app = moduleRef.createNestApplication({ logger: ['error'], rawBody: true })
    configureApp(app)
    await app.init()
    prisma = app.get(PrismaService) as unknown as PrismaClient
    jobs = app.get(FaceJobsService)
    await resetDb(prisma)
    A = await signup(app) // VIP
    B = await signup(app) // VIP
    P = await signup(app, { plan: 'PRO' })
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body
    const up = async (buf: Buffer, name: string) => (await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', buf, name).expect(201)).body.id as string
    photos = { red: await up(await solid(220, 20, 20), 'red.png'), blue: await up(await solid(20, 20, 220), 'blue.png'), green: await up(await solid(20, 200, 20), 'green.png') }
    const created = await createAdmin(prisma, { email: 'ops-face@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  it('VIP only, checked on the server', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toMatchObject({ faceRecognitionLive: true })
    expect((await P.agent.get('/api/v1/face-recognition/summary').expect(200)).body).toMatchObject({ available: false, unavailableReason: 'NOT_VIP' })
    await P.agent.get('/api/v1/face-recognition/events').expect(403)
    const pp = (await P.agent.post('/api/v1/selections/details').send({ customerName: 'Ravi', customerPhone: '98400 22222', eventName: 'Reception', quota: 5 }).expect(201)).body
    await P.agent.post('/api/v1/face-recognition/events').send({ projectId: pp.id }).expect(403)
  })

  it('enable for an existing project, once; another studio sees nothing', async () => {
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    expect(dto.code).toMatch(/^[A-Za-z0-9_-]{22,}$/)
    expect(dto.url).toMatch(new RegExp(`/f/${dto.code}$`))
    expect(dto.code).not.toContain(project.id)
    expect(dto.setup).toMatchObject({ enabled: false, threshold: 90, watermark: true, retentionDays: 90 })
    expect(dto.folders).toHaveLength(1)
    code = dto.code
    await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(409)
    expect((await A.agent.get('/api/v1/face-recognition/candidates').expect(200)).body.some((c: { projectId: string }) => c.projectId === project.id)).toBe(false)
    await B.agent.get(fr()).expect(404)
    await B.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(404)
    expect((await B.agent.get('/api/v1/face-recognition/events').expect(200)).body.meta.total).toBe(0)
  })

  it('the registration link works only when switched on and inside the window', async () => {
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('off')
    await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(409)
    const setup = (await A.agent.get(fr()).expect(200)).body.setup
    await A.agent.put(fr()).send({ ...setup, enabled: true, openFromDate: '2099-01-01', openFromTime: '10:00' }).expect(200)
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('not_started')
    await A.agent.put(fr()).send({ ...setup, enabled: true, welcomeMessage: 'Welcome to our wedding!' }).expect(200)
    const page = (await pub().get(`/api/v1/public/face/${code}`).expect(200)).body
    expect(page).toMatchObject({ state: 'open', eventName: 'Wedding', coupleName: 'Meena & Arun', welcomeMessage: 'Welcome to our wedding!', retentionDays: 90 })
    expect(page.consentText).toContain('deleted after 90 days')
    expect(JSON.stringify(page)).not.toContain(project.id)
    await pub().get('/api/v1/public/face/not-a-real-code').expect(404)
  })

  it('registration: consent required; one clear face; one per phone (again = new selfie)', async () => {
    await register({ name: 'Priya', phone: '98400 11111', consent: 'false' }, await solid(220, 20, 20)).expect(400)
    await register({ name: 'Priya', phone: '12345' }, await solid(220, 20, 20)).expect(400)
    expect((await register({ name: 'Priya', phone: '98400 11111' }, Buffer.from('not an image at all')).expect(422)).body.error.details.problem).toBe('NOT_IMAGE')
    provider.nextDetect = []
    expect((await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(422)).body.error.details.problem).toBe('NO_FACE')
    provider.nextDetect = [
      { width: 0.3, height: 0.4, sharpness: 80, brightness: 70 },
      { width: 0.3, height: 0.4, sharpness: 80, brightness: 70 },
    ]
    expect((await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(422)).body.error.message).toMatch(/More than one face/)
    provider.nextDetect = [{ width: 0.1, height: 0.12, sharpness: 80, brightness: 70 }]
    expect((await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(422)).body.error.details.problem).toBe('TOO_SMALL')
    provider.nextDetect = [{ width: 0.4, height: 0.5, sharpness: 5, brightness: 70 }]
    expect((await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(422)).body.error.details.problem).toBe('BLURRY')
    provider.nextDetect = [{ width: 0.4, height: 0.5, sharpness: 80, brightness: 5 }]
    expect((await register({ name: 'Priya', phone: '98400 11111' }, await solid(220, 20, 20)).expect(422)).body.error.details.problem).toBe('DARK')

    const first = (await register({ name: 'Priya <b>K</b>', phone: '98400 11111', side: 'BRIDE' }, await solid(220, 20, 20)).expect(201)).body
    expect(first).toMatchObject({ updated: false })
    priyaToken = first.deleteToken
    const again = (await register({ name: 'Priya K', phone: '+91 98400-11111' }, await solid(225, 25, 25)).expect(201)).body
    expect(again.updated).toBe(true)
    priyaToken = again.deleteToken
    const guests = (await A.agent.get(fr('/guests')).expect(200)).body
    expect(guests).toHaveLength(1)
    expect(guests[0]).toMatchObject({ name: 'Priya K', phone: '+919840011111', status: 'WAITING', photosFound: 0 })
    const g = await prisma.faceGuest.findFirstOrThrow()
    expect(g.consentText).toContain('deleted after 90 days')
    expect(g.consentAt).toBeTruthy()
    expect(g.consentIp).toBeTruthy()
    // The selfie is stored re-encoded (no EXIF / GPS) and only the studio can see it.
    await A.agent.get(fr(`/guests/${g.id}/selfie`)).expect(200)
    await B.agent.get(fr(`/guests/${g.id}/selfie`)).expect(404)
  })

  it('scan the chosen folders in the background; each photo once; guests matched with scores', async () => {
    const before = (await A.agent.get(fr()).expect(200)).body
    expect(before.stats).toMatchObject({ toScan: 3, scanned: 0 })
    const queued = (await A.agent.post(fr('/scan')).expect(200)).body
    expect(queued.job).toMatchObject({ status: 'QUEUED', total: 3, done: 0 })
    await jobs.runScans(2)
    expect((await A.agent.get(fr()).expect(200)).body.job).toMatchObject({ status: 'RUNNING', done: 2 })
    await jobs.runScans()
    await jobs.runScans()
    const after = (await A.agent.get(fr()).expect(200)).body
    expect(after.job).toMatchObject({ status: 'DONE', total: 3, done: 3 })
    expect(after.stats).toMatchObject({ scanned: 3, faces: 2, toScan: 0, matched: 1 })
    expect(provider.indexed).toBe(3)
    // Again: nothing new to scan.
    await A.agent.post(fr('/scan')).expect(200)
    await jobs.runScans()
    expect(provider.indexed).toBe(3)

    const [g] = (await A.agent.get(fr('/guests')).expect(200)).body
    expect(g).toMatchObject({ status: 'MATCHED', photosFound: 1 })
    const review = (await A.agent.get(fr(`/guests/${g.id}/review`)).expect(200)).body
    expect(review.matches).toEqual([expect.objectContaining({ photoId: photos.red, similarity: 97.5, source: 'ai' })])
  })

  it('review: remove a wrong match, add a missed one; send only after review; 1 credit', async () => {
    const [g] = (await A.agent.get(fr('/guests')).expect(200)).body
    await A.agent.post(fr(`/guests/${g.id}/send`)).send({}).expect(409) // not reviewed yet
    const added = (await A.agent.post(fr(`/guests/${g.id}/matches`)).send({ photoIds: [photos.green] }).expect(200)).body
    expect(added.matches.map((m: { photoId: string }) => m.photoId).sort()).toEqual([photos.red, photos.green].sort())
    const wrong = added.matches.find((m: { photoId: string }) => m.photoId === photos.green)
    expect(wrong.source).toBe('manual')
    await A.agent.post(fr(`/guests/${g.id}/matches`)).send({ photoIds: [photos.blue] }).expect(200)
    const blue = (await A.agent.get(fr(`/guests/${g.id}/review`)).expect(200)).body.matches.find((m: { photoId: string }) => m.photoId === photos.blue)
    await A.agent.delete(fr(`/guests/${g.id}/matches/${blue.id}`)).expect(200)
    // Another studio's photo can't be added.
    const other = (await B.agent.post('/api/v1/selections/details').send({ customerName: 'Xavier', customerPhone: '98400 55555', eventName: 'Other', quota: 5 }).expect(201)).body
    const otherPhoto = (await B.agent.post(`/api/v1/selections/${other.id}/photos`).attach('file', await solid(200, 20, 20), 'x.png').expect(201)).body.id
    await A.agent.post(fr(`/guests/${g.id}/matches`)).send({ photoIds: [otherPhoto] }).expect(400)

    expect((await A.agent.post(fr(`/guests/${g.id}/reviewed`)).expect(200)).body.guest.status).toBe('REVIEWED')
    const credits = async () => (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).creditBalance
    const before = await credits()
    const sent = (await A.agent.post(fr(`/guests/${g.id}/send`)).send({}).expect(200)).body
    expect(sent.text).toMatch(/^Hi Priya K, your photos from Wedding are ready! View and download: http.*\/p\/[A-Za-z0-9_-]{22,} – Test Studio/)
    expect(sent.link).toMatch(/^https:\/\/wa\.me\/919840011111\?text=/)
    expect(await credits()).toBe(before - 1)
    const msg = await prisma.whatsAppMessage.findFirstOrThrow({ where: { refType: 'face_guest', refId: g.id } })
    expect(msg).toMatchObject({ credits: 1, templateKey: 'FACE_PHOTOS', toPhone: '+919840011111' })
    expect((await A.agent.get(fr('/guests?status=SENT')).expect(200)).body).toHaveLength(1)
  })

  it('the guest’s gallery: only their reviewed photos, signed image links, watermark setting, ZIP', async () => {
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { phone: '+919840011111' } })
    const gallery = (await pub().get(`/api/v1/public/face-gallery/${g.galleryToken}`).expect(200)).body
    expect(gallery).toMatchObject({ guestName: 'Priya K', eventName: 'Wedding' })
    expect(gallery.photos).toHaveLength(2)
    const text = JSON.stringify(gallery)
    for (const secret of [project.id, photos.red, photos.green, 'previews/', 'thumbs/']) expect(text).not.toContain(secret)
    const view = gallery.photos[0].viewUrl as string
    const img = await pub().get(view).expect(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    await pub().get(view.replace(/sig=[^&]+/, 'sig=forged')).expect(403)
    await pub().get(view.replace(/exp=\d+/, 'exp=1000')).expect(403)
    const dl = await pub().get(gallery.photos[0].downloadUrl).expect(200)
    expect(dl.headers['content-disposition']).toMatch(/attachment/)
    const zip = await pub().get(gallery.zipUrl).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(zip.status).toBe(200)
    expect((zip.body as Buffer).subarray(0, 2).toString()).toBe('PK')
  })

  it('a guest who registers after the scan is matched at once', async () => {
    await register({ name: 'Arun', phone: '98400 22222', side: 'GROOM' }, await solid(20, 20, 220)).expect(201)
    const arun = (await A.agent.get(fr('/guests?search=Arun')).expect(200)).body[0]
    expect(arun).toMatchObject({ status: 'MATCHED', photosFound: 1, side: 'GROOM' })
    expect((await A.agent.get(fr('/guests?side=GROOM')).expect(200)).body).toHaveLength(1)
    expect((await A.agent.get(fr('/guests?search=22222')).expect(200)).body).toHaveLength(1)
    // An unreviewed guest has no gallery.
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    await pub().get(`/api/v1/public/face-gallery/${g.galleryToken}`).expect(404)
  })

  it('a photo deleted from Upload & Download loses its faces and matches', async () => {
    const arun = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    await A.agent.delete(`/api/v1/selections/${project.id}/photos/${photos.blue}`).expect(200)
    // Gone at once from the review...
    expect((await A.agent.get(fr(`/guests/${arun.id}/review`)).expect(200)).body.matches).toHaveLength(0)
    // ...and from storage and the provider on the next clean-up.
    const out = await jobs.cleanup()
    expect(out.photos).toBe(1)
    expect(await prisma.faceMatch.count({ where: { photoId: photos.blue } })).toBe(0)
    expect(await prisma.facePhoto.count({ where: { photoId: photos.blue } })).toBe(0)
  })

  it('"Delete my data" and "Delete guest" remove the selfie, matches and gallery at once', async () => {
    const priya = await prisma.faceGuest.findFirstOrThrow({ where: { phone: '+919840011111' } })
    await pub().post(`/api/v1/public/face/${code}/delete`).send({ deleteToken: 'x'.repeat(24) }).expect(404)
    await pub().post(`/api/v1/public/face/${code}/delete`).send({ deleteToken: priyaToken }).expect(204)
    expect(await prisma.faceGuest.findUnique({ where: { id: priya.id } })).toBeNull()
    expect(await prisma.faceMatch.count({ where: { faceGuestId: priya.id } })).toBe(0)
    await pub().get(`/api/v1/public/face-gallery/${priya.galleryToken}`).expect(404)

    const arun = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    await B.agent.delete(fr(`/guests/${arun.id}`)).expect(404)
    await A.agent.delete(fr(`/guests/${arun.id}`)).expect(204)
    expect(await prisma.faceGuest.count()).toBe(0)
  })

  it('admin: switch off per studio and set limits; scan counts shown', async () => {
    await A.agent.get('/api/v1/admin/face-recognition/studios').expect(403)
    const rows = (await admin.get('/api/v1/admin/face-recognition/studios').expect(200)).body
    expect(rows.find((r: { studioId: string }) => r.studioId === A.studioId)).toMatchObject({ scannedTotal: 2, disabled: false, maxPerEvent: 10000 })
    await admin.put(`/api/v1/admin/face-recognition/studios/${A.studioId}`).send({ disabled: true, maxPerEvent: 5000, maxPerMonth: 20000 }).expect(200)
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('inactive')
    expect((await A.agent.get('/api/v1/face-recognition/summary').expect(200)).body.unavailableReason).toBe('DISABLED_BY_ADMIN')
    await A.agent.get(fr()).expect(403)
    await admin.put(`/api/v1/admin/face-recognition/studios/${A.studioId}`).send({ disabled: false, maxPerEvent: 5000, maxPerMonth: 20000 }).expect(200)
    expect(await prisma.adminAuditLog.count({ where: { action: 'face_recognition.studio' } })).toBe(2)
  })

  it('retention: after the set days, guests, selfies and face data go; the wedding photos stay', async () => {
    await register({ name: 'Lata', phone: '98400 33333' }, await solid(220, 20, 20)).expect(201)
    const e = await prisma.faceEvent.findFirstOrThrow({ where: { projectId: project.id } })
    const sel = await prisma.selection.findUniqueOrThrow({ where: { id: project.id } })
    expect(await jobs.retention(new Date())).toBe(0)
    await prisma.event.update({ where: { id: sel.eventId }, data: { date: new Date(Date.now() - 100 * 86_400_000) } })
    expect(await jobs.retention(new Date())).toBe(1)
    expect(await prisma.faceGuest.count({ where: { faceEventId: e.id } })).toBe(0)
    expect(await prisma.facePhoto.count({ where: { faceEventId: e.id } })).toBe(0)
    expect(provider.collections.has(e.collectionId)).toBe(false)
    expect(await prisma.photo.count({ where: { selectionId: project.id, deletedAt: null } })).toBe(2)
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('inactive')
  })
})
