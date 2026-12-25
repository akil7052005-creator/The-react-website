import './face-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { todayIST } from '@weddyzone/shared'
import sharp from 'sharp'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { FaceJobsService } from '../src/face-recognition/face-jobs.service'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Face Recognition with FACE_RECOGNITION_ENABLED on. Faces are found in the studio's browser and compared on
// our own server, so nothing here calls an outside face service. The studio, guest and gallery flow is checked
// here; the matching itself is in face-people*.e2e-spec.ts. Photos a guest was matched to are seeded directly.

const DEVICE = 'device-aaaaaaaaaaaaaaaa'
const solid = (r: number, g: number, b: number, w = 640, h = 480) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer()

describe('Face Recognition', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jobs: FaceJobsService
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
    ;({ app, prisma } = await createTestApp())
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
    expect(dto.setup).toMatchObject({ enabled: false, threshold: 90, watermark: true, retentionDays: 30 })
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
    expect(page).toMatchObject({ state: 'open', eventName: 'Wedding', coupleName: 'Meena & Arun', welcomeMessage: 'Welcome to our wedding!', retentionDays: 30 })
    expect(page.consentText).toContain('deleted 30 days after your photos are sent to you')
    expect(JSON.stringify(page)).not.toContain(project.id)
    await pub().get('/api/v1/public/face/not-a-real-code').expect(404)
  })

  it('registration: consent and a real photo required; one per phone and name (again = new selfie)', async () => {
    await register({ name: 'Priya', phone: '98400 11111', consent: 'false' }, await solid(220, 20, 20)).expect(400)
    await register({ name: 'Priya', phone: '12345' }, await solid(220, 20, 20)).expect(400)
    expect((await register({ name: 'Priya', phone: '98400 11111' }, Buffer.from('not an image at all')).expect(422)).body.error.details.problem).toBe('NOT_IMAGE')
    const first = (await register({ name: 'Priya <K>', phone: '98400 11111', side: 'BRIDE' }, await solid(220, 20, 20)).expect(201)).body
    expect(first).toMatchObject({ updated: false })
    priyaToken = first.deleteToken
    const again = (await register({ name: 'Priya K', phone: '+91 98400-11111' }, await solid(225, 25, 25)).expect(201)).body
    expect(again.updated).toBe(true)
    priyaToken = again.deleteToken
    const guests = (await A.agent.get(fr('/guests')).expect(200)).body
    expect(guests).toHaveLength(1)
    expect(guests[0]).toMatchObject({ name: 'Priya K', phone: '+919840011111', status: 'WAITING', photosFound: 0 })
    const g = await prisma.faceGuest.findFirstOrThrow()
    expect(g.consentText).toContain('deleted 30 days after your photos are sent to you')
    expect(g.consentAt).toBeTruthy()
    expect(g.consentIp).toBeTruthy()
    // The selfie is stored re-encoded (no EXIF / GPS) and only the studio can see it.
    await A.agent.get(fr(`/guests/${g.id}/selfie`)).expect(200)
    await B.agent.get(fr(`/guests/${g.id}/selfie`)).expect(404)
  })

  it('the old scan and find routes are gone; the counts come from the People page', async () => {
    await A.agent.post(fr('/scan')).expect(404)
    await A.agent.post(fr('/find')).expect(404)
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Priya K' } })
    // What the People page does as the studio's browser reads the photos: three read, two with a face; Priya is in the red one.
    await prisma.facePeoplePhoto.createMany({
      data: [
        { faceEventId: g.faceEventId, photoId: photos.red, faceCount: 1 },
        { faceEventId: g.faceEventId, photoId: photos.blue, faceCount: 1 },
        { faceEventId: g.faceEventId, photoId: photos.green, faceCount: 0 },
      ],
    })
    await prisma.faceMatch.create({ data: { faceGuestId: g.id, photoId: photos.red, similarity: 97.5, source: 'ai' } })
    await prisma.faceGuest.update({ where: { id: g.id }, data: { status: 'MATCHED' } })
    const after = (await A.agent.get(fr()).expect(200)).body
    expect(after.stats).toEqual({ guests: 1, scanned: 3, faces: 2, matched: 1, delivered: 0 })
    expect(after.job).toBeUndefined()
    const [guest] = (await A.agent.get(fr('/guests')).expect(200)).body
    expect(guest).toMatchObject({ status: 'MATCHED', photosFound: 1 })
    const review = (await A.agent.get(fr(`/guests/${guest.id}/review`)).expect(200)).body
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

  it('a guest who registers later waits until the studio finds their photos; search and side filters work', async () => {
    await register({ name: 'Arun', phone: '98400 22222', side: 'GROOM' }, await solid(20, 20, 220)).expect(201)
    const arun = (await A.agent.get(fr('/guests?search=Arun')).expect(200)).body[0]
    expect(arun).toMatchObject({ status: 'WAITING', photosFound: 0, side: 'GROOM' })
    expect((await A.agent.get(fr('/guests?side=GROOM')).expect(200)).body).toHaveLength(1)
    expect((await A.agent.get(fr('/guests?search=22222')).expect(200)).body).toHaveLength(1)
    // The People page finds Arun in the blue photo.
    await prisma.faceMatch.create({ data: { faceGuestId: arun.id, photoId: photos.blue, similarity: 96, source: 'ai' } })
    await prisma.faceGuest.update({ where: { id: arun.id }, data: { status: 'MATCHED' } })
    // An unreviewed guest still has their link (the event's live gallery is on by default): a "live" page, not the finished gallery.
    // What it shows before a review is covered in face-live.e2e-spec.ts.
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    const page = (await pub().get(`/api/v1/public/face-gallery/${g.galleryToken}`).expect(200)).body
    expect(page).toMatchObject({ guestName: 'Arun', live: true })
    expect(page.waiting).toBeUndefined()
  })

  it('a photo deleted from Upload & Download loses its faces and matches', async () => {
    const arun = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    await A.agent.delete(`/api/v1/selections/${project.id}/photos/${photos.blue}`).expect(200)
    // Gone at once from the review...
    expect((await A.agent.get(fr(`/guests/${arun.id}/review`)).expect(200)).body.matches).toHaveLength(0)
    // ...and from the stored faces and matches on the next clean-up.
    const out = await jobs.cleanup()
    expect(out.matches).toBe(2) // Arun's, and Priya's removed one
    expect(await prisma.faceMatch.count({ where: { photoId: photos.blue } })).toBe(0)
    expect(await prisma.facePeoplePhoto.count({ where: { photoId: photos.blue } })).toBe(0)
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

  it('a shared number: another name is another guest, listed right below the first one', async () => {
    const phone = '98400 44444'
    const sign = async (name: string, number: string, red: number) => (await register({ name, phone: number }, await solid(red, 20, 20)).expect(201)).body
    expect((await sign('Meena', phone, 200)).updated).toBe(false)
    const meena = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Meena' } })
    await sign('Ravi', '98400 55555', 210)
    expect((await sign('Kutty', phone, 220)).updated).toBe(false)
    // The first person's details and photo stay as they were.
    expect(await prisma.faceGuest.findUnique({ where: { id: meena.id } })).toEqual(meena)
    // The same name again (capitals and spaces aside) is that person's new selfie.
    expect((await sign('  kutty ', phone, 230)).updated).toBe(true)
    const list = (await A.agent.get(fr('/guests')).expect(200)).body
    expect(list.map((g: { name: string }) => g.name)).toEqual(['Ravi', 'Meena', 'kutty'])
  })

  it('admin: switch off per studio and set limits; read-photo counts shown', async () => {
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

  it('retention is per guest: counted from the day that guest’s photos were sent, never before; unsent guests are kept', async () => {
    const day = 86_400_000
    const ago = (days: number) => new Date(Date.now() - days * day)
    const guestByName = (name: string) => prisma.faceGuest.findFirstOrThrow({ where: { name } })
    const e = await prisma.faceEvent.findFirstOrThrow({ where: { projectId: project.id } })
    const sel = await prisma.selection.findUniqueOrThrow({ where: { id: project.id } })
    const setEventDate = (days: number) => prisma.event.update({ where: { id: sel.eventId }, data: { date: ago(days) } })
    await register({ name: 'Lata', phone: '98400 33333' }, await solid(220, 20, 20)).expect(201)
    // Ravi, Meena, kutty and Lata are all registered; nobody has been sent photos yet.
    expect(await prisma.faceGuest.count({ where: { faceEventId: e.id } })).toBe(4)

    // The event is long over, but no guest was sent photos: nothing is deleted (the old event-wide timer would have purged all of it).
    await setEventDate(100)
    expect(await jobs.retention(new Date())).toBe(0)
    expect(await prisma.faceGuest.count({ where: { faceEventId: e.id } })).toBe(4)
    expect((await A.agent.get(fr('/guests')).expect(200)).body.map((g: { deleteOn: string | null }) => g.deleteOn)).toEqual([null, null, null, null])

    // Meena was sent her photos 40 days ago, but the event was only 5 days ago: not earlier than the old event-wide date.
    await setEventDate(5)
    await prisma.faceGuest.update({ where: { id: (await guestByName('Meena')).id }, data: { status: 'SENT', sentAt: ago(40) } })
    expect(await jobs.retention(new Date())).toBe(0)

    // The event date no longer holds the count back. Ravi was sent his photos 10 days ago.
    await setEventDate(100)
    await prisma.faceGuest.update({ where: { id: (await guestByName('Ravi')).id }, data: { status: 'SENT', sentAt: ago(10) } })
    const meena = await guestByName('Meena')
    const ravi = await guestByName('Ravi')
    // Each guest has their own date: the day their photos were sent + 30 days (+1: deleted after that day, as before).
    const list = (await A.agent.get(fr('/guests')).expect(200)).body as { name: string; deleteOn: string | null }[]
    const on = (name: string) => list.find((g) => g.name === name)?.deleteOn ?? null
    const istDay = (d: Date) => new Date(`${todayIST(d)}T00:00:00+05:30`).getTime()
    expect(new Date(on('Ravi') as string).getTime()).toBe(istDay(ago(10)) + 31 * day)
    expect(new Date(on('Meena') as string).getTime()).toBe(istDay(ago(40)) + 31 * day)
    expect(on('Lata')).toBeNull()
    expect(on('kutty')).toBeNull()
    // Ravi's gallery is available until his own date (the day before the one it is deleted on, as before).
    expect((await pub().get(`/api/v1/public/face-gallery/${ravi.galleryToken}`).expect(200)).body.expiresOn).toBe(new Date(istDay(ago(10)) + 31 * day).toISOString().slice(0, 10))

    // Only Meena's date has passed: she goes, Ravi and the guests not sent yet stay, and the event stays.
    expect(await jobs.retention(new Date())).toBe(1)
    expect(await prisma.faceGuest.findUnique({ where: { id: meena.id } })).toBeNull()
    expect(await prisma.faceGuest.count({ where: { id: ravi.id } })).toBe(1)
    expect((await prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { name: true }, orderBy: { name: 'asc' } })).map((g) => g.name)).toEqual(['Lata', 'Ravi', 'kutty'])
    expect((await prisma.faceEvent.findUniqueOrThrow({ where: { id: e.id } })).purgedAt).toBeNull()
    await pub().get(`/api/v1/public/face-gallery/${meena.galleryToken}`).expect(404)
    expect(await prisma.photo.count({ where: { selectionId: project.id, deletedAt: null } })).toBe(2)

    // Ravi's own date comes later (21 days from now), and only his goes.
    expect(await jobs.retention(new Date(Date.now() + 25 * day))).toBe(1)
    expect(await prisma.faceGuest.count({ where: { id: ravi.id } })).toBe(0)
    expect(await prisma.faceGuest.count({ where: { faceEventId: e.id } })).toBe(2)
  })

  it('retention "Never": no guest of that event is ever deleted, and no date is shown', async () => {
    const setup = (await A.agent.get(fr()).expect(200)).body.setup
    await A.agent.put(fr()).send({ ...setup, retentionDays: 36_500 }).expect(200)
    const kutty = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'kutty' } })
    await prisma.faceGuest.update({ where: { id: kutty.id }, data: { status: 'SENT', sentAt: new Date(Date.now() - 400 * 86_400_000) } })
    expect(await jobs.retention(new Date(Date.now() + 5000 * 86_400_000))).toBe(0)
    expect(await prisma.faceGuest.count({ where: { id: kutty.id } })).toBe(1)
    const row = (await A.agent.get(fr('/guests?search=kutty')).expect(200)).body[0]
    expect(row.deleteOn).toBeNull()
    expect((await pub().get(`/api/v1/public/face-gallery/${kutty.galleryToken}`).expect(200)).body.expiresOn).toBeNull()
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.consentText).toContain('kept until the studio deletes them')
  })

  it('retention: when the last guest goes, the event’s face data goes too; the wedding photos stay', async () => {
    const setup = (await A.agent.get(fr()).expect(200)).body.setup
    await A.agent.put(fr()).send({ ...setup, retentionDays: 30 }).expect(200)
    const e = await prisma.faceEvent.findFirstOrThrow({ where: { projectId: project.id } })
    const lata = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Lata' } })
    await A.agent.delete(fr(`/guests/${lata.id}`)).expect(204)
    expect(await prisma.facePeoplePhoto.count({ where: { faceEventId: e.id } })).toBeGreaterThan(0)
    expect(await jobs.retention(new Date())).toBe(1) // kutty, sent 400 days ago
    expect(await prisma.faceGuest.count({ where: { faceEventId: e.id } })).toBe(0)
    expect(await prisma.facePeoplePhoto.count({ where: { faceEventId: e.id } })).toBe(0)
    expect((await prisma.faceEvent.findUniqueOrThrow({ where: { id: e.id } })).purgedAt).not.toBeNull()
    expect(await prisma.photo.count({ where: { selectionId: project.id, deletedAt: null } })).toBe(2)
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('inactive')
  })
})
