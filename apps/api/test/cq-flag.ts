// Imported first by the Customer quotations tests: sets CUSTOMER_QUOTATIONS_ENABLED before the app (and
// its config) loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.CUSTOMER_QUOTATIONS_ENABLED

export function setCqFlag(on: boolean) {
  if (on) process.env.CUSTOMER_QUOTATIONS_ENABLED = 'true'
  else delete process.env.CUSTOMER_QUOTATIONS_ENABLED
}

export function restoreCqFlag() {
  if (previous === undefined) delete process.env.CUSTOMER_QUOTATIONS_ENABLED
  else process.env.CUSTOMER_QUOTATIONS_ENABLED = previous
}
