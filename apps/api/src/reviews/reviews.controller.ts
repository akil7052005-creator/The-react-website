import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { appReviewSchema, customerReviewSchema, reviewListQuerySchema, reviewSettingsSchema, reviewToggleSchema, visitorReviewSchema, type ReviewListQuery } from '@weddyzone/shared'
import type { Request } from 'express'
import type { z } from 'zod'
import { AuthUser, CurrentUser, Public, Roles, StudioId } from '../auth/auth.decorators'
import { PublicThrottle } from '../common/throttle'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { AuditService } from '../core/audit.service'
import { ClientSelectionService, clientTokenFrom } from '../selections/client-selection.service'
import { ReviewsService } from './reviews.service'

// Reviews endpoints. With REVIEWS_ENABLED off each one answers 404 (ReviewsService.assertOn).

/** Review submissions: a few a minute per address at most. */
const SubmitThrottle = () => Throttle({ default: { limit: 10, ttl: 60_000 } })

/** Visitor reviews need no sign-in, so they are limited harder: ten an hour per address. */
const VisitorThrottle = () => Throttle({ default: { limit: 10, ttl: 3_600_000 } })

/** The customer, signed in to their photo-selection page with the selection code (X-Client-Token). */
@ApiTags('reviews')
@Public()
@Controller('public/selection/:id/review')
export class ClientReviewController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly client: ClientSelectionService,
  ) {}

  private async gallery(id: string, req: Request) {
    this.reviews.assertOn()
    return this.client.open(id, clientTokenFrom(req))
  }

  /** Read by the page itself: "nothing to show" when Reviews is off (see ReviewsService.on). */
  @Get()
  @PublicThrottle()
  async prompt(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.reviews.customerPrompt(await this.client.open(id, clientTokenFrom(req)))
  }

  @Post('dismiss')
  @HttpCode(204)
  @PublicThrottle()
  async dismiss(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.reviews.customerDismiss(await this.gallery(id, req))
  }

  @Post()
  @HttpCode(201)
  @SubmitThrottle()
  @ApiZodBody(customerReviewSchema)
  async submit(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Body(zod(customerReviewSchema)) body: z.output<typeof customerReviewSchema>) {
    return this.reviews.customerSubmit(await this.gallery(id, req), body)
  }
}

/** The studio's Reviews page, its Google review link, and the "rate Wedmanage" popup. */
@ApiTags('reviews')
@Controller('reviews')
export class StudioReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(reviewListQuerySchema)) q: ReviewListQuery) {
    return this.reviews.list(studioId, q)
  }

  @Get('summary')
  summary(@StudioId() studioId: string) {
    return this.reviews.summary(studioId)
  }

  @Get('projects')
  projects(@StudioId() studioId: string) {
    return this.reviews.projectRatings(studioId)
  }

  @Get('settings')
  settings(@StudioId() studioId: string) {
    return this.reviews.settings(studioId)
  }

  @Put('settings')
  @ApiZodBody(reviewSettingsSchema)
  saveSettings(@StudioId() studioId: string, @Body(zod(reviewSettingsSchema)) body: z.output<typeof reviewSettingsSchema>) {
    return this.reviews.saveSettings(studioId, body.googleReviewUrl)
  }

  @Get('app-prompt')
  appPrompt(@StudioId() studioId: string) {
    return this.reviews.appPrompt(studioId)
  }

  @Post('app-prompt/dismiss')
  @HttpCode(200)
  appDismiss(@StudioId() studioId: string) {
    return this.reviews.appDismiss(studioId)
  }

  @Post('app-prompt/never')
  @HttpCode(204)
  async appNever(@StudioId() studioId: string) {
    await this.reviews.appNever(studioId)
  }

  @Post('app')
  @HttpCode(201)
  @SubmitThrottle()
  @ApiZodBody(appReviewSchema)
  appSubmit(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Body(zod(appReviewSchema)) body: z.output<typeof appReviewSchema>) {
    return this.reviews.appSubmit(studioId, user.userId, body)
  }

  @Patch(':id/website')
  @ApiZodBody(reviewToggleSchema)
  website(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(reviewToggleSchema)) body: z.output<typeof reviewToggleSchema>) {
    return this.reviews.setShowOnWebsite(studioId, id, body.on)
  }

  @Patch(':id/hide')
  @HttpCode(204)
  async hide(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.reviews.hide(studioId, id)
  }
}

/** Admin → App Reviews. SUPER_ADMIN only; changes are audited. */
@ApiTags('admin')
@Roles('SUPER_ADMIN')
@Throttle({ default: { limit: config().RATE_LIMIT_ADMIN_PER_MIN, ttl: 60_000 } })
@Controller('admin/app-reviews')
export class AdminAppReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.reviews.adminList()
  }

  @Get('couples')
  couples() {
    return this.reviews.adminCouples()
  }

  @Patch('couples/:id/home')
  @ApiZodBody(reviewToggleSchema)
  async coupleHome(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body(zod(reviewToggleSchema)) body: z.output<typeof reviewToggleSchema>) {
    const r = await this.reviews.adminCoupleShowOnHome(id, body.on)
    await this.audit.record(user.userId, req, { action: 'customer_review.home', target: { type: 'customer_review', id }, summary: `${body.on ? 'Showed' : 'Removed'} a couple's review of ${r.studioName} ${body.on ? 'on' : 'from'} the home page` })
    return r
  }

  @Patch(':id/home')
  @ApiZodBody(reviewToggleSchema)
  async home(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body(zod(reviewToggleSchema)) body: z.output<typeof reviewToggleSchema>) {
    const r = await this.reviews.adminShowOnHome(id, body.on)
    await this.audit.record(user.userId, req, { action: 'app_review.home', target: { type: 'app_review', id }, summary: `${body.on ? 'Showed' : 'Removed'} ${r.studioName}'s review ${body.on ? 'on' : 'from'} the home page` })
    return r
  }

  @Patch(':id/hide')
  @HttpCode(204)
  async hide(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    await this.reviews.adminHide(id)
    await this.audit.record(user.userId, req, { action: 'app_review.hide', target: { type: 'app_review', id }, summary: 'Hid an app review' })
  }
}

/** The Wedmanage home page and a studio's My Website. Reviews that are switched on only. */
@ApiTags('reviews')
@Public()
@Controller('public')
export class PublicReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('app-reviews')
  @PublicThrottle()
  home() {
    return this.reviews.publicAppReviews()
  }

  /** A visitor's review from the home page. It shows on the home page at once; the admin can switch it off or hide it. */
  @Post('app-reviews')
  @HttpCode(201)
  @VisitorThrottle()
  @ApiZodBody(visitorReviewSchema)
  visitorSubmit(@Body(zod(visitorReviewSchema)) body: z.output<typeof visitorReviewSchema>) {
    return this.reviews.visitorSubmit(body)
  }

  @Get('sites/:slug/reviews')
  @PublicThrottle()
  site(@Param('slug') slug: string) {
    return this.reviews.publicSiteReviews(slug)
  }
}
