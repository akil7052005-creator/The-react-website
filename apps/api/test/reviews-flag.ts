// Imported first by the Reviews tests: sets REVIEWS_ENABLED before the app (and its config) loads.
// Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.REVIEWS_ENABLED

export function setReviewsFlag(on: boolean) {
  if (on) process.env.REVIEWS_ENABLED = 'true'
  else delete process.env.REVIEWS_ENABLED
}

export function restoreReviewsFlag() {
  if (previous === undefined) delete process.env.REVIEWS_ENABLED
  else process.env.REVIEWS_ENABLED = previous
}
