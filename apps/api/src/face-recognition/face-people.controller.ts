import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { faceAccurateSchema, faceConfirmSchema, faceOriginalSchema, faceRejectSchema, faceSecondCheckSchema, facePeopleFoldersSchema, facePeopleScanSchema, facePeopleSelfieSchema, type FaceAccurate, type FaceConfirm, type FaceOriginal, type FaceReject, type FaceSecondCheck, type FacePeopleFolders, type FacePeopleScan, type FacePeopleSelfie } from '@weddyzone/shared'
import type { Response } from 'express'
import { StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { FacePeopleService } from './face-people.service'

// The People page: 404 unless Face Recognition is on; VIP checked each call.

@ApiTags('face-recognition')
@Controller('face-recognition/:projectId/people')
export class FacePeopleController {
  constructor(private readonly people: FacePeopleService) {}

  @Get()
  list(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Query('all') all?: string, @Query('engine') engine?: string) {
    // ?all=1: every photo of the chosen folders, to look at them all again. ?engine=accurate: against every registered guest.
    return this.people.list(studioId, projectId, all === '1', engine === 'accurate')
  }

  @Post('photo')
  @HttpCode(200)
  @ApiZodBody(facePeopleScanSchema)
  addPhoto(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(facePeopleScanSchema)) body: FacePeopleScan) {
    return this.people.addPhoto(studioId, projectId, body)
  }

  // The Accurate engine (beta): a photo read and compared in the browser; only the faces that are a guest's arrive.
  @Post('accurate')
  @HttpCode(200)
  @ApiZodBody(faceAccurateSchema)
  accurate(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(faceAccurateSchema)) body: FaceAccurate) {
    return this.people.addAccurate(studioId, projectId, body)
  }

  @Post('selfie')
  @HttpCode(200)
  @ApiZodBody(facePeopleSelfieSchema)
  selfie(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(facePeopleSelfieSchema)) body: FacePeopleSelfie) {
    return this.people.selfie(studioId, projectId, body)
  }

  @Post('folders')
  @HttpCode(200)
  @ApiZodBody(facePeopleFoldersSchema)
  folders(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(facePeopleFoldersSchema)) body: FacePeopleFolders) {
    return this.people.addFolders(studioId, projectId, body)
  }

  @Get('originals')
  originals(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.people.originals(studioId, projectId)
  }

  // "Send photos to all guests": two calls per matched photo, as many as there are photos.
  @Throttle({ default: { limit: config().RATE_LIMIT_UPLOADS_PER_MIN, ttl: 60_000 } })
  @Post('originals/sign')
  @HttpCode(200)
  @ApiZodBody(faceOriginalSchema)
  signOriginal(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(faceOriginalSchema)) body: FaceOriginal) {
    return this.people.signOriginal(studioId, projectId, body)
  }

  @Throttle({ default: { limit: config().RATE_LIMIT_UPLOADS_PER_MIN, ttl: 60_000 } })
  @Post('originals/done')
  @HttpCode(200)
  @ApiZodBody(faceOriginalSchema)
  originalDone(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(faceOriginalSchema)) body: FaceOriginal) {
    return this.people.originalDone(studioId, projectId, body)
  }

  @Get(':guestId')
  detail(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string) {
    return this.people.detail(studioId, projectId, guestId)
  }

  @Post(':guestId/confirm')
  @HttpCode(200)
  @ApiZodBody(faceConfirmSchema)
  confirm(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body(zod(faceConfirmSchema)) body: FaceConfirm,
  ) {
    return this.people.confirm(studioId, projectId, guestId, body)
  }

  @Post(':guestId/reject')
  @HttpCode(200)
  @ApiZodBody(faceRejectSchema)
  reject(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body(zod(faceRejectSchema)) body: FaceReject,
  ) {
    return this.people.rejectPhotos(studioId, projectId, guestId, body)
  }

  @Post(':guestId/second-check')
  @HttpCode(200)
  @ApiZodBody(faceSecondCheckSchema)
  secondCheck(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body(zod(faceSecondCheckSchema)) body: FaceSecondCheck,
  ) {
    return this.people.secondCheck(studioId, projectId, guestId, body)
  }

  @Delete(':guestId/photos/:photoId')
  removePhoto(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return this.people.removePhoto(studioId, projectId, guestId, photoId)
  }

  @Get(':guestId/zip')
  zip(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('guestId', ParseUUIDPipe) guestId: string, @Res() res: Response) {
    return this.people.zip(studioId, projectId, guestId, res)
  }
}
