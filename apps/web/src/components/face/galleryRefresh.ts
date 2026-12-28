import type { FaceGalleryDto } from '@weddyzone/shared'

/** How often a guest's open link page asks for new photos while the studio has not finished with it (live, or waiting to be shared). */
export const LIVE_REFRESH_MS = 45_000
/** How often it asks once the photos are shared: the studio may still add a missed photo or take a wrong one off, and the open page should follow. */
export const SHARED_REFRESH_MS = 90_000

/** The wait before a guest's link page asks again (the page itself pauses while its tab is hidden). */
export const galleryRefreshMs = (gallery: Pick<FaceGalleryDto, 'live' | 'waiting'> | undefined) => (gallery?.live || gallery?.waiting ? LIVE_REFRESH_MS : SHARED_REFRESH_MS)
