// The originals behind the guests' links: found in the folders the studio picks, and only the matched ones
// uploaded, each once. The files on the computer are only read.

import { MAX_ORIGINAL_BYTES, originalExt, type FaceGuestOriginalsDto, type FaceOriginalSignDto } from '@weddyzone/shared'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { hashFile, type DirEntryHandle, type FileEntryHandle } from '../selection/localCopy'
import { findOriginals } from './originals'
import { peopleBase } from './reading'

export type SendGuest = FaceGuestOriginalsDto['guests'][number]
export type SendPhoto = SendGuest['photos'][number]
export interface FoundOriginal {
  handle: FileEntryHandle
  size: number
}

/** The chosen guests' photos, each once. */
export const photosOf = (guests: SendGuest[]) => [...new Map(guests.flatMap((g) => g.photos.map((p) => [p.photoId, p] as const))).values()]

/** The originals of `wanted` that are in this folder (or the folders inside it), with their sizes. */
export async function findInFolder(dir: DirEntryHandle, wanted: SendPhoto[]) {
  const out = new Map<string, FoundOriginal>()
  if (!wanted.length) return out
  for (const [photoId, handle] of await findOriginals(dir, wanted)) out.set(photoId, { handle, size: (await handle.getFile()).size })
  return out
}

/** Uploads one original. False: a file guests couldn't open (RAW, TIFF, over 50 MB), so it isn't uploaded. */
async function uploadOne(base: string, photoId: string, handle: FileEntryHandle) {
  const file = await handle.getFile()
  const ext = originalExt(file.name)
  if (!ext || file.size > MAX_ORIGINAL_BYTES) return false
  const body = { photoId, ext, size: file.size, sha256: await hashFile(handle) }
  const signed = await api.post<FaceOriginalSignDto>(`${base}/originals/sign`, body)
  if (!signed.put) return true
  const { url, headers } = signed.put
  const res = await fetch(url.startsWith('http') ? url : fileUrl(url)!, { method: 'PUT', body: file, headers })
  if (!res.ok) throw new Error('The upload was refused')
  await api.post(`${base}/originals/done`, body)
  return true
}

const AT_ONCE = 2
const MAX_FAILS = 5

export async function uploadOriginals(projectId: string, list: { photoId: string; handle: FileEntryHandle }[], onProgress: (done: number) => void, stopped: () => boolean) {
  const base = peopleBase(projectId)
  let next = 0
  let done = 0
  let skipped = 0
  let failed = 0
  let inARow = 0
  let error: string | null = null
  const work = async () => {
    while (next < list.length && !error && !stopped()) {
      const item = list[next++]
      try {
        if (!(await uploadOne(base, item.photoId, item.handle))) skipped++
        inARow = 0
      } catch (e) {
        failed++
        // A full plan (or a signed-out session) stops everything: the rest would fail too.
        if (isApiError(e) && (e.code === 'PLAN_LIMIT' || e.status === 401)) error = e.message
        else if (++inARow >= MAX_FAILS) error = 'Uploading keeps failing. Check the internet and try again.'
      }
      onProgress(++done)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return { skipped, failed, error }
}
