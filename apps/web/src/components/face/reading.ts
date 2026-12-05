// What the People page and the photo upload both do: read the guests' registration photos, read a photo's
// faces and send them to be compared. Faces that belong to no registered guest are dropped by the server.

import type { FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { loadFaceEngine, readFaces, readSelfie } from './engine'

export const peopleBase = (projectId: string) => `/face-recognition/${projectId}/people`

/** Reads the guest photos not read yet. Returns how many failed. */
export async function readNewSelfies(projectId: string, selfies: FacePeopleDto['selfies'], onProgress?: (done: number, total: number) => void) {
  let failed = 0
  for (const [i, s] of selfies.entries()) {
    onProgress?.(i, selfies.length)
    try {
      const descriptor = await readSelfie(s.url)
      const descriptor2 = s.url2 ? await readSelfie(s.url2) : null
      await api.post(`${peopleBase(projectId)}/selfie`, { guestId: s.guestId, descriptor, descriptor2 })
    } catch {
      failed++
    }
  }
  return failed
}

/** One photo's faces, read from `picture` (the original when we have it), sent to be compared. */
export async function readPhoto(projectId: string, photoId: string, picture: Blob) {
  const found = await readFaces(picture)
  await api.post(`${peopleBase(projectId)}/photo`, { photoId, aspect: found.aspect, faces: found.faces.map(({ box, descriptor, low }) => ({ box, descriptor, ...(low ? { low } : {}) })) })
}

export interface UploadReading {
  queued: number
  read: number
  failed: number
}

/**
 * Looks for registered guests in the originals while they upload: one photo at a time, alongside the
 * upload, which never waits for it. A photo that can't be read stays "still to read" on the People page.
 */
export function createUploadReader(projectId: string, onChange: (r: UploadReading) => void) {
  const state: UploadReading = { queued: 0, read: 0, failed: 0 }
  let stopped = false
  let chain: Promise<unknown> = (async () => {
    await loadFaceEngine()
    const data = await api.get<FacePeopleDto>(peopleBase(projectId))
    await readNewSelfies(projectId, data.selfies)
  })().catch(() => undefined)
  return {
    state,
    push(file: Blob, photoId: string) {
      state.queued++
      onChange({ ...state })
      chain = chain.then(async () => {
        if (stopped) return
        try {
          await readPhoto(projectId, photoId, file)
          state.read++
        } catch {
          state.failed++
        }
        onChange({ ...state })
      })
    },
    /** Resolves when everything pushed so far has been tried (or reading was stopped). */
    done: () => chain.then(() => ({ ...state })),
    stop() {
      stopped = true
    },
  }
}
