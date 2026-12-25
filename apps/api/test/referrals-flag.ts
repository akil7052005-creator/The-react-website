// Imported first by the Refer & Earn tests: sets REFERRALS_ENABLED before the app (and its config)
// loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.REFERRALS_ENABLED

export function setReferralsFlag(on: boolean) {
  if (on) process.env.REFERRALS_ENABLED = 'true'
  else delete process.env.REFERRALS_ENABLED
}

export function restoreReferralsFlag() {
  if (previous === undefined) delete process.env.REFERRALS_ENABLED
  else process.env.REFERRALS_ENABLED = previous
}
