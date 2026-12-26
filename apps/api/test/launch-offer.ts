import type { PrismaClient } from '@prisma/client'

// The closed "free until 31 Dec 2026" offer: studios that signed up under it keep its terms (Subscription.keptTerms).
// New sign-ups get the flat 5-day trial, so tests of the old terms put a studio on them explicitly.

/** The offer's last moment: 31 Dec 2026, 23:59:59 IST. */
export const LAUNCH_OFFER_END = new Date('2026-12-31T18:29:59.000Z')

/** The Free plan's terms while the offer ran (what the migration copies onto each studio that held the plan). */
export const LAUNCH_OFFER_TERMS = {
  tagline: 'Free Subscription Up to December 31',
  limits: {
    eventsPerMonth: null,
    eventsTotal: 5,
    photosPerEvent: 3500,
    uploadGbPerMonth: null,
    uploadGbTotal: 500,
    trialDays: 14,
    galleryDays: 7,
    favourites: false,
    albums: 2,
    storageGb: null,
    teamSeats: 1,
    includedCredits: 0,
    maxPhotoMb: 100,
    maxFilesPerUpload: 3500,
    uploadConcurrency: 4,
    launchOffer: true,
  },
  features: [
    '5 customer events in November + 5 in December',
    'Up to 3,500 photos per event',
    '500 GB of uploads each month',
    'Customer gallery open 7 days',
    'No card needed',
    'Customers pick with a heart',
  ],
}

/** Puts a Free-trial studio on the closed offer: it ends 31 Dec 2026, 23:59:59 IST and keeps the old terms. */
export async function putOnLaunchOffer(prisma: PrismaClient, studioId: string) {
  await prisma.subscription.update({ where: { studioId }, data: { currentPeriodEnd: LAUNCH_OFFER_END, keptTerms: LAUNCH_OFFER_TERMS } })
}
