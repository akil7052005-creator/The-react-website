import { Injectable, Logger, HttpStatus } from '@nestjs/common'
import type { FaceEvent } from '@prisma/client'
import { BOOTH_FOLDER, BOOTH_MAX_PHOTOS, BOOTH_PHOTO_MAX_BYTES, ERROR_CODES, FACE_CODE_RE, type BoothPageDto, type BoothPhotoDto, type BoothSavedDto, type BoothSetup, type BoothStudioDto } from '@weddyzone/shared'
import { randomUUID } from 'node:crypto'
import { AppError, conflict, fileInvalid, notFound } from '../common/errors'
import { sha256, toIso } from '../common/util'
import { config } from '../config'
import { assertFaceEventAllowed, assertFaceOn, faceUnavailable, newToken } from '../face-recognition/face-access'
import { fileUrls } from '../core/files.service'
import { PrismaService } from '../prisma/prisma.service'
import { PhotoPreviewService } from '../selections/previews.service'
import { SelectionsService } from '../selections/selections.service'

// The selfie booth. The studio turns it on for an event and opens its link on a tablet; the tablet is not signed
// in, so it can only do two things: show the booth and add a photo to that one event. Each photo gets a private
// download link for the guest's QR code.

const eventWith = { project: { include: { event: { include: { client: true } } } }, studio: { select: { name: true, removedAt: true } } } as const
const isJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

@Injectable()
export class BoothService {
  private readonly log = new Logger('Booth')

  constructor(
    private readonly prisma: PrismaService,
    private readonly selections: SelectionsService,
    private readonly previews: PhotoPreviewService,
  ) {}

  private url(code: string) {
    return `${config().APP_URL}/b/${code}`
  }

  private async studioEvent(studioId: string, projectId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.prisma.faceEvent.findFirst({ where: { studioId, projectId, purgedAt: null, project: { deletedAt: null } }, include: eventWith })
    if (!e) throw notFound('Face Recognition event')
    return e
  }

  /** The event's booth photos that still exist, newest first. */
  private async photosOf(e: Pick<FaceEvent, 'id' | 'projectId'>) {
    const rows = await this.prisma.boothPhoto.findMany({ where: { faceEventId: e.id }, orderBy: { createdAt: 'desc' }, select: { photoId: true } })
    const photos = await this.prisma.photo.findMany({ where: { id: { in: rows.map((r) => r.photoId) }, selectionId: e.projectId, deletedAt: null }, select: { id: true, fileId: true, thumbFileId: true } })
    const byId = new Map(photos.map((p) => [p.id, p]))
    return rows.flatMap((r) => byId.get(r.photoId) ?? [])
  }

  async get(studioId: string, projectId: string): Promise<BoothStudioDto> {
    const e = await this.studioEvent(studioId, projectId)
    const photos = await this.photosOf(e)
    return {
      enabled: e.boothEnabled,
      title: e.boothTitle,
      defaultTitle: e.project.event.client.name,
      url: e.boothCode ? this.url(e.boothCode) : null,
      photos: photos.length,
      recent: photos.slice(0, 12).map((p) => ({ id: p.id, thumbUrl: fileUrls.studio(p.thumbFileId ?? p.fileId) })),
    }
  }

  async save(studioId: string, projectId: string, b: BoothSetup) {
    const e = await this.studioEvent(studioId, projectId)
    await this.prisma.faceEvent.update({ where: { id: e.id }, data: { boothEnabled: b.enabled, boothTitle: b.title, boothCode: e.boothCode ?? (b.enabled ? newToken() : null) } })
    return this.get(studioId, projectId)
  }

  /** A new tablet link: the old one stops working at once. */
  async newLink(studioId: string, projectId: string) {
    const e = await this.studioEvent(studioId, projectId)
    await this.prisma.faceEvent.update({ where: { id: e.id }, data: { boothCode: newToken() } })
    this.log.log(`booth link regenerated for project ${projectId}`)
    return this.get(studioId, projectId)
  }

  // ---------------------------------------------------------------- the tablet (public)

  private async byCode(code: string) {
    assertFaceOn()
    const invalid = () => new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, 'This booth link is not valid. Please ask the photographer for the latest one.')
    if (!FACE_CODE_RE.test(code)) throw invalid()
    const e = await this.prisma.faceEvent.findUnique({ where: { boothCode: code }, include: eventWith })
    if (!e || e.project.deletedAt || e.studio.removedAt) throw invalid()
    return e
  }

  /** Turned on, and the studio can still use Face Recognition (VIP, not switched off by the admin). */
  private async isOpen(e: Awaited<ReturnType<BoothService['byCode']>>) {
    return e.boothEnabled && !e.purgedAt && !(await faceUnavailable(this.prisma, e.studioId, e.keptAccess))
  }

  async page(code: string): Promise<BoothPageDto> {
    const e = await this.byCode(code)
    return { open: await this.isOpen(e), title: e.boothTitle || e.project.event.client.name, eventDate: toIso(e.project.event.date), studioName: e.studio.name }
  }

  /** The "Selfie booth" photo folder of the event, made on the first photo, and looked in by Face Recognition. */
  private async folder(e: Pick<FaceEvent, 'id' | 'projectId'>) {
    const id = await this.prisma.$transaction(async (tx) => {
      // Two tablets at once: the event's row lock makes them take turns, so one folder is made.
      await tx.$queryRaw`SELECT id FROM selections WHERE id = ${e.projectId}::uuid FOR UPDATE`
      return this.selections.resolveFolder(tx, e.projectId, 'photo', null, BOOTH_FOLDER)
    })
    const fresh = await this.prisma.faceEvent.findUniqueOrThrow({ where: { id: e.id }, select: { scanFolderIds: true } })
    const scan = fresh.scanFolderIds as string[]
    if (!scan.includes(id)) await this.prisma.faceEvent.update({ where: { id: e.id }, data: { scanFolderIds: [...scan, id] } })
    return id
  }

  async addPhoto(code: string, file: Express.Multer.File | undefined): Promise<BoothSavedDto> {
    const e = await this.byCode(code)
    if (!(await this.isOpen(e))) throw new AppError(HttpStatus.CONFLICT, ERROR_CODES.READ_ONLY, 'The booth is closed. Please ask the photographer.')
    if (!file?.buffer?.length || !isJpeg(file.buffer)) throw fileInvalid('That isn’t a photo from the booth')
    if (file.buffer.length > BOOTH_PHOTO_MAX_BYTES) throw new AppError(HttpStatus.PAYLOAD_TOO_LARGE, ERROR_CODES.FILE_TOO_LARGE, 'The photo is too large.')
    // The same picture sent again (the phone lost the first answer): the same link, not a "duplicate" error.
    const sent = await this.prisma.photo.findFirst({ where: { selectionId: e.projectId, deletedAt: null, sha256: sha256(file.buffer) }, select: { id: true } })
    const before = sent && (await this.prisma.boothPhoto.findFirst({ where: { faceEventId: e.id, photoId: sent.id }, select: { token: true } }))
    if (before) return { token: before.token }
    if ((await this.prisma.boothPhoto.count({ where: { faceEventId: e.id } })) >= BOOTH_MAX_PHOTOS) throw conflict('The booth has taken as many photos as this event allows.')
    const folderId = await this.folder(e)
    const name = `booth-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 4)}.jpg`
    const photo = await this.selections.addPhoto(e.studioId, e.projectId, { ...file, originalname: name }, { folderId, allowLocked: true })
    const token = newToken()
    await this.prisma.boothPhoto.create({ data: { faceEventId: e.id, photoId: photo.id, token } })
    this.log.log(`booth photo ${photo.id} added to project ${e.projectId}`)
    return { token }
  }

  // ---------------------------------------------------------------- the guest's download (public)

  private async byToken(token: string) {
    assertFaceOn()
    const gone = () => new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, 'This photo link is not valid any more.')
    if (!FACE_CODE_RE.test(token)) throw gone()
    const row = await this.prisma.boothPhoto.findUnique({ where: { token }, include: { event: { include: eventWith } } })
    if (!row || row.event.project.deletedAt || row.event.studio.removedAt) throw gone()
    const photo = await this.prisma.photo.findFirst({ where: { id: row.photoId, selectionId: row.event.projectId, deletedAt: null }, include: { file: true } })
    if (!photo) throw gone()
    return { event: row.event, photo }
  }

  async photo(token: string): Promise<BoothPhotoDto> {
    const { event } = await this.byToken(token)
    const image = `/api/v1/public/booth-photo/${token}/image`
    return { title: event.boothTitle || event.project.event.client.name, eventDate: toIso(event.project.event.date), studioName: event.studio.name, imageUrl: image, downloadUrl: `${image}?download=1` }
  }

  /** The photo as a JPEG (phones and WhatsApp take it more readily than WebP). */
  async image(token: string): Promise<Buffer> {
    const { photo } = await this.byToken(token)
    const jpeg = await this.previews.downloadFor(photo.file, null)
    if (!jpeg) throw notFound('Photo')
    return jpeg
  }
}
