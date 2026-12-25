import { Injectable, Logger, HttpStatus } from '@nestjs/common'
import {
  consentText,
  ERROR_CODES,
  FACE_CODE_RE,
  FACE_SELFIE_EDGE_PX,
  FACE_SELFIE_MAX_BYTES,
  faceGuestDeleteOn,
  faceLiveShows,
  faceWindowState,
  sameFaceName,
  SELFIE_PROBLEM_TEXT,
  type FaceGalleryDto,
  type FacePageDto,
  type FaceRegister,
  type FaceRegisterResultDto,
  type SelfieProblem,
} from '@weddyzone/shared'
import archiver from 'archiver'
import type { Response } from 'express'
import { extname } from 'node:path'
import sharp from 'sharp'
import { AppError, notFound } from '../common/errors'
import { toIso } from '../common/util'
import { config } from '../config'
import { asDownload, sentOriginal, StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { PhotoPreviewService } from '../selections/previews.service'
import { SelectionsService } from '../selections/selections.service'
import { assertFaceOn, checkSignature, faceUnavailable, hashToken, newToken, signedPath } from './face-access'

// Face Recognition, the guest's side: the registration page (/f/<code>), "Delete my data", and the
// private gallery (/p/<token>) with short-lived signed image links. Nothing here exposes project ids,
// other guests, the customer's selection gallery, or storage addresses.

/** Registrations per address / per phone (device) in an hour. */
const PER_IP_HOUR = 30
const PER_DEVICE_HOUR = 10 // a family often registers from one phone
const HOUR = 3_600_000

const closedFor = (state: string) =>
  new AppError(HttpStatus.CONFLICT, ERROR_CODES.READ_ONLY, state === 'not_started' ? 'Registration hasn’t opened yet.' : state === 'closed' ? 'Registration for this event has closed.' : 'Registration isn’t open for this event.', undefined, { state })
const selfieRefused = (problem: SelfieProblem) => new AppError(HttpStatus.UNPROCESSABLE_ENTITY, ERROR_CODES.FILE_INVALID, SELFIE_PROBLEM_TEXT[problem], { selfie: SELFIE_PROBLEM_TEXT[problem] }, { problem })

/** JPEG, PNG or HEIC by content (not by name). */
export function selfieKind(buf: Buffer): 'jpeg' | 'png' | 'heic' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg'
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.length > 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(buf.subarray(8, 12).toString('latin1'))) return 'heic'
  return null
}

/** The studio has gone through this guest's photos (and maybe sent them). */
const reviewed = (status: string) => status === 'REVIEWED' || status === 'SENT'

@Injectable()
export class FacePublicService {
  private readonly log = new Logger('FaceGuests')

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly selections: SelectionsService,
    private readonly previews: PhotoPreviewService,
  ) {}

  private async byCode(code: string) {
    assertFaceOn()
    const invalid = () => new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, 'This QR code is not valid. Please ask the photographer for the latest one.')
    if (!FACE_CODE_RE.test(code)) throw invalid()
    const e = await this.prisma.faceEvent.findUnique({
      where: { code },
      include: { project: { include: { event: { include: { client: true } } } }, studio: { select: { removedAt: true } } },
    })
    if (!e || e.project.deletedAt || e.studio.removedAt) throw invalid()
    return e
  }

  /** open, or why not: off / not_started / closed (the studio's settings) or inactive (VIP, admin, retention). */
  private async state(e: Awaited<ReturnType<FacePublicService['byCode']>>) {
    if (e.purgedAt || (await faceUnavailable(this.prisma, e.studioId, e.keptAccess))) return 'inactive' as const
    return faceWindowState(e)
  }

  async page(code: string): Promise<FacePageDto> {
    const e = await this.byCode(code)
    return {
      state: await this.state(e),
      eventName: e.project.event.title,
      coupleName: e.project.event.client.name,
      welcomeMessage: e.welcomeMessage,
      coverUrl: e.coverKey ? `/api/v1/public/face/${code}/cover?v=${e.updatedAt.getTime()}` : null,
      retentionDays: e.retentionDays,
      consentText: consentText(e.retentionDays),
      // The guest's phone checks the photo is clear before it is sent.
      photoCheck: true,
      ...(e.liveGallery ? { live: true } : {}),
    }
  }

  async cover(code: string) {
    const e = await this.byCode(code)
    if (!e.coverKey || e.purgedAt) throw notFound('Photo')
    const stream = await this.storage.open(e.coverKey)
    if (!stream) throw notFound('Photo')
    return stream
  }

  /** The selfie, checked: a real JPEG/PNG/HEIC up to 10 MB. Whether it shows one clear face is checked on the guest's phone. */
  private async checkSelfie(file: Express.Multer.File | undefined): Promise<Buffer> {
    if (!file?.buffer?.length) throw selfieRefused('NOT_IMAGE')
    if (file.buffer.length > FACE_SELFIE_MAX_BYTES) throw new AppError(HttpStatus.PAYLOAD_TOO_LARGE, ERROR_CODES.FILE_TOO_LARGE, 'The selfie is larger than 10 MB.', { selfie: 'The selfie is larger than 10 MB.' })
    if (!selfieKind(file.buffer)) throw selfieRefused('NOT_IMAGE')
    let jpeg: Buffer
    try {
      // Rotation applied; EXIF (GPS included) dropped by re-encoding.
      jpeg = await sharp(file.buffer).rotate().resize(FACE_SELFIE_EDGE_PX, FACE_SELFIE_EDGE_PX, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
    } catch {
      throw selfieRefused('NOT_IMAGE')
    }
    // The studio's browser reads the selfie later; an unclear one is marked for the studio.
    return jpeg
  }

  /** One guest per number and name per event: the same two again replaces the selfie; another name is another guest. */
  async register(code: string, b: FaceRegister, file: Express.Multer.File | undefined, ip: string, file2?: Express.Multer.File): Promise<FaceRegisterResultDto> {
    const e = await this.byCode(code)
    const state = await this.state(e)
    if (state !== 'open') throw closedFor(state)
    const since = new Date(Date.now() - HOUR)
    const [fromIp, fromDevice] = await Promise.all([
      this.prisma.faceGuest.count({ where: { consentIp: ip, updatedAt: { gte: since } } }),
      this.prisma.faceGuest.count({ where: { deviceId: b.deviceId, updatedAt: { gte: since } } }),
    ])
    if (fromIp >= PER_IP_HOUR || fromDevice >= PER_DEVICE_HOUR) throw new AppError(HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED, 'Too many registrations from here. Please try again in a while.')

    const jpeg = await this.checkSelfie(file)
    const jpeg2 = file2 ? await this.checkSelfie(file2) : null
    const selfieKey = await this.storage.save(jpeg, 'jpg', 'image/jpeg')
    const second = jpeg2 ? { selfie2Key: await this.storage.save(jpeg2, 'jpg', 'image/jpeg'), selfie2Mime: 'image/jpeg' } : { selfie2Key: null, selfie2Mime: null }
    const deleteToken = newToken()
    const consent = { consentText: consentText(e.retentionDays), consentAt: new Date(), consentIp: ip }
    const existing = (await this.prisma.faceGuest.findMany({ where: { faceEventId: e.id, phone: b.phone } })).find((g) => sameFaceName(g.name, b.name))
    let guestId: string
    let galleryToken: string
    if (existing) {
      await this.storage.remove(existing.selfieKey).catch(() => undefined)
      if (existing.selfie2Key) await this.storage.remove(existing.selfie2Key).catch(() => undefined)
      const reset = existing.status === 'WAITING' || existing.status === 'MATCHED'
      await this.prisma.$transaction([
        ...(reset ? [this.prisma.faceMatch.deleteMany({ where: { faceGuestId: existing.id, source: 'ai', removed: false } })] : []),
        // A new selfie: groups named from the old one are matched again (hand-picked ones stay).
        ...(reset ? [this.prisma.facePerson.updateMany({ where: { faceGuestId: existing.id, noAuto: false }, data: { faceGuestId: null } })] : []),
        this.prisma.faceGuest.update({
          where: { id: existing.id },
          data: { name: b.name, side: b.side ?? null, selfieKey, selfieMime: 'image/jpeg', ...second, deviceId: b.deviceId, deleteTokenHash: hashToken(deleteToken), ...consent, ...(reset ? { status: 'WAITING' } : {}) },
        }),
      ])
      guestId = existing.id
      galleryToken = existing.galleryToken
    } else {
      galleryToken = newToken()
      guestId = (
        await this.prisma.faceGuest.create({
          data: { faceEventId: e.id, name: b.name, phone: b.phone, side: b.side ?? null, selfieKey, selfieMime: 'image/jpeg', ...second, deviceId: b.deviceId, galleryToken, deleteTokenHash: hashToken(deleteToken), ...consent },
        })
      ).id
    }
    this.log.log(`guest ${guestId} ${existing ? 're-registered' : 'registered'} for event ${e.id}`)
    // Every guest gets their private page at once, live gallery or not (what it shows is decided by galleryPhotos): they keep
    // the link in their own WhatsApp and the photos appear on it, without the studio having to send anything.
    return { deleteToken, updated: Boolean(existing), galleryUrl: `${config().APP_URL}/p/${galleryToken}` }
  }

  /** "Delete my data" from the done page (the phone's delete token). */
  async deleteByToken(code: string, deleteToken: string) {
    const e = await this.byCode(code)
    const g = await this.prisma.faceGuest.findFirst({ where: { faceEventId: e.id, deleteTokenHash: hashToken(deleteToken) } })
    if (!g) throw notFound('Registration')
    await this.storage.remove(g.selfieKey).catch(() => undefined)
    if (g.selfie2Key) await this.storage.remove(g.selfie2Key).catch(() => undefined)
    await this.prisma.facePerson.deleteMany({ where: { faceGuestId: g.id } })
    await this.prisma.faceGuest.delete({ where: { id: g.id } })
    this.log.log(`guest ${g.id} deleted their data`)
  }

  // ---------------------------------------------------------------- the guest's gallery

  private async galleryGuest(token: string) {
    assertFaceOn()
    const gone = () => new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, 'This link has expired or is not valid.')
    if (!FACE_CODE_RE.test(token)) throw gone()
    const g = await this.prisma.faceGuest.findUnique({
      where: { galleryToken: token },
      include: { event: { include: { project: { include: { event: true } }, studio: { select: { name: true, removedAt: true } } } } },
    })
    if (!g || g.event.purgedAt || g.event.studio.removedAt || g.event.project.deletedAt) throw gone()
    const end = faceGuestDeleteOn(g.sentAt, g.event.project.event.date, g.event.retentionDays)
    if (end && end <= new Date()) throw gone()
    return g
  }

  /**
   * The guest's photos (not removed, still in the project): once the studio has reviewed them, every sure one; before
   * that, with the live gallery on, only the ones that pass the stricter limit in faceLiveShows, nobody having looked at
   * them; with it off, none (the page says the photos are not ready yet).
   */
  private async galleryPhotos(g: Awaited<ReturnType<FacePublicService['galleryGuest']>>) {
    const found = await this.prisma.faceMatch.findMany({ where: { faceGuestId: g.id, removed: false, doubtful: false }, orderBy: [{ similarity: 'desc' }, { createdAt: 'asc' }], omit: { descriptor: true } })
    const matches = reviewed(g.status) ? found : g.event.liveGallery ? found.filter(faceLiveShows) : []
    const photos = await this.prisma.photo.findMany({ where: { id: { in: matches.map((m) => m.photoId) }, selectionId: g.event.projectId, deletedAt: null, file: { mimeType: { startsWith: 'image/' } } }, include: { file: true, thumb: true, originalFile: true } })
    const byId = new Map(photos.map((p) => [p.id, p]))
    return matches.filter((m) => byId.has(m.photoId)).map((m) => ({ matchId: m.id, photo: byId.get(m.photoId)! }))
  }

  async gallery(token: string): Promise<FaceGalleryDto> {
    const g = await this.galleryGuest(token)
    const list = await this.galleryPhotos(g)
    const end = faceGuestDeleteOn(g.sentAt, g.event.project.event.date, g.event.retentionDays)
    const base = `/api/v1/public/face-gallery/${token}`
    return {
      guestName: g.name,
      eventName: g.event.project.event.title,
      studioName: g.event.studio.name,
      expiresOn: end ? toIso(end) : null,
      photos: list.map(({ matchId }) => ({
        id: matchId,
        thumbUrl: signedPath(`${base}/photos/${matchId}/thumb`),
        viewUrl: signedPath(`${base}/photos/${matchId}/view`),
        downloadUrl: signedPath(`${base}/photos/${matchId}/download`),
      })),
      zipUrl: list.length ? signedPath(`${base}/zip`) : null,
      ...(reviewed(g.status) ? {} : g.event.liveGallery ? { live: true } : { waiting: true }),
    }
  }

  private async watermarkOf(g: Awaited<ReturnType<FacePublicService['galleryGuest']>>) {
    if (!g.event.watermark) return null
    // The project's existing watermark setting (unchanged), applied to the guest's copies.
    return this.selections.watermarkFor(g.event.project, g.event.studio.name)
  }

  /** One photo: rendered on request (watermarked when on), never stored, never changing the photo. */
  async photo(token: string, matchId: string, variant: 'thumb' | 'view' | 'download', q: { exp?: string; sig?: string }, res: Response) {
    if (!checkSignature(`/api/v1/public/face-gallery/${token}/photos/${matchId}/${variant}`, q.exp, q.sig)) throw new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN, 'This link has expired. Please reopen your gallery.')
    const g = await this.galleryGuest(token)
    const item = (await this.galleryPhotos(g)).find((p) => p.matchId === matchId)
    if (!item) throw notFound('Photo')
    // The studio sent this photo in original quality: the download is that file, as it is.
    const full = variant === 'download' ? sentOriginal(item.photo.originalFile) : null
    if (full) return this.download(full, res)
    const source = variant === 'thumb' && item.photo.thumb ? item.photo.thumb : item.photo.file
    const buffer = await this.previews.downloadFor(source, await this.watermarkOf(g))
    if (!buffer) throw notFound('Photo')
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Content-Length', String(buffer.length))
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (variant === 'download') res.setHeader('Content-Disposition', `attachment; filename="photo-${matchId.slice(0, 8)}.jpg"`)
    res.end(buffer)
  }

  async zip(token: string, q: { exp?: string; sig?: string }, res: Response) {
    if (!checkSignature(`/api/v1/public/face-gallery/${token}/zip`, q.exp, q.sig)) throw new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN, 'This link has expired. Please reopen your gallery.')
    const g = await this.galleryGuest(token)
    const list = await this.galleryPhotos(g)
    if (!list.length) throw notFound('Photos')
    const watermark = await this.watermarkOf(g)
    const safe = g.event.project.event.title.replace(/[^\w-]+/g, '-').replace(/-+/g, '-') || 'photos'
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="${safe}.zip"`)
    const zip = archiver('zip', { store: true })
    zip.on('error', () => res.destroy())
    zip.pipe(res)
    const gone = new Promise<void>((done) => res.once('close', done))
    let n = 0
    for (const { photo } of list) {
      const full = sentOriginal(photo.originalFile)
      const stream = full ? await this.storage.open(full.storageKey) : null
      if (full && stream) {
        const name = `photo-${String(++n).padStart(3, '0')}${extname(full.storageKey)}`
        stream.on('error', () => res.destroy())
        const written = new Promise<void>((done) => {
          const entered = (entry: { name: string }) => {
            if (entry.name !== name) return
            zip.off('entry', entered)
            done()
          }
          zip.on('entry', entered)
        })
        zip.append(stream, { name })
        // One at a time: originals are large, so only the one being written is open.
        await Promise.race([written, gone])
        if (res.destroyed) return void zip.abort()
        continue
      }
      const buffer = await this.previews.downloadFor(photo.file, watermark)
      if (buffer) zip.append(buffer, { name: `photo-${String(++n).padStart(3, '0')}.jpg` })
    }
    await zip.finalize()
    this.log.log(`gallery ZIP downloaded by guest ${g.id}`)
  }

  /** A guest's original: straight from the bucket, or (local storage) through the API. */
  private async download(file: { storageKey: string; originalName: string; mimeType: string; size: number }, res: Response) {
    const url = await this.storage.signGet(file.storageKey, file.originalName)
    if (url) return res.redirect(302, url)
    const stream = await this.storage.open(file.storageKey)
    if (!stream) throw notFound('Photo')
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Length', String(file.size))
    res.setHeader('Content-Disposition', asDownload(file.originalName))
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    stream.on('error', () => res.destroy())
    res.once('close', () => stream.destroy())
    stream.pipe(res)
  }

  /** "Delete my data" from the gallery. */
  async deleteFromGallery(token: string) {
    const g = await this.galleryGuest(token).catch(async () => {
      // An unreviewed guest has no gallery yet; still allow deletion by token.
      const any = await this.prisma.faceGuest.findUnique({ where: { galleryToken: token } })
      if (!any) throw notFound('Registration')
      return any
    })
    await this.storage.remove(g.selfieKey).catch(() => undefined)
    if (g.selfie2Key) await this.storage.remove(g.selfie2Key).catch(() => undefined)
    await this.prisma.faceGuest.delete({ where: { id: g.id } })
    this.log.log(`guest ${g.id} deleted their data (gallery)`)
  }
}
