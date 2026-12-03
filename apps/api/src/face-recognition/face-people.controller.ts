import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { facePeopleScanSchema, facePeopleSelfieSchema, facePersonMergeSchema, facePersonUpdateSchema, type FacePeopleScan, type FacePeopleSelfie, type FacePersonUpdate } from '@weddyzone/shared'
import type { Response } from 'express'
import type { z } from 'zod'
import { StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { FacePeopleService } from './face-people.service'

// The People page (FACE_PEOPLE_ENABLED): 404 unless it and Face Recognition are on; VIP checked each call.

@ApiTags('face-recognition')
@Controller('face-recognition/:projectId/people')
export class FacePeopleController {
  constructor(private readonly people: FacePeopleService) {}

  @Get()
  list(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.people.list(studioId, projectId)
  }

  @Post('photo')
  @HttpCode(200)
  @ApiZodBody(facePeopleScanSchema)
  addPhoto(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(facePeopleScanSchema)) body: FacePeopleScan) {
    return this.people.addPhoto(studioId, projectId, body)
  }

  @Post('selfie')
  @HttpCode(200)
  @ApiZodBody(facePeopleSelfieSchema)
  selfie(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(facePeopleSelfieSchema)) body: FacePeopleSelfie) {
    return this.people.selfie(studioId, projectId, body)
  }

  @Post('link')
  @HttpCode(200)
  link(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.people.linkGuests(studioId, projectId)
  }

  @Get(':personId')
  detail(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('personId', ParseUUIDPipe) personId: string) {
    return this.people.detail(studioId, projectId, personId)
  }

  @Put(':personId')
  @ApiZodBody(facePersonUpdateSchema)
  update(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Body(zod(facePersonUpdateSchema)) body: FacePersonUpdate,
  ) {
    return this.people.update(studioId, projectId, personId, body)
  }

  @Delete(':personId/photos/:photoId')
  removePhoto(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return this.people.removePhoto(studioId, projectId, personId, photoId)
  }

  @Post(':personId/merge')
  @HttpCode(200)
  @ApiZodBody(facePersonMergeSchema)
  merge(
    @StudioId() studioId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Body(zod(facePersonMergeSchema)) body: z.output<typeof facePersonMergeSchema>,
  ) {
    return this.people.merge(studioId, projectId, personId, body.fromId)
  }

  @Get(':personId/zip')
  zip(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Param('personId', ParseUUIDPipe) personId: string, @Res() res: Response) {
    return this.people.zip(studioId, projectId, personId, res)
  }
}
