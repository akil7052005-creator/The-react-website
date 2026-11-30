import { createHash, createHmac } from 'node:crypto'
import { Logger } from '@nestjs/common'
import sharp from 'sharp'
import { config } from '../config'

// The face-matching service behind one small interface, so Amazon Rekognition can later be swapped for
// a self-hosted model (InsightFace / CompreFace) without touching the rest of Face Recognition.
// Images are only read: a copy is sent for analysis; nothing is written back to any photo.

export interface DetectedFace {
  /** Share of the image (0–1). */
  width: number
  height: number
  /** 0–100 */
  sharpness: number
  brightness: number
}

export interface FaceProvider {
  readonly name: string
  /** Credentials present (Rekognition) or always (stand-in). */
  configured(): boolean
  ensureCollection(collectionId: string): Promise<void>
  /** Faces in a selfie, for the quality check. */
  detectFaces(image: Buffer): Promise<DetectedFace[]>
  /** Adds the faces in a photo to the collection; returns their face ids. */
  indexPhoto(collectionId: string, image: Buffer, photoId: string): Promise<string[]>
  /** Faces in the collection like the (largest) face in the selfie, at or above the threshold. */
  searchBySelfie(collectionId: string, selfie: Buffer, threshold: number): Promise<{ faceId: string; similarity: number }[]>
  deleteFaces(collectionId: string, faceIds: string[]): Promise<void>
  deleteCollection(collectionId: string): Promise<void>
}

export const FACE_PROVIDER = Symbol('FACE_PROVIDER')

/** A provider error worth trying again later (rate limit, network, server). */
export class FaceProviderBusy extends Error {}

/** Rekognition reads JPEG and PNG only: anything else (our WebP previews) is converted in memory. */
export async function asJpegOrPng(image: Buffer): Promise<Buffer> {
  const meta = await sharp(image).metadata()
  if (meta.format === 'jpeg' || meta.format === 'png') return image
  return sharp(image).rotate().jpeg({ quality: 90 }).toBuffer()
}

// ---------------------------------------------------------------- Amazon Rekognition (SigV4 over HTTPS)

const sha256hex = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest()

export class RekognitionProvider implements FaceProvider {
  readonly name = 'rekognition'
  private readonly log = new Logger('Rekognition')

  configured() {
    const c = config()
    return Boolean(c.FACE_AWS_ACCESS_KEY_ID && c.FACE_AWS_SECRET_ACCESS_KEY)
  }

  /** One signed call to the Rekognition JSON API. */
  private async call<T>(action: string, body: object): Promise<T> {
    const c = config()
    if (!this.configured()) throw new Error('Face recognition is not configured (FACE_AWS_ACCESS_KEY_ID / FACE_AWS_SECRET_ACCESS_KEY)')
    const region = c.FACE_AWS_REGION
    const host = `rekognition.${region}.amazonaws.com`
    const payload = JSON.stringify(body)
    const now = new Date()
    const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const day = amzDate.slice(0, 8)
    const headers: Record<string, string> = {
      'content-type': 'application/x-amz-json-1.1',
      host,
      'x-amz-date': amzDate,
      'x-amz-target': `RekognitionService.${action}`,
    }
    const signed = Object.keys(headers).sort()
    const canonical = ['POST', '/', '', ...signed.map((h) => `${h}:${headers[h]}`), '', signed.join(';'), sha256hex(payload)].join('\n')
    const scope = `${day}/${region}/rekognition/aws4_request`
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n')
    const key = hmac(hmac(hmac(hmac(`AWS4${c.FACE_AWS_SECRET_ACCESS_KEY}`, day), region), 'rekognition'), 'aws4_request')
    const signature = createHmac('sha256', key).update(toSign).digest('hex')
    let res: Response
    try {
      res = await fetch(`https://${host}/`, {
        method: 'POST',
        headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${c.FACE_AWS_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}` },
        body: payload,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (e) {
      throw new FaceProviderBusy(`Rekognition unreachable: ${(e as Error).message}`)
    }
    const text = await res.text()
    if (res.ok) return (text ? JSON.parse(text) : {}) as T
    const type = String((JSON.parse(text || '{}') as { __type?: string }).__type ?? '').split('#').pop() ?? ''
    const err = Object.assign(new Error(`${action} failed: ${type || res.status}`), { awsType: type })
    if (res.status >= 500 || /Throughput|Throttling|LimitExceeded|ServiceUnavailable/.test(type)) throw Object.assign(new FaceProviderBusy(err.message), { awsType: type })
    throw err
  }

  async ensureCollection(collectionId: string) {
    try {
      await this.call('CreateCollection', { CollectionId: collectionId })
      this.log.log(`collection ${collectionId} created`)
    } catch (e) {
      if ((e as { awsType?: string }).awsType !== 'ResourceAlreadyExistsException') throw e
    }
  }

  async detectFaces(image: Buffer): Promise<DetectedFace[]> {
    const out = await this.call<{ FaceDetails?: { BoundingBox?: { Width?: number; Height?: number }; Quality?: { Sharpness?: number; Brightness?: number } }[] }>('DetectFaces', {
      Image: { Bytes: (await asJpegOrPng(image)).toString('base64') },
      Attributes: ['DEFAULT'],
    })
    return (out.FaceDetails ?? []).map((f) => ({ width: f.BoundingBox?.Width ?? 0, height: f.BoundingBox?.Height ?? 0, sharpness: f.Quality?.Sharpness ?? 0, brightness: f.Quality?.Brightness ?? 0 }))
  }

  async indexPhoto(collectionId: string, image: Buffer, photoId: string) {
    const out = await this.call<{ FaceRecords?: { Face?: { FaceId?: string } }[] }>('IndexFaces', {
      CollectionId: collectionId,
      Image: { Bytes: (await asJpegOrPng(image)).toString('base64') },
      ExternalImageId: photoId,
      MaxFaces: 100,
      QualityFilter: 'AUTO',
      DetectionAttributes: ['DEFAULT'],
    })
    return (out.FaceRecords ?? []).map((r) => r.Face?.FaceId).filter((id): id is string => Boolean(id))
  }

  async searchBySelfie(collectionId: string, selfie: Buffer, threshold: number) {
    try {
      const out = await this.call<{ FaceMatches?: { Similarity?: number; Face?: { FaceId?: string } }[] }>('SearchFacesByImage', {
        CollectionId: collectionId,
        Image: { Bytes: (await asJpegOrPng(selfie)).toString('base64') },
        FaceMatchThreshold: threshold,
        MaxFaces: 4096,
        QualityFilter: 'AUTO',
      })
      return (out.FaceMatches ?? []).filter((m) => m.Face?.FaceId).map((m) => ({ faceId: m.Face!.FaceId!, similarity: Math.round((m.Similarity ?? 0) * 10) / 10 }))
    } catch (e) {
      // No face found in the selfie, or nothing indexed yet: no matches.
      if (['InvalidParameterException', 'ResourceNotFoundException'].includes((e as { awsType?: string }).awsType ?? '')) return []
      throw e
    }
  }

  async deleteFaces(collectionId: string, faceIds: string[]) {
    for (let i = 0; i < faceIds.length; i += 1000) {
      try {
        await this.call('DeleteFaces', { CollectionId: collectionId, FaceIds: faceIds.slice(i, i + 1000) })
      } catch (e) {
        if ((e as { awsType?: string }).awsType !== 'ResourceNotFoundException') throw e
      }
    }
  }

  async deleteCollection(collectionId: string) {
    try {
      await this.call('DeleteCollection', { CollectionId: collectionId })
      this.log.log(`collection ${collectionId} deleted`)
    } catch (e) {
      if ((e as { awsType?: string }).awsType !== 'ResourceNotFoundException') throw e
    }
  }
}

// ---------------------------------------------------------------- stand-in (FACE_PROVIDER=mock; local testing only)

/**
 * For trying the screens on localhost without AWS: every image has one good face; a selfie "matches"
 * every indexed photo at 95%. Never used unless FACE_PROVIDER=mock.
 */
export class MockFaceProvider implements FaceProvider {
  readonly name = 'mock'
  private readonly collections = new Map<string, Map<string, string>>()
  configured() {
    return true
  }
  async ensureCollection(id: string) {
    if (!this.collections.has(id)) this.collections.set(id, new Map())
  }
  async detectFaces(): Promise<DetectedFace[]> {
    return [{ width: 0.4, height: 0.5, sharpness: 90, brightness: 70 }]
  }
  async indexPhoto(collectionId: string, image: Buffer, photoId: string) {
    await this.ensureCollection(collectionId)
    const faceId = sha256hex(Buffer.concat([image.subarray(0, 4096), Buffer.from(photoId)])).slice(0, 32)
    this.collections.get(collectionId)!.set(faceId, photoId)
    return [faceId]
  }
  async searchBySelfie(collectionId: string) {
    return [...(this.collections.get(collectionId)?.keys() ?? [])].map((faceId) => ({ faceId, similarity: 95 }))
  }
  async deleteFaces(collectionId: string, faceIds: string[]) {
    faceIds.forEach((f) => this.collections.get(collectionId)?.delete(f))
  }
  async deleteCollection(collectionId: string) {
    this.collections.delete(collectionId)
  }
}

export function createFaceProvider(): FaceProvider {
  return config().FACE_PROVIDER === 'mock' ? new MockFaceProvider() : new RekognitionProvider()
}
