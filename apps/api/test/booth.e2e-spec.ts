import './face-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// The selfie booth: the studio turns it on, a tablet that is not signed in adds photos, the guest downloads
// theirs with a private link. Booth photos are ordinary photos of the event.

const jpeg = (r: number, g: number, b: number) => sharp({ create: { width: 900, height: 1200, channels: 3, background: { r, g, b } } }).jpeg().toBuffer()

describe('Selfie booth', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let P: SignedUp
  let project: { id: string }
  let code: string
  let token: string
  const pub = () => request(app.getHttpServer())
  const booth = (path = '') => `/api/v1/face-recognition/${project.id}/booth${path}`
  const take = (buf: Buffer, c = code) => pub().post(`/api/v1/public/booth/${c}/photos`).attach('photo', buf, 'booth.jpg')

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app) // VIP
    B = await signup(app) // VIP
    P = await signup(app, { plan: 'PRO' })
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  it('is off with no link until the studio turns it on; only the owner may', async () => {
    const before = (await A.agent.get(booth()).expect(200)).body
    expect(before).toMatchObject({ enabled: false, url: null, photos: 0, defaultTitle: 'Meena & Arun' })
    await B.agent.get(booth()).expect(404)
    await P.agent.get(booth()).expect(403)
    await pub().get(booth()).expect(401)
    const on = (await A.agent.put(booth()).send({ enabled: true, title: '' }).expect(200)).body
    expect(on.url).toMatch(/\/b\/[A-Za-z0-9_-]{22,}$/)
    code = on.url.split('/b/')[1]
  })

  it('the tablet sees the names, and its photo joins the event', async () => {
    const page = (await pub().get(`/api/v1/public/booth/${code}`).expect(200)).body
    expect(page).toMatchObject({ open: true, title: 'Meena & Arun' })
    expect(JSON.stringify(page)).not.toContain(project.id)
    token = (await take(await jpeg(200, 30, 30)).expect(201)).body.token
    expect(token).toMatch(/^[A-Za-z0-9_-]{22,}$/)

    const after = (await A.agent.get(booth()).expect(200)).body
    expect(after.photos).toBe(1)
    await A.agent.get(after.recent[0].thumbUrl).expect(200)
    // In its own folder, which Face Recognition looks in.
    const event = (await A.agent.get(`/api/v1/face-recognition/${project.id}`).expect(200)).body
    const folder = event.folders.find((f: { name: string }) => f.name === 'Selfie booth')
    expect(folder).toMatchObject({ photos: 1 })
    expect(event.setup.scanFolderIds).toContain(folder.id)

    // A second photo goes into the same folder, once.
    const second = await jpeg(30, 30, 200)
    const link = (await take(second).expect(201)).body.token
    // Sent again because the answer was lost: the same link, and no second photo.
    expect((await take(second).expect(201)).body.token).toBe(link)
    const again = (await A.agent.get(`/api/v1/face-recognition/${project.id}`).expect(200)).body
    expect(again.folders.filter((f: { name: string }) => f.name === 'Selfie booth')).toHaveLength(1)
    expect(again.folders.find((f: { name: string }) => f.name === 'Selfie booth')).toMatchObject({ photos: 2 })
    expect(again.setup.scanFolderIds.filter((i: string) => i === folder.id)).toHaveLength(1)
  })

  it('the guest downloads their photo as a JPEG with the private link', async () => {
    const dto = (await pub().get(`/api/v1/public/booth-photo/${token}`).expect(200)).body
    expect(dto).toMatchObject({ title: 'Meena & Arun' })
    const img = await pub().get(dto.imageUrl).expect(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    const down = await pub().get(dto.downloadUrl).expect(200)
    expect(down.headers['content-disposition']).toContain('attachment')
    await pub().get('/api/v1/public/booth-photo/not-a-real-token-000000000').expect(404)
  })

  it('takes only real photos, and nothing while it is off or with an old link', async () => {
    await take(Buffer.from('not a photo')).expect(422)
    await A.agent.put(booth()).send({ enabled: false, title: 'M & A' }).expect(200)
    expect((await pub().get(`/api/v1/public/booth/${code}`).expect(200)).body).toMatchObject({ open: false, title: 'M & A' })
    await take(await jpeg(10, 10, 10)).expect(409)
    await A.agent.put(booth()).send({ enabled: true, title: 'M & A' }).expect(200)
    const fresh = (await A.agent.post(booth('/new-link')).expect(201)).body
    expect(fresh.url).not.toContain(code)
    await take(await jpeg(10, 10, 10)).expect(404)
    // A photo already taken keeps its download link.
    await pub().get(`/api/v1/public/booth-photo/${token}`).expect(200)
  })

  it('a deleted photo is gone from the booth and its link', async () => {
    const row = await prisma.boothPhoto.findUniqueOrThrow({ where: { token } })
    await A.agent.delete(`/api/v1/selections/${project.id}/photos/${row.photoId}`).expect((r) => expect([200, 204]).toContain(r.status))
    await pub().get(`/api/v1/public/booth-photo/${token}`).expect(404)
    expect((await A.agent.get(booth()).expect(200)).body.photos).toBe(1)
  })
})
