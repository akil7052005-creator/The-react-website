import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiConsumes, ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { cqBrandingSchema, cqFormatBodySchema, cqFormatDefaultSchema, cqLinkSchema, cqListQuerySchema, cqStatusSchema, cqSuggestQuerySchema, customerQuotationSchema } from '@weddyzone/shared'
import type { Response } from 'express'
import { z } from 'zod'
import { Public, StudioId } from '../auth/auth.decorators'
import { notFound } from '../common/errors'
import { PublicThrottle } from '../common/throttle'
import { ApiZodBody, zod } from '../common/zod'
import { type UploadedFile as Upload } from '../core/files.service'
import { uploadOptions } from '../studio/upload-options'
import { CqOnGuard, CustomerQuotationsService, readCqFileToken } from './customer-quotations.service'

/** Image work is heavy: a few per minute per studio IP. */
const RenderThrottle = () => Throttle({ default: { limit: 30, ttl: 60_000 } })

/** The image the app drew, and the renderInfo hash it was drawn from. */
const generateSchema = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/, 'Make the image again') })

/** A studio's customer quotations. 404 while CUSTOMER_QUOTATIONS_ENABLED is off; another studio's is a 404. */
@ApiTags('quotations')
@UseGuards(CqOnGuard)
@Controller('customer-quotations')
export class CustomerQuotationsController {
  constructor(private readonly cq: CustomerQuotationsService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(cqListQuerySchema)) q: z.output<typeof cqListQuerySchema>) {
    return this.cq.list(studioId, q)
  }

  /** Customers from quotations (2+ characters of name, phone or number); `forBooking=1`: Add booking's suggestions. */
  @Get('suggest')
  suggest(@StudioId() studioId: string, @Query(zod(cqSuggestQuerySchema)) q: z.output<typeof cqSuggestQuerySchema>) {
    return this.cq.suggest(studioId, q)
  }

  /** Studio name, logo yes/no, branding and contact details from Settings, for a new quotation. */
  @Get('defaults')
  defaults(@StudioId() studioId: string) {
    return this.cq.defaults(studioId)
  }

  @Get('branding')
  branding(@StudioId() studioId: string) {
    return this.cq.branding(studioId)
  }

  @Put('branding')
  @ApiZodBody(cqBrandingSchema)
  saveBranding(@StudioId() studioId: string, @Body(zod(cqBrandingSchema)) body: z.output<typeof cqBrandingSchema>) {
    return this.cq.saveBranding(studioId, body)
  }

  // ---------------------------------------------------------------- templates (Customize format). Declared before ':id' routes.

  @Get('formats')
  formats(@StudioId() studioId: string) {
    return this.cq.formats(studioId)
  }

  @Post('formats')
  @ApiZodBody(cqFormatBodySchema)
  createFormat(@StudioId() studioId: string, @Body(zod(cqFormatBodySchema)) body: z.output<typeof cqFormatBodySchema>) {
    return this.cq.createFormat(studioId, body)
  }

  /** The template new quotations start with (`formatId` null = the built-in Classic design). */
  @Put('formats/default')
  @ApiZodBody(cqFormatDefaultSchema)
  setDefaultFormat(@StudioId() studioId: string, @Body(zod(cqFormatDefaultSchema)) body: z.output<typeof cqFormatDefaultSchema>) {
    return this.cq.setDefaultFormat(studioId, body.formatId ?? null)
  }

  @Put('formats/:id')
  @ApiZodBody(cqFormatBodySchema)
  updateFormat(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(cqFormatBodySchema)) body: z.output<typeof cqFormatBodySchema>) {
    return this.cq.updateFormat(studioId, id, body)
  }

  @Delete('formats/:id')
  @HttpCode(204)
  async removeFormat(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.cq.deleteFormat(studioId, id)
  }

  /** What the image of the form as it is now (not saved) shows: the app draws it. */
  @Post('preview')
  @HttpCode(200)
  @RenderThrottle()
  @ApiZodBody(customerQuotationSchema)
  preview(@StudioId() studioId: string, @Body(zod(customerQuotationSchema)) body: z.output<typeof customerQuotationSchema>) {
    return this.cq.preview(studioId, body)
  }

  /** What the saved quotation's image shows, for the app to draw (and the version that already shows it). */
  @Get(':id/render')
  @RenderThrottle()
  render(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cq.renderInfo(studioId, id)
  }

  @Get(':id')
  one(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cq.detail(studioId, id)
  }

  @Post()
  @ApiZodBody(customerQuotationSchema)
  create(@StudioId() studioId: string, @Body(zod(customerQuotationSchema)) body: z.output<typeof customerQuotationSchema>) {
    return this.cq.create(studioId, body)
  }

  /** Saves; for a quotation that already has an image the app then makes a new version (earlier ones stay). */
  @Put(':id')
  @ApiZodBody(customerQuotationSchema)
  update(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(customerQuotationSchema)) body: z.output<typeof customerQuotationSchema>) {
    return this.cq.update(studioId, id, body)
  }

  /** multipart/form-data: `image` (the JPEG the app drew) and `hash`. Keeps it and its A4 PDF as a new version (only when something shown changed). */
  @Post(':id/generate')
  @HttpCode(200)
  @RenderThrottle()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('image', uploadOptions(15)))
  generate(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Upload | undefined, @Body(zod(generateSchema)) body: z.output<typeof generateSchema>) {
    return this.cq.generate(studioId, id, file, body.hash)
  }

  /** The studio sent, downloaded or copied the image. */
  @Post(':id/sent')
  @HttpCode(200)
  sent(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cq.markSent(studioId, id)
  }

  @Patch(':id/status')
  @ApiZodBody(cqStatusSchema)
  status(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(cqStatusSchema)) body: z.output<typeof cqStatusSchema>) {
    return this.cq.setStatus(studioId, id, body.status)
  }

  @Post(':id/duplicate')
  duplicate(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cq.duplicate(studioId, id)
  }

  @Post(':id/link')
  @HttpCode(200)
  @ApiZodBody(cqLinkSchema)
  link(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(cqLinkSchema)) body: z.output<typeof cqLinkSchema>) {
    return this.cq.link(studioId, id, body.bookingId)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.cq.remove(studioId, id)
  }
}

/** A generated JPEG / PDF, through a short-lived signed link (no session needed, nothing else reachable). */
@ApiTags('quotations')
@Public()
@UseGuards(CqOnGuard)
@Controller('public/cq-files')
export class CqFilesController {
  constructor(private readonly cq: CustomerQuotationsService) {}

  @Get(':token')
  @PublicThrottle()
  async file(@Param('token') token: string, @Query('download') download: string | undefined, @Res() res: Response) {
    const t = readCqFileToken(token)
    if (!t) throw notFound('File')
    const stream = await this.cq.openFile(t.key)
    if (!stream) throw notFound('File')
    res.setHeader('Content-Type', t.type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, max-age=600')
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${t.name.replace(/[^\w.\-]/g, '_')}"`)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  }
}
