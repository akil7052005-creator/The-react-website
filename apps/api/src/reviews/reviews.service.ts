import { Injectable, Logger } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import {
  appReviewEligible,
  appReviewPromptDue,
  istDateTime,
  type AdminCoupleReviewDto,
  type AppReviewDto,
  type AppReviewListDto,
  type AppReviewPromptDto,
  type CustomerReviewDto,
  type CustomerReviewListDto,
  type CustomerReviewPromptDto,
  type CustomerReviewResultDto,
  type PublicAppReviewsDto,
  type PublicSiteReviewDto,
  type ReviewListQuery,
  type ReviewSummaryDto,
} from '@weddyzone/shared'
import { AppError, badRequest, conflict, notFound } from '../common/errors'
import { config } from '../config'
import { fileUrls } from '../core/files.service'
import { NotificationsService } from '../core/notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import type { OpenGallery } from '../selections/selections.service'

// Reviews. A) A customer rates the studio from their photo-selection page (one review per project);
// the studio gets a bell notification, sees it on Reviews, and may show it on My Website.
// B) A studio rates Wedmanage from its dashboard; when the studio allowed it, the review goes on the home page by
// itself. C) A visitor on the public home page rates Wedmanage (stored in the same table as B, source VISITOR, no
// studio); it goes on the home page by itself too. In both cases the admin's Show on Home switch (and Hide) takes a
// review down again. Popup state lives here (review_prompt_state), so it follows the user across devices. Review text is stored as typed and always shown as plain text.

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)
const DAY = 86_400_000

@Injectable()
export class ReviewsService {
  private readonly log = new Logger('Reviews')

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** With REVIEWS_ENABLED off every Reviews address answers 404, as if it didn't exist. */
  assertOn() {
    if (!config().REVIEWS_ENABLED) throw notFound('Page')
  }

  /**
   * The three reads public pages make on their own (customer popup, home page, My Website): with
   * REVIEWS_ENABLED off they answer "nothing to show" instead of 404, so those pages log no errors
   * and look exactly as before.
   */
  get on() {
    return config().REVIEWS_ENABLED
  }

  // ---------------------------------------------------------------- A) customer → studio

  private customerKey(projectId: string) {
    return `customer:${projectId}`
  }

  async customerPrompt(s: OpenGallery): Promise<CustomerReviewPromptDto> {
    if (!this.on) return { show: false, studioName: s.studio.name }
    const done = await this.prisma.customerReview.findUnique({ where: { projectId: s.id }, select: { id: true } })
    return { show: !done, studioName: s.studio.name }
  }

  /** X: hidden for this visit (the page remembers the visit); counted here. */
  async customerDismiss(s: OpenGallery) {
    this.assertOn()
    const key = this.customerKey(s.id)
    await this.prisma.reviewPromptState.upsert({
      where: { promptKey: key },
      create: { promptKey: key, audience: 'customer', studioId: s.studioId, projectId: s.id, dismissCount: 1, lastDismissedAt: new Date() },
      update: { dismissCount: { increment: 1 }, lastDismissedAt: new Date() },
    })
  }

  async customerSubmit(s: OpenGallery, b: { rating: number; text?: string }): Promise<CustomerReviewResultDto> {
    this.assertOn()
    const key = this.customerKey(s.id)
    const customerName = s.event.client.name
    const eventName = s.event.title
    try {
      await this.prisma.$transaction([
        this.prisma.customerReview.create({
          data: { studioId: s.studioId, projectId: s.id, selectionCode: s.code, customerName, eventName, rating: b.rating, text: b.text || null },
        }),
        this.prisma.reviewPromptState.upsert({
          where: { promptKey: key },
          create: { promptKey: key, audience: 'customer', studioId: s.studioId, projectId: s.id, reviewed: true },
          update: { reviewed: true },
        }),
      ])
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw conflict('You have already reviewed this event. Thank you!')
      throw e
    }
    await this.notifications.notify(s.studioId, {
      type: 'CUSTOMER_REVIEW',
      title: `${'⭐'.repeat(b.rating)} New review from ${customerName}`,
      body: `(${eventName})${b.text ? `: ${b.text.slice(0, 120)}${b.text.length > 120 ? '…' : ''}` : ''}`,
      link: `/reviews?review=${s.id}`,
      icon: 'star',
    })
    this.log.log(`customer review (${b.rating}★) for selection ${s.id}`)
    const studio = await this.prisma.studio.findUnique({ where: { id: s.studioId }, select: { googleReviewUrl: true } })
    return { googleReviewUrl: b.rating >= 4 ? (studio?.googleReviewUrl ?? null) : null }
  }

  // ---------------------------------------------------------------- studio: Reviews page

  private visible(studioId: string): Prisma.CustomerReviewWhereInput {
    return { studioId, hidden: false }
  }

  private dto(r: { id: string; projectId: string; customerName: string; eventName: string; rating: number; text: string | null; showOnWebsite: boolean; createdAt: Date }): CustomerReviewDto {
    return { id: r.id, projectId: r.projectId, customerName: r.customerName, eventName: r.eventName, rating: r.rating, text: r.text, showOnWebsite: r.showOnWebsite, createdAt: r.createdAt.toISOString() }
  }

  async summary(studioId: string): Promise<ReviewSummaryDto> {
    this.assertOn()
    const rows = await this.prisma.customerReview.groupBy({ by: ['rating'], where: this.visible(studioId), _count: { _all: true } })
    const count = (r: number) => rows.find((x) => x.rating === r)?._count._all ?? 0
    const total = rows.reduce((n, x) => n + x._count._all, 0)
    const sum = rows.reduce((n, x) => n + x.rating * x._count._all, 0)
    return { average: total ? r1(sum / total) : null, total, five: count(5), four: count(4), threeOrLess: count(3) + count(2) + count(1) }
  }

  async list(studioId: string, q: ReviewListQuery): Promise<CustomerReviewListDto> {
    this.assertOn()
    const where: Prisma.CustomerReviewWhereInput = { ...this.visible(studioId) }
    if (q.rating) where.rating = q.rating === 'low' ? { lte: 3 } : Number(q.rating)
    if (q.from || q.to) {
      where.createdAt = {
        ...(q.from ? { gte: istDateTime(q.from, '00:00') } : {}),
        ...(q.to ? { lt: new Date(istDateTime(q.to, '00:00').getTime() + DAY) } : {}),
      }
    }
    const [rows, total, summary] = await Promise.all([
      this.prisma.customerReview.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.customerReview.count({ where }),
      this.summary(studioId),
    ])
    return { data: rows.map((r) => this.dto(r)), meta: { page: q.page, limit: q.limit, total }, summary }
  }

  private async own(studioId: string, id: string) {
    const r = await this.prisma.customerReview.findFirst({ where: { id, ...this.visible(studioId) } })
    if (!r) throw notFound('Review')
    return r
  }

  async setShowOnWebsite(studioId: string, id: string, on: boolean) {
    this.assertOn()
    await this.own(studioId, id)
    return this.dto(await this.prisma.customerReview.update({ where: { id }, data: { showOnWebsite: on } }))
  }

  async hide(studioId: string, id: string) {
    this.assertOn()
    await this.own(studioId, id)
    await this.prisma.customerReview.update({ where: { id }, data: { hidden: true, showOnWebsite: false } })
  }

  /** Photo Selection's "Reviewed" badge: project id → stars. */
  async projectRatings(studioId: string): Promise<Record<string, number>> {
    this.assertOn()
    const rows = await this.prisma.customerReview.findMany({ where: this.visible(studioId), select: { projectId: true, rating: true } })
    return Object.fromEntries(rows.map((r) => [r.projectId, r.rating]))
  }

  async settings(studioId: string) {
    this.assertOn()
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { googleReviewUrl: true } })
    return { googleReviewUrl: s.googleReviewUrl ?? '' }
  }

  async saveSettings(studioId: string, googleReviewUrl: string) {
    this.assertOn()
    await this.prisma.studio.update({ where: { id: studioId }, data: { googleReviewUrl: googleReviewUrl || null } })
    return { googleReviewUrl }
  }

  // ---------------------------------------------------------------- B) studio → Wedmanage

  private studioKey(studioId: string) {
    return `studio:${studioId}`
  }

  async appPrompt(studioId: string, now = new Date()): Promise<AppReviewPromptDto> {
    this.assertOn()
    const [studio, sent, state, review] = await Promise.all([
      this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { createdAt: true } }),
      this.prisma.selection.count({ where: { studioId, deletedAt: null, OR: [{ sharedAt: { not: null } }, { lastSentAt: { not: null } }] } }),
      this.prisma.reviewPromptState.findUnique({ where: { promptKey: this.studioKey(studioId) } }),
      this.prisma.appReview.findUnique({ where: { studioId }, select: { id: true } }),
    ])
    const s = { reviewed: Boolean(review) || (state?.reviewed ?? false), neverShow: state?.neverShow ?? false, dismissCount: state?.dismissCount ?? 0, lastDismissedAt: state?.lastDismissedAt ?? null }
    return appReviewPromptDue(s, appReviewEligible(studio.createdAt, sent > 0, now), now)
  }

  async appDismiss(studioId: string) {
    this.assertOn()
    const key = this.studioKey(studioId)
    const st = await this.prisma.reviewPromptState.upsert({
      where: { promptKey: key },
      create: { promptKey: key, audience: 'studio', studioId, dismissCount: 1, lastDismissedAt: new Date() },
      update: { dismissCount: { increment: 1 }, lastDismissedAt: new Date() },
    })
    return { dismissCount: st.dismissCount }
  }

  async appNever(studioId: string) {
    this.assertOn()
    const key = this.studioKey(studioId)
    const st = await this.prisma.reviewPromptState.findUnique({ where: { promptKey: key } })
    // "Don't show again" is offered only after three X clicks.
    if (!st || st.dismissCount < 3) throw badRequest('Not available yet')
    await this.prisma.reviewPromptState.update({ where: { promptKey: key }, data: { neverShow: true } })
  }

  async appSubmit(studioId: string, userId: string, b: { rating: number; text?: string; publicOk: boolean }) {
    this.assertOn()
    const key = this.studioKey(studioId)
    try {
      await this.prisma.$transaction([
        // On the home page at once when the studio allowed it; the admin can still switch it off or hide it.
        this.prisma.appReview.create({ data: { studioId, userId, rating: b.rating, text: b.text || null, publicOk: b.publicOk, showOnHome: b.publicOk } }),
        this.prisma.reviewPromptState.upsert({ where: { promptKey: key }, create: { promptKey: key, audience: 'studio', studioId, reviewed: true }, update: { reviewed: true } }),
      ])
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw conflict('Your studio has already reviewed Wedmanage. Thank you!')
      throw e
    }
    this.log.log(`app review (${b.rating}★) from studio ${studioId}`)
    return { ok: true }
  }

  // ---------------------------------------------------------------- C) visitor → Wedmanage (public home page)

  /**
   * One review from the home page (the box or the 3-minute card). Stored with no studio and shown on the home page at
   * once; the admin can switch it off (Show on Home) or Hide it. A bot that fills the hidden "website" field gets the same
   * answer and nothing is stored.
   */
  async visitorSubmit(b: { name: string; rating: number; text?: string; website?: string }) {
    this.assertOn()
    if (b.website) return { ok: true }
    await this.prisma.appReview.create({ data: { source: 'VISITOR', visitorName: b.name, rating: b.rating, text: b.text || null, publicOk: true, showOnHome: true } })
    this.log.log(`visitor review (${b.rating}★) shown on the home page`)
    return { ok: true }
  }

  // ---------------------------------------------------------------- admin

  private appDto(r: Prisma.AppReviewGetPayload<{ include: { studio: { select: { name: true; logoFileId: true } } } }>): AppReviewDto {
    return {
      id: r.id,
      studioId: r.studioId,
      source: r.source === 'VISITOR' ? 'VISITOR' : 'STUDIO',
      studioName: r.studio?.name ?? r.visitorName ?? 'Visitor',
      studioLogoUrl: r.studio?.logoFileId ? fileUrls.public(r.studio.logoFileId) : null,
      rating: r.rating,
      text: r.text,
      publicOk: r.publicOk,
      showOnHome: r.showOnHome,
      createdAt: r.createdAt.toISOString(),
    }
  }

  async adminList(): Promise<AppReviewListDto> {
    this.assertOn()
    const rows = await this.prisma.appReview.findMany({ where: { hidden: false }, include: { studio: { select: { name: true, logoFileId: true } } }, orderBy: { createdAt: 'desc' } })
    const total = rows.length
    return { data: rows.map((r) => this.appDto(r)), summary: { total, average: total ? r1(rows.reduce((n, r) => n + r.rating, 0) / total) : null } }
  }

  async adminShowOnHome(id: string, on: boolean) {
    this.assertOn()
    const r = await this.prisma.appReview.findFirst({ where: { id, hidden: false } })
    if (!r) throw notFound('Review')
    if (on && !r.publicOk) throw new AppError(409, 'CONFLICT', 'The studio didn’t allow this review to be shown publicly.')
    return this.appDto(await this.prisma.appReview.update({ where: { id }, data: { showOnHome: on }, include: { studio: { select: { name: true, logoFileId: true } } } }))
  }

  async adminHide(id: string) {
    this.assertOn()
    const r = await this.prisma.appReview.findFirst({ where: { id, hidden: false } })
    if (!r) throw notFound('Review')
    await this.prisma.appReview.update({ where: { id }, data: { hidden: true, showOnHome: false } })
    return r
  }

  // ---------------------------------------------------------------- admin: couples' reviews on the home page

  /** A couple's review can go on the home page only while its studio shows it on its own website. */
  private readonly publishedByStudio: Prisma.CustomerReviewWhereInput = { showOnWebsite: true, hidden: false, studio: { removedAt: null } }

  private coupleDto(r: Prisma.CustomerReviewGetPayload<{ include: { studio: { select: { name: true } } } }>): AdminCoupleReviewDto {
    return { id: r.id, customerName: r.customerName, studioName: r.studio.name, rating: r.rating, text: r.text, showOnHome: r.showOnHome, createdAt: r.createdAt.toISOString() }
  }

  async adminCouples(): Promise<AdminCoupleReviewDto[]> {
    this.assertOn()
    const rows = await this.prisma.customerReview.findMany({ where: this.publishedByStudio, include: { studio: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200 })
    return rows.map((r) => this.coupleDto(r))
  }

  async adminCoupleShowOnHome(id: string, on: boolean) {
    this.assertOn()
    const r = await this.prisma.customerReview.findFirst({ where: { id, ...this.publishedByStudio } })
    if (!r) throw notFound('Review')
    return this.coupleDto(await this.prisma.customerReview.update({ where: { id }, data: { showOnHome: on }, include: { studio: { select: { name: true } } } }))
  }

  // ---------------------------------------------------------------- public

  /** Home page: studios (the studio allowed it) and visitors show by themselves until the admin switches one off or hides it. Couples: the studio shows it on its website and the admin chose it. */
  async publicAppReviews(): Promise<PublicAppReviewsDto> {
    if (!this.on) return { on: false, average: null, total: 0, reviews: [] }
    const [rows, visitors, couples] = await Promise.all([
      this.prisma.appReview.findMany({
        where: { publicOk: true, showOnHome: true, hidden: false, studio: { removedAt: null } },
        include: { studio: { select: { name: true, logoFileId: true } } },
        orderBy: { createdAt: 'desc' },
        take: 12,
      }),
      this.prisma.appReview.findMany({ where: { source: 'VISITOR', publicOk: true, showOnHome: true, hidden: false }, orderBy: { createdAt: 'desc' }, take: 12 }),
      this.prisma.customerReview.findMany({ where: { ...this.publishedByStudio, showOnHome: true }, include: { studio: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 12 }),
    ])
    const total = rows.length + visitors.length
    const reviews = [
      ...rows.map((r) => ({
        at: r.createdAt,
        card: { audience: 'studio' as const, studioName: r.studio?.name ?? '', studioLogoUrl: r.studio?.logoFileId ? fileUrls.public(r.studio.logoFileId) : null, customerName: null, rating: r.rating, text: r.text },
      })),
      ...visitors.map((r) => ({ at: r.createdAt, card: { audience: 'visitor' as const, studioName: 'Wedmanage', studioLogoUrl: null, customerName: r.visitorName, rating: r.rating, text: r.text } })),
      ...couples.map((r) => ({ at: r.createdAt, card: { audience: 'couple' as const, studioName: r.studio.name, studioLogoUrl: null, customerName: r.customerName, rating: r.rating, text: r.text } })),
    ]
    return {
      on: true,
      average: total ? r1([...rows, ...visitors].reduce((n, r) => n + r.rating, 0) / total) : null,
      total,
      reviews: reviews.sort((a, b) => b.at.getTime() - a.at.getTime()).map((r) => r.card),
    }
  }

  /** My Website: only the reviews the studio chose to show. */
  async publicSiteReviews(slug: string): Promise<PublicSiteReviewDto[]> {
    if (!this.on) return []
    const studio = await this.prisma.studio.findUnique({ where: { slug }, select: { id: true, removedAt: true } })
    if (!studio || studio.removedAt) throw notFound('Website')
    const rows = await this.prisma.customerReview.findMany({ where: { studioId: studio.id, showOnWebsite: true, hidden: false }, orderBy: { createdAt: 'desc' }, take: 30 })
    return rows.map((r) => ({ customerName: r.customerName, eventName: r.eventName, rating: r.rating, text: r.text, createdAt: r.createdAt.toISOString() }))
  }
}
