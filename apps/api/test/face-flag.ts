// Imported first by the Face Recognition tests: sets FACE_RECOGNITION_ENABLED before the app (and its
// config) loads. Each test file has a fresh module registry, so config() is read again per file.
const previous = process.env.FACE_RECOGNITION_ENABLED

export function setFaceFlag(on: boolean) {
  if (on) process.env.FACE_RECOGNITION_ENABLED = 'true'
  else delete process.env.FACE_RECOGNITION_ENABLED
}

export function restoreFaceFlag() {
  if (previous === undefined) delete process.env.FACE_RECOGNITION_ENABLED
  else process.env.FACE_RECOGNITION_ENABLED = previous
}
