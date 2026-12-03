import './face-people-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { FaceJobsService } from '../src/face-recognition/face-jobs.service'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// The People page (FACE_PEOPLE_ENABLED): the browser's face data is grouped, named from selfies,
// corrected, and the guest's gallery follows. No face model runs here: faces are given as numbers.

/** A "face": 128 numbers, all zero but one. Two different spots are about 0.85 apart. */
const face = (spot: number, nudge = 0) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  out.writeFloatLE(nudge, 127 * 4)
  return out.toString('base64')
}
const PRIYA = face(1)
const PRIYA_AGAIN = face(1, 0.2)
const ARUN = face(2)
const box = [0.2, 0.2, 0.3, 0.4]

describe('Face Recognition: People page', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let project: { id: string }
  let code: string
  let photos: string[] = []
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const people = async () => (await A.agent.get(fr('/people')).expect(200)).body
  const add = (i: number, faces: string[]) => A.agent.post(fr('/people/photo')).send({ photoId: photos[i], aspect: 1.33, faces: faces.map((descriptor) => ({ box, descriptor })) })
  const guests = async () => (await A.agent.get(fr('/guests')).expect(200)).body
  const matches = async (guestId: string) => (await A.agent.get(fr(`/guests/${guestId}/review`)).expect(200)).body.matches.map((m: { photoId: string }) => m.photoId).sort()
  const named = async (name: string) => (await people()).people.find((p: { guestName: string | null; name: string }) => p.guestName === name || p.name === name)
  let guestId: string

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
    delete process.env.FACE_PEOPLE_ENABLED
    await app?.close()
  })

  it('is listed in /auth/me; a guest registers without Amazon', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toMatchObject({ faceRecognitionLive: true, facePeople: true })
    const selfie = await sharp({ create: { width: 400, height: 400, channels: 3, background: { r: 200, g: 150, b: 120 } } }).jpeg().toBuffer()
    // No FACE_AWS keys are set: registering must not call Amazon.
    await pub().post(`/api/v1/public/face/${code}/register`).field('name', 'Priya').field('phone', '98400 11111').field('consent', 'true').field('deviceId', 'device-aaaaaaaaaaaaaaaa').attach('selfie', selfie, 'me.jpg').expect(201)
    guestId = (await guests())[0].id
    const list = await people()
    expect(list).toMatchObject({ scanned: 0, noFace: 0, people: [] })
    expect(list.pending).toHaveLength(4)
    expect(list.selfies).toEqual([{ guestId, url: fr(`/guests/${guestId}/selfie`) }])
  })

  it('groups faces that look alike, once per photo', async () => {
    await add(0, [PRIYA, ARUN]).expect(200)
    await add(1, [PRIYA_AGAIN]).expect(200)
    await add(2, []).expect(200)
    await add(1, [ARUN]).expect(200) // already read: ignored
    const list = await people()
    expect(list).toMatchObject({ scanned: 3, noFace: 1 })
    expect(list.pending.map((p: { photoId: string }) => p.photoId)).toEqual([photos[3]])
    expect(list.people.map((p: { number: number; photos: number }) => [p.number, p.photos])).toEqual([
      [1, 2],
      [2, 1],
    ])
    expect((await A.agent.get(fr()).expect(200)).body.stats).toMatchObject({ scanned: 3, faces: 3 })
  })

  it('a selfie names the right group and fills the gallery list; later photos follow', async () => {
    await A.agent.post(fr('/people/selfie')).send({ guestId, descriptor: PRIYA }).expect(200)
    expect((await people()).selfies).toEqual([])
    expect(await named('Priya')).toMatchObject({ number: 1, photos: 2, guestStatus: 'MATCHED' })
    expect(await matches(guestId)).toEqual([photos[0], photos[1]].sort())
    await add(3, [PRIYA]).expect(200)
    expect(await matches(guestId)).toEqual([photos[0], photos[1], photos[3]].sort())
  })

  it('"Not this person" moves the face to its own group and out of the gallery; merge puts it back', async () => {
    const priya = await named('Priya')
    const after = (await A.agent.delete(fr(`/people/${priya.id}/photos/${photos[3]}`)).expect(200)).body
    expect(after.person.photos).toBe(2)
    expect(await matches(guestId)).toEqual([photos[0], photos[1]].sort())
    // The split group is not named again from the selfie.
    await A.agent.post(fr('/people/link')).expect(200)
    const split = (await people()).people.find((p: { number: number }) => p.number === 3)
    expect(split.guestId).toBeNull()
    await A.agent.post(fr(`/people/${priya.id}/merge`)).send({ fromId: split.id }).expect(200)
    expect(await matches(guestId)).toEqual([photos[0], photos[1], photos[3]].sort())
    expect((await people()).people).toHaveLength(2)
  })

  it('a name stays on its person; the studio can unlink a wrong guest for good', async () => {
    const arun = (await people()).people.find((p: { number: number }) => p.number === 2)
    await A.agent.put(fr(`/people/${arun.id}`)).send({ name: ' Arun ' }).expect(200)
    expect((await named('Arun')).number).toBe(2)
    const priya = await named('Priya')
    await A.agent.put(fr(`/people/${priya.id}`)).send({ guestId: null }).expect(200)
    await A.agent.post(fr('/people/link')).expect(200)
    expect(await named('Priya')).toBeUndefined()
    expect(await matches(guestId)).toEqual([])
    await A.agent.put(fr(`/people/${priya.id}`)).send({ guestId }).expect(200)
    expect(await matches(guestId)).toHaveLength(3)
  })

  it('send works as before after review; the ZIP downloads', async () => {
    await A.agent.post(fr(`/guests/${guestId}/send`)).send({}).expect(409)
    await A.agent.post(fr(`/guests/${guestId}/reviewed`)).expect(200)
    const sent = (await A.agent.post(fr(`/guests/${guestId}/send`)).send({}).expect(200)).body
    expect(sent.link).toContain('wa.me/919840011111')
    const priya = await named('Priya')
    const zip = await A.agent.get(fr(`/people/${priya.id}/zip`)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    }).expect(200)
    expect((zip.body as Buffer).subarray(0, 2).toString()).toBe('PK')
  })

  it('another studio sees nothing; bad face data is refused', async () => {
    const priya = await named('Priya')
    await B.agent.get(fr('/people')).expect(404)
    await B.agent.get(fr(`/people/${priya.id}`)).expect(404)
    await B.agent.get(fr(`/people/${priya.id}/zip`)).expect(404)
    await A.agent.post(fr('/people/photo')).send({ photoId: photos[0], aspect: 1, faces: [{ box, descriptor: 'AAAA' }] }).expect(400)
  })

  it('Amazon scanning is not run', async () => {
    await A.agent.post(fr('/scan')).expect(404)
    expect(await app.get(FaceJobsService).cleanup()).toEqual({ photos: 0, matches: 0 })
  })

  it('a deleted photo leaves the groups; deleting the guest deletes their face group', async () => {
    await A.agent.delete(`/api/v1/selections/${project.id}/photos/${photos[1]}`).expect(200)
    await app.get(FaceJobsService).cleanup()
    expect((await named('Priya')).photos).toBe(2)
    expect((await people()).scanned).toBe(3)
    await A.agent.delete(fr(`/guests/${guestId}`)).expect(204)
    expect((await people()).people.map((p: { number: number }) => p.number)).toEqual([2])
    expect(await prisma.faceGuestFace.count()).toBe(0)
  })

  it('removing the setup removes all face data', async () => {
    await A.agent.delete(fr()).expect(204)
    expect(await Promise.all([prisma.facePerson.count(), prisma.facePersonFace.count(), prisma.facePeoplePhoto.count()])).toEqual([0, 0, 0])
  })
})
