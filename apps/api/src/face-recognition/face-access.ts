import { createHash, createHmac, randomBytes } from 'node:crypto'
import { HttpStatus } from '@nestjs/common'
import { ERROR_CODES, FACE_DEFAULT_MAX_PER_EVENT, FACE_DEFAULT_MAX_PER_MONTH, type FaceUnavailable } from '@weddyzone/shared'
import { AppError, notFound } from '../common/errors'
import { config } from '../config'
import type { PrismaService } from '../prisma/prisma.service'

// Small helpers shared by the Face Recognition services: the flag, VIP and admin checks, tokens and
// short-lived signed image links.

/** With FACE_RECOGNITION_ENABLED off every Face Recognition address answers 404, as if it didn't exist. */
export function assertFaceOn() {
  if (!config().FACE_RECOGNITION_ENABLED) throw notFound('Page')
}

export const newToken = () => randomBytes(18).toString('base64url') // 24 URL-safe characters
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')

export const faceVipRequired = () => new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.PLAN_LIMIT, 'Face Recognition is part of the VIP plan.', undefined, { resource: 'faceRecognition' })
export const faceDisabled = () => new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN, 'Face Recognition is turned off for your studio. Please contact Wedmanage support.')

export async function faceCaps(prisma: PrismaService, studioId: string) {
  const row = await prisma.faceStudioSetting.findUnique({ where: { studioId } })
  return { disabled: row?.disabled ?? false, maxPerEvent: row?.maxPerEvent ?? FACE_DEFAULT_MAX_PER_EVENT, maxPerMonth: row?.maxPerMonth ?? FACE_DEFAULT_MAX_PER_MONTH }
}

/**
 * Why this studio can't use Face Recognition, or null. VIP = the ALL_ACCESS plan, checked on the
 * server; so is a live Free trial (the 5-day trial, capped to 1 customer event and 200 photos by the plan's
 * limits, the same ones Photo Selection has). It does not reach a Free trial that has ended or been cancelled, a studio
 * on the closed 31 Dec offer (it never had Face Recognition: its kept terms say so) or Pro. `kept`: about an event
 * the studio keeps without VIP (FaceEvent.keptAccess); the admin's off switch still applies.
 */
export async function faceUnavailable(prisma: PrismaService, studioId: string, kept = false, now = new Date()): Promise<FaceUnavailable | null> {
  const [caps, sub] = await Promise.all([
    faceCaps(prisma, studioId),
    prisma.subscription.findUnique({ where: { studioId }, select: { status: true, isTrial: true, currentPeriodEnd: true, keptTerms: true, plan: { select: { code: true } } } }),
  ])
  if (caps.disabled) return 'DISABLED_BY_ADMIN'
  const liveFreeTrial = sub?.plan.code === 'STARTER' && sub.isTrial && sub.keptTerms === null && sub.status !== 'CANCELLED' && sub.currentPeriodEnd > now
  if (!kept && sub?.plan.code !== 'ALL_ACCESS' && !liveFreeTrial) return 'NOT_VIP'
  return null
}

export const faceUnavailableError = (why: FaceUnavailable) => (why === 'NOT_VIP' ? faceVipRequired() : faceDisabled())

/** For anything new (turning Face Recognition on for an event): VIP only. */
export async function assertFaceAllowed(prisma: PrismaService, studioId: string, kept = false) {
  assertFaceOn()
  const why = await faceUnavailable(prisma, studioId, kept)
  if (why) throw faceUnavailableError(why)
}

/** For one event that is already set up: VIP, or the studio keeps this event. */
export async function assertFaceEventAllowed(prisma: PrismaService, studioId: string, projectId: string) {
  assertFaceOn()
  const kept = await prisma.faceEvent.findFirst({ where: { studioId, projectId, keptAccess: true, purgedAt: null }, select: { id: true } })
  await assertFaceAllowed(prisma, studioId, Boolean(kept))
}

const signSecret = () => `face-gallery:${config().JWT_ACCESS_SECRET}`
/** Image links in a guest gallery last an hour (rounded, so browsers can cache them). */
const LINK_HOURS = 2

export function signedPath(base: string, now = Date.now()) {
  const exp = Math.ceil(now / 3_600_000) * 3_600_000 + (LINK_HOURS - 1) * 3_600_000
  const sig = createHmac('sha256', signSecret()).update(`${base}:${exp}`).digest('base64url').slice(0, 32)
  return `${base}?exp=${exp}&sig=${sig}`
}

export function checkSignature(base: string, exp: string | undefined, sig: string | undefined, now = Date.now()) {
  const e = Number(exp)
  if (!e || !sig || e < now) return false
  const want = createHmac('sha256', signSecret()).update(`${base}:${e}`).digest('base64url').slice(0, 32)
  return want.length === sig.length && createHash('sha256').update(want).digest('hex') === createHash('sha256').update(sig).digest('hex')
}
