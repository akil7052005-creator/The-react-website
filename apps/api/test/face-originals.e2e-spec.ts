import './face-people-flag-on'
import { createHash } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { StorageService } from '../src/infra/storage.service'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// "Send photos to all guests": the originals of the guests' matched photos, and only those, are uploaded;
// the guest's link then downloads them as they are. Faces are given as numbers: no face model runs here.

const face = (spot: number, nudge = 0) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  out.writeFloatLE(nudge, 127 * 4)
  return out.toString('base64')
}
const PRIYA = face(1)
const ARUN = face(2)
const STRANGER = face(20)
const boxOf = (k: number) => [0.04 + k * 0.32, 0.2, 0.28, 0.4]
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const binary: Parameters<request.Test['parse']>[0] = (res, cb) => {
  const chunks: Buffer[] = []
  res.on('data', (c: Buffer) => chunks.push(c))
  res.on('end', () => cb(null, Buffer.concat(chunks)))
}

describe('Face Recognition: originals for the guests', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let project: { id: string }
  let code: string
  let original: Buffer
  let other: Buffer
  let folderId: string
  const photos: string[] = []
  const ids: Record<string, string> = {}
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const list = async () => (await A.agent.get(fr('/people/originals')).expect(200)).body
  const body = (i: number, file = original, ext = 'png') => ({ photoId: photos[i], ext, size: file.length, sha256: sha(file) })
  const picture = (r: number) => sharp({ create: { width: 400, height: 400, channels: 3, background: { r, g: 150, b: 120 } } }).jpeg().toBuffer()
  const stored = () => prisma.storedFile.findMany({ where: { storageKey: { startsWith: 'originals/' }, deletedAt: null } })
  const add = (i: number, faces: string[]) => A.agent.post(fr('/people/photo')).send({ photoId: photos[i], aspect: 1.33, faces: faces.map((d, k) => ({ box: boxOf(k), descriptor: d })) }).expect(200)
  const addPhoto = async (file: Buffer, name: string): Promise<string> => (await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folderId).attach('file', file, name).expect(201)).body.id

  async function register(name: string, phone: string) {
    await pub().post(`/api/v1/public/face/${code}/register`).field('name', name).field('phone', phone).field('consent', 'true').field('deviceId', `device-${name.toLowerCase()}-aaaaaaaaaaaa`).attach('selfie', await picture(200), 'me.jpg').expect(201)
    ids[name] = (await prisma.faceGuest.findFirstOrThrow({ where: { name } })).id
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app) // VIP
    B = await signup(app)
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    folderId = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body.id
    for (let i = 0; i < 3; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 60, g: 90, b: 90 } } }).png().toBuffer()
      if (i === 0) original = png
      if (i === 1) other = png
      photos.push(await addPhoto(png, `P${i}.png`))
    }
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    code = dto.code
    await A.agent.put(fr()).send({ ...dto.setup, enabled: true }).expect(200)
    await register('Priya', '98400 11111')
    await register('Arun', '98400 22222')
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Priya, descriptor: PRIYA }).expect(200)
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids.Arun, descriptor: ARUN }).expect(200)
    await add(0, [PRIYA, ARUN])
    await add(1, [face(1, 0.53)]) // only just like Priya: "please check"
    await add(2, [STRANGER])
  })
  afterAll(async () => {
    restoreFaceFlag()
    await app?.close()
  })

  it('lists who gets what: thumbnails, status and the photos waiting for "Yes"', async () => {
    const { guests } = await list()
    expect(guests.map((g: { name: string; status: string; doubtful: number; photos: { photoId: string; uploaded: boolean }[] }) => [g.name, g.status, g.doubtful, g.photos.map((p) => [photos.indexOf(p.photoId), p.uploaded])])).toEqual([
      ['Priya', 'MATCHED', 1, [[0, false]]],
      ['Arun', 'MATCHED', 0, [[0, false]]],
    ])
    expect(guests[0].photos[0].thumbUrl).toMatch(/^\/api\/v1\/files\//)
  })

  it('refuses anything but a guest’s matched photo', async () => {
    const sign = (b: object, who = A) => who.agent.post(fr('/people/originals/sign')).send(b)
    await sign(body(1)).expect(404) // still "please check"
    await sign(body(2)).expect(404) // nobody's
    await sign(body(0), B).expect(404) // another studio
    await sign(body(0, original, 'exe')).expect(400)
    await sign({ ...body(0), size: 51 * 1024 * 1024 }).expect(400)
    await sign(body(0, other)).expect(400) // another file: not this photo's original
    await A.agent.post(fr('/people/originals/done')).send(body(0)).expect(400) // nothing uploaded yet
    expect(await stored()).toEqual([])
  })

  it('a full plan refuses the upload', async () => {
    const { plan } = await prisma.subscription.findUniqueOrThrow({ where: { studioId: A.studioId }, include: { plan: true } })
    await prisma.plan.update({ where: { id: plan.id }, data: { limits: { ...(plan.limits as object), storageGb: 0 } } })
    const res = await A.agent.post(fr('/people/originals/sign')).send(body(0)).expect(402)
    expect(res.body.error.code).toBe('PLAN_LIMIT')
    await prisma.plan.update({ where: { id: plan.id }, data: { limits: plan.limits as object } })
  })

  it('uploads a matched photo’s original once', async () => {
    const signed = (await A.agent.post(fr('/people/originals/sign')).send(body(0)).expect(200)).body
    expect(signed.uploaded).toBe(false)
    expect(signed.put.url).toContain('/api/v1/uploads/local/')
    await pub().put(signed.put.url).set(signed.put.headers).send(original).expect(200)
    await A.agent.post(fr('/people/originals/done')).send(body(0)).expect(200)
    expect((await stored()).map((f) => [f.size, f.mimeType, f.originalName])).toEqual([[original.length, 'image/png', 'P0.png']])
    expect((await A.agent.post(fr('/people/originals/sign')).send(body(0)).expect(200)).body).toEqual({ uploaded: true })
    expect((await list()).guests.map((g: { photos: { uploaded: boolean }[] }) => g.photos[0].uploaded)).toEqual([true, true])
  })

  it('the guest’s link downloads the original, byte for byte, alone and in the ZIP', async () => {
    await A.agent.post(fr(`/guests/${ids.Priya}/reviewed`)).expect(200)
    await A.agent.post(fr(`/guests/${ids.Priya}/send`)).send({}).expect(200)
    const token = (await prisma.faceGuest.findUniqueOrThrow({ where: { id: ids.Priya } })).galleryToken
    const gallery = (await pub().get(`/api/v1/public/face-gallery/${token}`).expect(200)).body
    const file = await pub().get(gallery.photos[0].downloadUrl).buffer(true).parse(binary).expect(200)
    expect(file.headers['content-type']).toBe('image/png')
    expect(file.headers['content-disposition']).toContain('attachment')
    expect(sha(file.body as Buffer)).toBe(sha(original))
    // What is shown on the page stays the small (watermarked) copy.
    const view = await pub().get(gallery.photos[0].viewUrl).buffer(true).parse(binary).expect(200)
    expect(sha(view.body as Buffer)).not.toBe(sha(original))
    // Stored, not compressed: the original's bytes sit inside the ZIP as they are.
    const zip = await pub().get(gallery.zipUrl).buffer(true).parse(binary).expect(200)
    expect((zip.body as Buffer).includes(original)).toBe(true)
  })

  it('a ZIP of many originals holds every one of them', async () => {
    const files = [original]
    for (let i = 3; i < 14; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 15, g: 40, b: 90 } } }).png().toBuffer()
      files.push(png)
      photos.push(await addPhoto(png, `P${i}.png`))
      await add(i, [PRIYA])
      const signed = (await A.agent.post(fr('/people/originals/sign')).send(body(i, png)).expect(200)).body
      await pub().put(signed.put.url).set(signed.put.headers).send(png).expect(200)
      await A.agent.post(fr('/people/originals/done')).send(body(i, png)).expect(200)
    }
    await A.agent.post(fr(`/guests/${ids.Priya}/reviewed`)).expect(200)
    const token = (await prisma.faceGuest.findUniqueOrThrow({ where: { id: ids.Priya } })).galleryToken
    const gallery = (await pub().get(`/api/v1/public/face-gallery/${token}`).expect(200)).body
    expect(gallery.photos).toHaveLength(files.length)
    const zip = (await pub().get(gallery.zipUrl).buffer(true).parse(binary).expect(200)).body as Buffer
    expect(files.filter((f) => !zip.includes(f))).toEqual([])
  })

  it('deleting the setup deletes the originals too; the wedding photos stay', async () => {
    const files = await stored()
    await A.agent.delete(fr()).expect(204)
    for (const f of files) expect(await app.get(StorageService).size(f.storageKey)).toBeNull()
    expect(await stored()).toEqual([])
    expect(await prisma.photo.count({ where: { selectionId: project.id, deletedAt: null } })).toBe(photos.length)
    expect((await prisma.photo.findUniqueOrThrow({ where: { id: photos[0] } })).originalFileId).toBeNull()
  })
})
