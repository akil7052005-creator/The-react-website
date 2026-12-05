import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common'
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express'
import { ApiConsumes, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import {
  faceAdminSchema,
  faceEnableSchema,
  faceEventListQuerySchema,
  faceGuestListQuerySchema,
  faceMatchesAddSchema,
  faceRegisterSchema,
  faceSendSchema,
  faceSetupSchema,
  type FaceRegister,
  type FaceSetup,
} from '@weddyzone/shared'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { AuthUser, CurrentUser, Public, Roles, StudioId } from '../auth/auth.decorators'
import { PublicThrottle } from '../common/throttle'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { AuditService } from '../core/audit.service'
import { uploadOptions } from '../studio/upload-options'
import { FaceJobsService } from './face-jobs.service'
import { FacePublicService } from './face-public.service'
import { FaceService } from './face.service'

// Face Recognition endpoints. With FACE_RECOGNITION_ENABLED off each one answers 404; every studio call
// also checks the VIP plan and the admin switch on the server.

const sendImage = (res: Response, buf: Buffer) => {
  res.setHeader('Content-Type', 'image/jpeg')
  res.setHeader('Cache-Control', 'private, max-age=300')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(buf)
}
const photosQuery = z.object({ folderId: z.string().uuid().optional(), page: z.coerce.number().int().min(1).default(1) })
const signedQuery = z.object({ exp: z.string().optional(), sig: z.string().optional() })
/** Guest form posts per address per minute (2× the code-entry limit, like the other code pages). */
const GuestThrottle = () => Throttle({ default: { limit: config().RATE_LIMIT_CODE_PER_MIN * 2, ttl: 60_000 } })

@ApiTags('face-recognition')
@Controller('face-recognition')
export class FaceController {
  constructor(
    private readonly faces: FaceService,
    private readonly jobs: FaceJobsService,
  ) {}

  @Get('summary')
  summary(@StudioId() studioId: string) {
    return this.faces.summary(studioId)
  }

  @Get('events')
  list(@StudioId() studioId: string, @Query(zod(faceEventListQuerySchema)) q: z.output<typeof faceEventListQuerySchema>) {
    return this.faces.list(studioId, q)
  }

  @Get('candidates')
  candidates(@StudioId() studioId: string) {
    return this.faces.candidates(studioId)
  }

  @Post('events')
  @ApiZodBody(faceEnableSchema)
  enable(@StudioId() studioId: string, @Body(zod(faceEnableSchema)) body: z.output<typeof faceEnableSchema>) {
    return this.faces.enable(studioId, body.projectId)
  }

  @Get(':projectId')
  get(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.faces.get(studioId, projectId)
  }

  @Put(':projectId')
  @ApiZodBody(faceSetupSchema)
  save(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(faceSetupSchema)) body: FaceSetup) {
    return this.faces.saveSetup(studioId, projectId, body)
  }

  @Delete(':projectId')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    await this.faces.remove(studioId, projectId)
  }

  @Post(':projectId/regenerate')
  @HttpCode(200)
  regenerate(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.faces.regenerate(studioId, projectId)
  }

  @Post(':projectId/cover')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', uploadOptions(10)))
  cover(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.faces.setCover(studioId, projectId, file)
  }

  @Get(':projectId/cover')
  async coverFile(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Res() res: Response) {
    sendImage(res, await this.faces.coverBytes(studioId, projectId))
  }

  @Post(':projectId/scan')
  @HttpCode(200)
  scan(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.jobs.startScan(studioId, projectId)
  }

  @Get(':projectId/photos')
  photos(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Query(zod(photosQuery)) q: z.output<typeof photosQuery>) {
    return this.faces.projectPhotos(studioId, projectId, q)
  }

  @Get(':projectId/guests')
  guests(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Query(zod(faceGuestListQuerySchema)) q: z.output<typeof faceGuestListQuerySchema>) {
    return this.faces.guests(studioId, projectId, q)
  }

  /** The guest's second photo, when they gave one (People page). */
  @Get(':projectId/guests/:guestId/selfie2')
  async selfie2(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string, @Res() res: Response) {
    sendImage(res, await this.faces.selfie(studioId, projectId, guestId, true))
  }

  @Get(':projectId/guests/:guestId/selfie')
  async selfie(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string, @Res() res: Response) {
    sendImage(res, await this.faces.selfie(studioId, projectId, guestId))
  }

  @Delete(':projectId/guests/:guestId')
  @HttpCode(204)
  async deleteGuest(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string) {
    await this.faces.deleteGuest(studioId, projectId, guestId)
  }

  @Post(':projectId/guests/:guestId/find')
  @HttpCode(200)
  async find(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string) {
    await this.jobs.findForGuest(studioId, projectId, guestId)
    return this.faces.review(studioId, projectId, guestId)
  }

  @Get(':projectId/guests/:guestId/review')
  review(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string) {
    return this.faces.review(studioId, projectId, guestId)
  }

  @Delete(':projectId/guests/:guestId/matches/:matchId')
  removeMatch(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Param('matchId', ParseUUIDPipe) matchId: string,
  ) {
    return this.faces.removeMatch(studioId, projectId, guestId, matchId)
  }

  @Post(':projectId/guests/:guestId/matches')
  @HttpCode(200)
  @ApiZodBody(faceMatchesAddSchema)
  addMatches(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body(zod(faceMatchesAddSchema)) body: z.output<typeof faceMatchesAddSchema>,
  ) {
    return this.faces.addMatches(studioId, projectId, guestId, body.photoIds)
  }

  @Post(':projectId/guests/:guestId/reviewed')
  @HttpCode(200)
  reviewed(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string) {
    return this.faces.markReviewed(studioId, projectId, guestId)
  }

  @Post(':projectId/guests/:guestId/send')
  @HttpCode(200)
  @ApiZodBody(faceSendSchema)
  send(
    @StudioId() studioId: string,
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body(zod(faceSendSchema)) body: z.output<typeof faceSendSchema>,
  ) {
    return this.faces.send(studioId, user.userId, projectId, guestId, body.kind)
  }
}

/** The guest's registration page (/f/:code). No login; rate-limited per address and per phone. */
@ApiTags('face-recognition')
@Public()
@Controller('public/face/:code')
export class PublicFaceController {
  constructor(private readonly guests: FacePublicService) {}

  @Get()
  @PublicThrottle()
  page(@Param('code') code: string) {
    return this.guests.page(code)
  }

  @Get('cover')
  @PublicThrottle()
  async cover(@Param('code') code: string, @Res() res: Response) {
    const stream = await this.guests.cover(code)
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'public, max-age=600')
    stream.pipe(res)
  }

  @Post('register')
  @HttpCode(201)
  @GuestThrottle()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'selfie', maxCount: 1 },
        { name: 'selfie2', maxCount: 1 },
      ],
      { ...uploadOptions(10), limits: { ...uploadOptions(10).limits, files: 2 } },
    ),
  )
  register(@Param('code') code: string, @Body(zod(faceRegisterSchema)) body: FaceRegister, @UploadedFiles() files: { selfie?: Express.Multer.File[]; selfie2?: Express.Multer.File[] } | undefined, @Req() req: Request) {
    return this.guests.register(code, body, files?.selfie?.[0], req.ip ?? 'unknown', files?.selfie2?.[0])
  }

  @Post('delete')
  @HttpCode(204)
  @GuestThrottle()
  async delete(@Param('code') code: string, @Body(zod(z.object({ deleteToken: z.string().min(16).max(64) }))) body: { deleteToken: string }) {
    await this.guests.deleteByToken(code, body.deleteToken)
  }
}

/** The guest's private gallery (/p/:token): only their reviewed photos, signed short-lived image links. */
@ApiTags('face-recognition')
@Public()
@Controller('public/face-gallery/:token')
export class PublicFaceGalleryController {
  constructor(private readonly guests: FacePublicService) {}

  @Get()
  @PublicThrottle()
  gallery(@Param('token') token: string) {
    return this.guests.gallery(token)
  }

  @Get('photos/:matchId/:variant')
  @PublicThrottle()
  photo(
    @Param('token') token: string,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('variant') variant: string,
    @Query(zod(signedQuery)) q: z.output<typeof signedQuery>,
    @Res() res: Response,
  ) {
    const v = variant === 'thumb' || variant === 'download' ? variant : 'view'
    return this.guests.photo(token, matchId, v, q, res)
  }

  @Get('zip')
  @GuestThrottle()
  zip(@Param('token') token: string, @Query(zod(signedQuery)) q: z.output<typeof signedQuery>, @Res() res: Response) {
    return this.guests.zip(token, q, res)
  }

  @Post('delete')
  @HttpCode(204)
  @GuestThrottle()
  async delete(@Param('token') token: string) {
    await this.guests.deleteFromGallery(token)
  }
}

/** Admin → Studios: Face Recognition on/off per studio, scan limits and counts. SUPER_ADMIN; audited. */
@ApiTags('admin')
@Roles('SUPER_ADMIN')
@Throttle({ default: { limit: config().RATE_LIMIT_ADMIN_PER_MIN, ttl: 60_000 } })
@Controller('admin/face-recognition/studios')
export class AdminFaceController {
  constructor(
    private readonly faces: FaceService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.faces.adminList()
  }

  @Put(':studioId')
  @ApiZodBody(faceAdminSchema)
  async set(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('studioId', ParseUUIDPipe) studioId: string, @Body(zod(faceAdminSchema)) body: z.output<typeof faceAdminSchema>) {
    const out = await this.faces.adminSet(user.userId, studioId, body)
    await this.audit.record(user.userId, req, {
      action: 'face_recognition.studio',
      target: { type: 'studio', id: studioId },
      summary: `Face Recognition ${body.disabled ? 'turned off' : 'on'} · up to ${body.maxPerEvent} photos per event, ${body.maxPerMonth} per month`,
    })
    return out
  }
}
