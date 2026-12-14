import './face-people-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { FaceJobsService } from '../src/face-recognition/face-jobs.service'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// The People page: only guests who registered are recognised. Their photos are
// "sure" or "doubtful"; nothing is kept for anyone else. No face model runs here: faces are given as numbers.

/** A "face": 128 numbers, all zero but one. Two different spots are about 0.85 apart. */
const face = (spot: number, nudge = 0) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  out.writeFloatLE(nudge, 127 * 4)
  return out.toString('base64')
}
const PRIYA = face(1)
/** Her second photo: a different look. */
const PRIYA_SIDE = face(5)
const ARUN = face(2)
const MEENA = face(9)
const STRANGER = face(20)
const box = [0.2, 0.2, 0.3, 0.4]
/** Each face of a photo is in its own place, like faces in a real photo. */
const boxOf = (k: number) => [0.04 + k * 0.32, 0.2, 0.28, 0.4]

describe('Face Recognition: People page', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let project: { id: string }
  let code: string
  const photos: string[] = []
  const ids: Record<string, string> = {}
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const people = async () => (await A.agent.get(fr('/people')).expect(200)).body
  const summary = async () => (await people()).guests.map((g: { number: number; name: string; photos: number; doubtful: number }) => [g.number, g.name, g.photos, g.doubtful])
  const add = (i: number, faces: (string | { descriptor: string; low: boolean })[]) =>
    A.agent.post(fr('/people/photo')).send({ photoId: photos[i], aspect: 1.33, faces: faces.map((f, k) => ({ box: boxOf(k), ...(typeof f === 'string' ? { descriptor: f } : f) })) })
  const detail = async (name: string) => (await A.agent.get(fr(`/people/${ids[name]}`)).expect(200)).body.photos.map((p: { photoId: string; doubtful: boolean }) => [photos.indexOf(p.photoId), p.doubtful])
  const reviewPhotos = async (name: string) => (await A.agent.get(fr(`/guests/${ids[name]}/review`)).expect(200)).body.matches.map((m: { photoId: string }) => photos.indexOf(m.photoId)).sort()
  const picture = (r: number) => sharp({ create: { width: 400, height: 400, channels: 3, background: { r, g: 150, b: 120 } } }).jpeg().toBuffer()

  /** A guest registers with one or two photos. */
  async function register(name: string, phone: string, two = false) {
    const r = pub().post(`/api/v1/public/face/${code}/register`).field('name', name).field('phone', phone).field('consent', 'true').field('deviceId', `device-${name.toLowerCase()}-aaaaaaaaaaaa`).attach('selfie', await picture(200), 'me.jpg')
    if (two) r.attach('selfie2', await picture(100), 'me2.jpg')
    await r.expect(201)
    ids[name] = (await prisma.faceGuest.findFirstOrThrow({ where: { name } })).id
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app) // VIP
    B = await signup(app)
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body
    for (let i = 0; i < 4; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 60, g: 90, b: 90 } } }).png().toBuffer()
      photos.push((await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', png, `P${i}.png`).expect(201)).body.id)
    }
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    code = dto.code
    await A.agent.put(fr()).send({ ...dto.setup, enabled: true }).expect(200)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await app?.close()
  })

  it('guests register with one or two photos, and are numbered in that order', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toMatchObject({ faceRecognitionLive: true, facePeople: true })
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.photoCheck).toBe(true)
    await register('Priya', '98400 11111', true)
    await register('Arun', '98400 22222')
    const list = await people()
    expect(await summary()).toEqual([
      [1, 'Priya', 0, 0],
      [2, 'Arun', 0, 0],
    ])
    expect(list.pending).toHaveLength(4)
    expect(list.selfies).toEqual([
      { guestId: ids.Priya, url: fr(`/guests/${ids.Priya}/selfie`), url2: fr(`/guests/${ids.Priya}/selfie2`), key: expect.any(String), key2: expect.any(String) },
      { guestId: ids.Arun, url: fr(`/guests/${ids.Arun}/selfie`), url2: null, key: expect.any(String), key2: null },
    ])
    await A.agent.get(fr(`/guests/${ids.Priya}/selfie2`)).expect(200).expect('Content-Type', /image\/jpeg/)
    await A.agent.get(fr(`/guests/${ids.Arun}/selfie2`)).expect(404)
    // Before any guest's photo has been read, nothing is recorded: the photo stays to be read.
    await add(0, [PRIYA]).expect(200)
    expect((await people()).pending).toHaveLength(4)
  })

  it('only registered guests are recognised: sure, doubtful, and nothing about anyone else', async () => {
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Priya, descriptor: PRIYA, descriptor2: PRIYA_SIDE }).expect(200)
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Arun, descriptor: ARUN }).expect(200)
    expect((await people()).selfies).toEqual([])
    await add(0, [PRIYA, ARUN, STRANGER]).expect(200)
    await add(1, [face(1, 0.53)]).expect(200) // only just like Priya
    await add(2, [STRANGER]).expect(200)
    await add(3, [face(5, 0.1)]).expect(200) // like her second photo
    expect(await summary()).toEqual([
      [1, 'Priya', 2, 1],
      [2, 'Arun', 1, 0],
    ])
    expect(await detail('Priya')).toEqual([
      [0, false],
      [1, true],
      [3, false],
    ])
    // Each photo also comes with its larger stored copy, to look at closely.
    const shown = (await A.agent.get(fr(`/people/${ids.Priya}`)).expect(200)).body.photos
    expect(shown.every((p: { url: string }) => p.url.startsWith('/api/v1/files/'))).toBe(true)
    expect(await people()).toMatchObject({ scanned: 4, pending: [] })
    expect(await prisma.faceMatch.count()).toBe(4)
    expect(await Promise.all([prisma.facePerson.count(), prisma.facePersonFace.count()])).toEqual([0, 0])
    expect((await A.agent.get(fr()).expect(200)).body.stats).toMatchObject({ scanned: 4 })
    // Doubtful photos are not the guest's yet.
    expect(await reviewPhotos('Priya')).toEqual([0, 3])
    expect((await people()).guests[0].status).toBe('MATCHED')
  })

  it('a tiny or blurry face is never sure', async () => {
    await register('Kala', '98400 44444')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Kala, descriptor: face(30) }).expect(200)
    await add(2, [{ descriptor: face(30), low: true }]).expect(200)
    expect(await detail('Kala')).toEqual([[2, true]])
    await A.agent.delete(fr(`/guests/${ids.Kala}`)).expect(204)
  })

  it('the second check moves a "please check" photo to the guest, and nothing else', async () => {
    await register('Uma', '98400 77777')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Uma, descriptor: face(50) }).expect(200)
    await add(2, [face(50, 0.53)]).expect(200)
    expect(await detail('Uma')).toEqual([[2, true]])
    expect((await A.agent.get(fr(`/people/${ids.Uma}`)).expect(200)).body.photos[0].box).toHaveLength(5)
    // A photo that is not theirs in the list is left alone.
    expect((await A.agent.post(fr(`/people/${ids.Uma}/second-check`)).send({ photoIds: [photos[2], photos[0]] }).expect(200)).body).toEqual({ ok: true, added: 1 })
    expect(await detail('Uma')).toEqual([[2, false]])
    // It is not the studio's own "Yes".
    expect(await prisma.faceMatch.findFirstOrThrow({ where: { faceGuestId: ids.Uma } })).toMatchObject({ doubtful: false, confirmed: false })
    await A.agent.delete(fr(`/guests/${ids.Uma}`)).expect(204)
  })

  it('a sure photo the second check does not agree with waits for the studio, however often it is read', async () => {
    await register('Vani', '98400 88888')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Vani, descriptor: face(60) }).expect(200)
    const shown = async () => (await A.agent.get(fr(`/people/${ids.Vani}`)).expect(200)).body.photos.map((p: { photoId: string; doubtful: boolean; check?: boolean }) => [photos.indexOf(p.photoId), p.doubtful, Boolean(p.check)])
    await add(2, [face(60, 0.45)]).expect(200) // sure, but not closely
    await add(3, [STRANGER, face(60, 0.2)]).expect(200) // closely (beside Priya, who has the first place)
    expect(await shown()).toEqual([
      [2, false, true],
      [3, false, false],
    ])
    expect((await A.agent.post(fr(`/people/${ids.Vani}/second-check`)).send({ photoIds: [], doubtIds: [photos[2]] }).expect(200)).body).toEqual({ ok: true, added: 0, held: 1 })
    await add(2, [face(60, 0.45)]).expect(200)
    expect(await shown()).toEqual([
      [2, true, false],
      [3, false, false],
    ])
    // The second check can't bring it back by itself; the studio's "Yes" does.
    expect((await A.agent.post(fr(`/people/${ids.Vani}/second-check`)).send({ photoIds: [photos[2]] }).expect(200)).body).toEqual({ ok: true, added: 0 })
    await A.agent.post(fr(`/people/${ids.Vani}/confirm`)).send({ photoIds: [photos[2]] }).expect(200)
    expect(await shown()).toEqual([
      [2, false, false],
      [3, false, false],
    ])
    await A.agent.delete(fr(`/guests/${ids.Vani}`)).expect(204)
  })

  it('a newcomer who is clearly that face takes it out of the earlier guest’s "please check"', async () => {
    await register('Sam', '98400 55555')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Sam, descriptor: face(40) }).expect(200)
    await add(2, [face(40, 0.53)]).expect(200)
    expect(await detail('Sam')).toEqual([[2, true]])
    await register('Tom', '98400 66666')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Tom, descriptor: face(40, 0.53) }).expect(200)
    await add(2, [face(40, 0.53)]).expect(200)
    expect(await detail('Tom')).toEqual([[2, false]])
    expect(await detail('Sam')).toEqual([])
    await A.agent.delete(fr(`/guests/${ids.Sam}`)).expect(204)
    await A.agent.delete(fr(`/guests/${ids.Tom}`)).expect(204)
  })

  it('"Yes" makes a doubtful photo theirs; "Not this person" keeps a photo off for good', async () => {
    await A.agent.post(fr(`/people/${ids.Priya}/confirm`)).send({ photoIds: [photos[1]] }).expect(200)
    expect(await reviewPhotos('Priya')).toEqual([0, 1, 3])
    const after = (await A.agent.delete(fr(`/people/${ids.Priya}/photos/${photos[3]}`)).expect(200)).body
    expect(after.guest).toMatchObject({ photos: 2, doubtful: 0 })
    await add(3, [face(5, 0.1)]).expect(200)
    expect(await reviewPhotos('Priya')).toEqual([0, 1])
    await A.agent.delete(fr(`/people/${ids.Priya}/photos/${photos[3]}`)).expect(404)
  })

  it('a guest who registers later has the photos read again, for them only', async () => {
    await register('Meena', '98400 33333')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Meena, descriptor: MEENA }).expect(200)
    expect((await people()).pending).toHaveLength(4)
    await add(2, [MEENA, STRANGER]).expect(200)
    await add(3, [face(5, 0.1)]).expect(200)
    await add(0, [PRIYA, ARUN]).expect(200)
    await add(1, [face(1, 0.53)]).expect(200)
    expect((await people()).pending).toEqual([])
    expect(await summary()).toEqual([
      [1, 'Priya', 2, 0],
      [2, 'Arun', 1, 0],
      [3, 'Meena', 1, 0],
    ])
  })

  it('lists each guest’s originals; sends the gallery with sure photos only; the ZIP downloads', async () => {
    const originals = (await A.agent.get(fr('/people/originals')).expect(200)).body
    expect(originals.event).toBe('Wedding')
    expect(originals.guests.map((g: { number: number; name: string; photos: { originalName: string }[] }) => [g.number, g.name, g.photos.map((p) => p.originalName)])).toEqual([
      [1, 'Priya', ['P0.png', 'P1.png']],
      [2, 'Arun', ['P0.png']],
      [3, 'Meena', ['P2.png']],
    ])
    await A.agent.post(fr(`/guests/${ids.Priya}/send`)).send({}).expect(409)
    await A.agent.post(fr(`/guests/${ids.Priya}/reviewed`)).expect(200)
    const sent = (await A.agent.post(fr(`/guests/${ids.Priya}/send`)).send({}).expect(200)).body
    expect(sent.link).toContain('wa.me/919840011111')
    const token = (await prisma.faceGuest.findUniqueOrThrow({ where: { id: ids.Priya } })).galleryToken
    expect((await pub().get(`/api/v1/public/face-gallery/${token}`).expect(200)).body.photos).toHaveLength(2)
    const zip = await A.agent
      .get(fr(`/people/${ids.Priya}/zip`))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })
      .expect(200)
    expect((zip.body as Buffer).subarray(0, 2).toString()).toBe('PK')
  })

  it('another studio sees nothing; bad data is refused; folders must be this event’s', async () => {
    await B.agent.get(fr('/people')).expect(404)
    await B.agent.get(fr(`/people/${ids.Priya}`)).expect(404)
    await B.agent.get(fr('/people/originals')).expect(404)
    await B.agent.get(fr(`/people/${ids.Priya}/zip`)).expect(404)
    await A.agent.post(fr('/people/photo')).send({ photoId: photos[0], aspect: 1, faces: [{ box, descriptor: 'AAAA' }] }).expect(400)
    await A.agent.post(fr('/people/folders')).send({ folderIds: ['3b241101-e2bb-4255-8caf-4136c566a962'] }).expect(400)
    const extra = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Reception' }).expect(201)).body
    await A.agent.post(fr('/people/folders')).send({ folderIds: [extra.id] }).expect(200)
    expect((await A.agent.get(fr()).expect(200)).body.setup.scanFolderIds).toContain(extra.id)
  })

  it('there is no scan route, and clean-up has nothing stale', async () => {
    await A.agent.post(fr('/scan')).expect(404)
    expect(await app.get(FaceJobsService).cleanup()).toEqual({ matches: 0 })
  })

  it('a deleted photo leaves its guests; deleting a guest closes the numbering up', async () => {
    await A.agent.delete(`/api/v1/selections/${project.id}/photos/${photos[1]}`).expect(200)
    await app.get(FaceJobsService).cleanup()
    expect((await summary())[0]).toEqual([1, 'Priya', 1, 0])
    await A.agent.delete(fr(`/guests/${ids.Priya}`)).expect(204)
    expect(await summary()).toEqual([
      [1, 'Arun', 1, 0],
      [2, 'Meena', 1, 0],
    ])
    expect(await prisma.faceGuestFace.count()).toBe(2)
  })

  it('"Delete all" on the please-check screen: every listed please-check photo is taken from the guest, nothing else', async () => {
    // A guest with one sure photo and three to check, in photos of their own.
    const folderId = (await prisma.photo.findUniqueOrThrow({ where: { id: photos[0] } })).folderId
    const start = photos.length
    for (let i = 0; i < 4; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 30 + i * 40, g: 200, b: 40 } } }).png().toBuffer()
      photos.push((await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folderId ?? '').attach('file', png, `D${i}.png`).expect(201)).body.id)
    }
    await register('Dev', '98400 66666')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Dev, descriptor: face(40) }).expect(200)
    await add(start, [face(40)]).expect(200)
    for (let i = 1; i < 4; i++) await add(start + i, [{ descriptor: face(40), low: true }]).expect(200)
    const others = await summary()
    expect((await A.agent.get(fr(`/people/${ids.Dev}`)).expect(200)).body.guest).toMatchObject({ photos: 1, doubtful: 3 })

    const reject = (guest: string, photoIds: string[], agent = A.agent) => agent.post(fr(`/people/${ids[guest]}/reject`)).send({ photoIds })
    // The screen lists the photos to check; one sure photo in the list is left alone, as it is not "to check".
    const done = (await reject('Dev', [photos[start], photos[start + 1], photos[start + 2]]).expect(200)).body
    expect(done.guest).toMatchObject({ photos: 1, doubtful: 1 })
    const rows = await prisma.faceMatch.findMany({ where: { faceGuestId: ids.Dev }, orderBy: { createdAt: 'asc' } })
    const row = (i: number) => rows.find((m) => m.photoId === photos[start + i])
    expect(row(0)).toMatchObject({ removed: false, doubtful: false })
    expect(row(1)).toMatchObject({ removed: true, doubtful: false })
    expect(row(2)).toMatchObject({ removed: true, doubtful: false })
    expect(row(3)).toMatchObject({ removed: false, doubtful: true })
    // The same list again changes nothing.
    expect((await reject('Dev', [photos[start + 1], photos[start + 2]]).expect(200)).body.guest).toMatchObject({ photos: 1, doubtful: 1 })
    // As with "Not this person", a rejected photo stays off when the photos are read again.
    await add(start + 1, [{ descriptor: face(40), low: true }]).expect(200)
    expect((await A.agent.get(fr(`/people/${ids.Dev}`)).expect(200)).body.guest).toMatchObject({ photos: 1, doubtful: 1 })
    // The last one to check.
    expect((await reject('Dev', [photos[start + 3]]).expect(200)).body.guest).toMatchObject({ photos: 1, doubtful: 0 })
    // Other guests are untouched.
    expect(await summary()).toEqual([...others.slice(0, -1), [others.length, 'Dev', 1, 0]])

    // Another studio cannot; the list must have at least one photo and real ids.
    await reject('Dev', [photos[start + 3]], B.agent).expect(404)
    await reject('Dev', []).expect(400)
    await A.agent.post(fr(`/people/${ids.Dev}/reject`)).send({ photoIds: ['not-an-id'] }).expect(400)
    await A.agent.delete(fr(`/guests/${ids.Dev}`)).expect(204)
  })

  it('removing the setup removes all face data', async () => {
    await A.agent.delete(fr()).expect(204)
    expect(await Promise.all([prisma.faceGuest.count(), prisma.faceMatch.count(), prisma.facePeoplePhoto.count()])).toEqual([0, 0, 0])
  })
})
