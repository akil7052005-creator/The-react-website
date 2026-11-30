import sharp from 'sharp'
import { FaceProviderBusy, RekognitionProvider } from '../src/face-recognition/face-provider'

// The Amazon Rekognition calls, with fetch replaced: signed requests to ap-south-1, WebP converted to
// JPEG, results read back, busy errors marked for retry. No AWS account is touched.

describe('Rekognition provider', () => {
  const env = { ...process.env }
  const calls: { url: string; init: RequestInit }[] = []
  let reply: { status: number; body: object } = { status: 200, body: {} }

  beforeAll(() => {
    process.env.FACE_AWS_ACCESS_KEY_ID = 'AKIATESTTESTTEST'
    process.env.FACE_AWS_SECRET_ACCESS_KEY = 'secret-secret-secret'
    jest.resetModules()
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify(reply.body), { status: reply.status })
    }) as unknown as typeof fetch
  })
  afterAll(() => {
    process.env = env
  })

  it('signs IndexFaces for ap-south-1 and sends a JPEG copy of a WebP photo', async () => {
    reply = { status: 200, body: { FaceRecords: [{ Face: { FaceId: 'f-1' } }, { Face: { FaceId: 'f-2' } }] } }
    const webp = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#c33' } }).webp().toBuffer()
    const p = new RekognitionProvider()
    expect(p.configured()).toBe(true)
    expect(await p.indexPhoto('wedmanage-x', webp, 'photo-1')).toEqual(['f-1', 'f-2'])
    const { url, init } = calls.at(-1)!
    expect(url).toBe('https://rekognition.ap-south-1.amazonaws.com/')
    const h = init.headers as Record<string, string>
    expect(h['x-amz-target']).toBe('RekognitionService.IndexFaces')
    expect(h.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIATESTTESTTEST\/\d{8}\/ap-south-1\/rekognition\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/)
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({ CollectionId: 'wedmanage-x', ExternalImageId: 'photo-1', MaxFaces: 100 })
    const sent = Buffer.from(body.Image.Bytes, 'base64')
    expect((await sharp(sent).metadata()).format).toBe('jpeg')
    expect(JSON.stringify(init)).not.toContain('secret-secret-secret')
  })

  it('searches with the threshold; no face in the selfie means no matches', async () => {
    reply = { status: 200, body: { FaceMatches: [{ Similarity: 98.234, Face: { FaceId: 'f-1' } }] } }
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#333' } }).jpeg().toBuffer()
    const p = new RekognitionProvider()
    expect(await p.searchBySelfie('c', jpeg, 92)).toEqual([{ faceId: 'f-1', similarity: 98.2 }])
    expect(JSON.parse(String(calls.at(-1)!.init.body)).FaceMatchThreshold).toBe(92)
    reply = { status: 400, body: { __type: 'InvalidParameterException' } }
    expect(await p.searchBySelfie('c', jpeg, 92)).toEqual([])
  })

  it('throttling is "busy" (retried later); a missing collection on delete is fine', async () => {
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#333' } }).jpeg().toBuffer()
    const p = new RekognitionProvider()
    reply = { status: 400, body: { __type: 'com.amazonaws#ProvisionedThroughputExceededException' } }
    await expect(p.indexPhoto('c', jpeg, 'x')).rejects.toBeInstanceOf(FaceProviderBusy)
    reply = { status: 400, body: { __type: 'ResourceNotFoundException' } }
    await expect(p.deleteCollection('c')).resolves.toBeUndefined()
    reply = { status: 400, body: { __type: 'ResourceAlreadyExistsException' } }
    await expect(p.ensureCollection('c')).resolves.toBeUndefined()
  })
})
