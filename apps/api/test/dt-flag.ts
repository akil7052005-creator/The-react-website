// Imported first by the default-templates tests: sets DEFAULT_TEMPLATES_ENABLED before the app (and its
// config) loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.DEFAULT_TEMPLATES_ENABLED

export function setDtFlag(on: boolean) {
  if (on) process.env.DEFAULT_TEMPLATES_ENABLED = 'true'
  else delete process.env.DEFAULT_TEMPLATES_ENABLED
}

export function restoreDtFlag() {
  if (previous === undefined) delete process.env.DEFAULT_TEMPLATES_ENABLED
  else process.env.DEFAULT_TEMPLATES_ENABLED = previous
}
