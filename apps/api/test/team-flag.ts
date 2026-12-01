// Imported first by the assign-team tests: sets ASSIGN_TEAM_ENABLED before the app (and its
// config) loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.ASSIGN_TEAM_ENABLED

export function setTeamFlag(on: boolean) {
  if (on) process.env.ASSIGN_TEAM_ENABLED = 'true'
  else delete process.env.ASSIGN_TEAM_ENABLED
}

export function restoreTeamFlag() {
  if (previous === undefined) delete process.env.ASSIGN_TEAM_ENABLED
  else process.env.ASSIGN_TEAM_ENABLED = previous
}
