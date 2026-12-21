import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiConsumes, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { BOOTH_PHOTO_MAX_BYTES, boothSetupSchema, type BoothSetup } from '@weddyzone/shared'
import type { Response } from 'express'
import { Public, StudioId } from '../auth/auth.decorators'
import { PublicThrottle } from '../common/throttle'
import { ApiZodBody, zod } from '../common/zod'
import { uploadOptions } from '../studio/upload-options'
import { BoothService } from './booth.service'

/** Photos a venue's address may send in a minute: a busy booth takes a few, not dozens. */
const BOOTH_UPLOADS_PER_MIN = 30

@ApiTags('booth')
@Controller('face-recognition/:projectId/booth')
export class BoothController {
  constructor(private readonly booth: BoothService) {}

  @Get()
  get(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.booth.get(studioId, projectId)
  }

  @Put()
  @ApiZodBody(boothSetupSchema)
  save(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(boothSetupSchema)) body: BoothSetup) {
    return this.booth.save(studioId, projectId, body)
  }

  @Post('new-link')
  newLink(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.booth.newLink(studioId, projectId)
  }
}

@ApiTags('public')
@Public()
@Controller('public/booth/:code')
export class PublicBoothController {
  constructor(private readonly booth: BoothService) {}

  @Get()
  @PublicThrottle()
  page(@Param('code') code: string) {
    return this.booth.page(code)
  }

  @Post('photos')
  @Throttle({ default: { limit: BOOTH_UPLOADS_PER_MIN, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('photo', uploadOptions(BOOTH_PHOTO_MAX_BYTES / 1024 / 1024)))
  add(@Param('code') code: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.booth.addPhoto(code, file)
  }
}

@ApiTags('public')
@Public()
@Controller('public/booth-photo/:token')
export class PublicBoothPhotoController {
  constructor(private readonly booth: BoothService) {}

  @Get()
  @PublicThrottle()
  photo(@Param('token') token: string) {
    return this.booth.photo(token)
  }

  @Get('image')
  @PublicThrottle()
  async image(@Param('token') token: string, @Query('download') download: string | undefined, @Res() res: Response) {
    const jpeg = await this.booth.image(token)
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Content-Length', String(jpeg.length))
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (download) res.setHeader('Content-Disposition', 'attachment; filename="selfie-booth.jpg"')
    res.end(jpeg)
  }
}
