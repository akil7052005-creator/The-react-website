// Imported first by the shared-categories tests: sets SHARED_CATEGORIES_ENABLED before the app (and its
// config) loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.SHARED_CATEGORIES_ENABLED

export function setSharedCategoriesFlag(on: boolean) {
  if (on) process.env.SHARED_CATEGORIES_ENABLED = 'true'
  else delete process.env.SHARED_CATEGORIES_ENABLED
}

export function restoreSharedCategoriesFlag() {
  if (previous === undefined) delete process.env.SHARED_CATEGORIES_ENABLED
  else process.env.SHARED_CATEGORIES_ENABLED = previous
}
