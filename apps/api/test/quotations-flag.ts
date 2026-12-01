// Imported first by the Quotations tests: sets QUOTATIONS_ENABLED before the app (and its config)
// loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.QUOTATIONS_ENABLED

export function setQuotationsFlag(on: boolean) {
  if (on) process.env.QUOTATIONS_ENABLED = 'true'
  else delete process.env.QUOTATIONS_ENABLED
}

export function restoreQuotationsFlag() {
  if (previous === undefined) delete process.env.QUOTATIONS_ENABLED
  else process.env.QUOTATIONS_ENABLED = previous
}
