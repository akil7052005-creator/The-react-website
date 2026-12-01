import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import {
  quotationActiveSchema,
  quotationLinkSchema,
  quotationResponseListQuerySchema,
  quotationResponseSchema,
  quotationSchema,
  quotationSearchQuerySchema,
  quotationStatusSchema,
} from '@weddyzone/shared'
import type { Request } from 'express'
import { z } from 'zod'
import { Public, StudioId } from '../auth/auth.decorators'
import { PublicThrottle } from '../common/throttle'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { assertQuotationsOn, QuotationsOnGuard, QuotationsService } from './quotations.service'

/** A studio's quotations. 404 while QUOTATIONS_ENABLED is off; another studio's quotation is a 404. */
@ApiTags('quotations')
@UseGuards(QuotationsOnGuard)
@Controller('quotations')
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  list(@StudioId() studioId: string) {
    assertQuotationsOn()
    return this.quotations.list(studioId)
  }

  /** The studio name and contact details from Settings, for a new quotation. */
  @Get('defaults')
  defaults(@StudioId() studioId: string) {
    assertQuotationsOn()
    return this.quotations.defaults(studioId)
  }

  @Get(':id')
  one(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertQuotationsOn()
    return this.quotations.one(studioId, id)
  }

  @Post()
  @ApiZodBody(quotationSchema)
  create(@StudioId() studioId: string, @Body(zod(quotationSchema)) body: z.output<typeof quotationSchema>) {
    assertQuotationsOn()
    return this.quotations.create(studioId, body)
  }

  @Put(':id')
  @ApiZodBody(quotationSchema)
  update(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(quotationSchema)) body: z.output<typeof quotationSchema>) {
    assertQuotationsOn()
    return this.quotations.update(studioId, id, body)
  }

  @Patch(':id/active')
  @ApiZodBody(quotationActiveSchema)
  active(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(quotationActiveSchema)) body: z.output<typeof quotationActiveSchema>) {
    assertQuotationsOn()
    return this.quotations.setActive(studioId, id, body.active)
  }

  @Post(':id/duplicate')
  duplicate(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertQuotationsOn()
    return this.quotations.duplicate(studioId, id)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertQuotationsOn()
    await this.quotations.remove(studioId, id)
  }
}

/** What customers sent from quotation links. */
@ApiTags('quotations')
@UseGuards(QuotationsOnGuard)
@Controller('quotation-responses')
export class QuotationResponsesController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(quotationResponseListQuerySchema)) q: z.output<typeof quotationResponseListQuerySchema>) {
    assertQuotationsOn()
    return this.quotations.responses(studioId, q)
  }

  /** Add booking's customer-name suggestions (this studio only, not yet Booked). */
  @Get('search')
  search(@StudioId() studioId: string, @Query(zod(quotationSearchQuerySchema)) q: z.output<typeof quotationSearchQuerySchema>) {
    assertQuotationsOn()
    return this.quotations.search(studioId, q.q)
  }

  @Get(':id')
  one(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertQuotationsOn()
    return this.quotations.responseOne(studioId, id)
  }

  @Patch(':id/status')
  @ApiZodBody(quotationStatusSchema)
  status(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(quotationStatusSchema)) body: z.output<typeof quotationStatusSchema>) {
    assertQuotationsOn()
    return this.quotations.setStatus(studioId, id, body.status)
  }

  /** The booking saved from this response: linked, and the response becomes Booked. */
  @Post(':id/link')
  @HttpCode(200)
  @ApiZodBody(quotationLinkSchema)
  link(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(quotationLinkSchema)) body: z.output<typeof quotationLinkSchema>) {
    assertQuotationsOn()
    return this.quotations.link(studioId, id, body.bookingId)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertQuotationsOn()
    await this.quotations.removeResponse(studioId, id)
  }
}

/** Submissions: a stricter limit per IP per minute on top of the per-hour checks in the service. */
const SubmitThrottle = () => Throttle({ default: { limit: Math.max(2, config().RATE_LIMIT_CODE_PER_MIN), ttl: 60_000 } })

/** The customer's quotation link (/q/<token> on the website; the API is /public/q/<token>): no login. */
@ApiTags('quotations')
@Public()
@UseGuards(QuotationsOnGuard)
@Controller('public/q')
export class PublicQuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get(':token')
  @PublicThrottle()
  page(@Param('token') token: string) {
    assertQuotationsOn()
    return this.quotations.publicPage(token)
  }

  @Post(':token/responses')
  @HttpCode(201)
  @SubmitThrottle()
  @ApiZodBody(quotationResponseSchema)
  submit(@Param('token') token: string, @Body(zod(quotationResponseSchema)) body: z.output<typeof quotationResponseSchema>, @Req() req: Request) {
    assertQuotationsOn()
    return this.quotations.submit(token, body, req.ip ?? 'unknown')
  }
}
