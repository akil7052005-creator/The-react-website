// Face Recognition and the originals on the studio's computer (Chrome and Edge): find them in the folder
// the studio picks, to read faces from them or to copy each guest's photos into a folder of their own,
// ready to attach in WhatsApp as documents. Originals are only read, never moved, changed or uploaded.

import { faceGuestFolderName, type FaceGuestOriginalsDto, type FaceOriginalDto } from '@weddyzone/shared'
import { GUEST_FOLDER_PREFIX, hashFile, matchExact, scanFolder, wantedNames, type DirEntryHandle, type FileEntryHandle, type SelectedPhoto } from '../selection/localCopy'

const asSelected = (p: FaceOriginalDto): SelectedPhoto => ({ id: p.photoId, originalName: p.originalName ?? '', folder: p.folder, album: null, size: p.size, relativePath: p.relativePath, sha256: p.sha256 })

/** photo id → its original in the picked folder (those found). */
export async function findOriginals(root: DirEntryHandle, photos: FaceOriginalDto[]) {
  const wanted = photos.filter((p) => p.originalName).map(asSelected)
  const files = await scanFolder(root, undefined, wantedNames(wanted))
  const { matched } = await matchExact(wanted, files, (f) => hashFile(f.handle))
  return new Map<string, FileEntryHandle>(matched.map((m) => [m.photo.id, m.file.handle]))
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Event'
export const guestCopyFolder = (event: string) => `${GUEST_FOLDER_PREFIX}${safe(event)}`

/** "IMG_1.jpg", then "IMG_1 (2).jpg" for another file of the same name from a different folder. */
export function freeName(name: string, used: Set<string>) {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let out = name
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${stem} (${i})${ext}`
  used.add(out.toLowerCase())
  return out
}

/** Copies each guest's originals into "Guest photos - <event>/<number> - <name> - <phone>" in the picked folder. */
export async function copyGuestOriginals(root: DirEntryHandle, data: FaceGuestOriginalsDto, onProgress: (done: number, total: number) => void) {
  const unique = new Map(data.guests.flatMap((g) => g.photos.map((p) => [p.photoId, p] as const)))
  const found = await findOriginals(root, [...unique.values()])
  const total = data.guests.reduce((n, g) => n + g.photos.length, 0)
  const folder = guestCopyFolder(data.event)
  const target = await root.getDirectoryHandle(folder, { create: true })
  let done = 0
  let copied = 0
  const missing = new Set<string>()
  for (const g of data.guests) {
    const dir = await target.getDirectoryHandle(faceGuestFolderName(g), { create: true })
    const used = new Set<string>()
    for (const p of g.photos) {
      const handle = found.get(p.photoId)
      if (!handle) missing.add(p.originalName ?? p.photoId)
      else {
        try {
          const out = await dir.getFileHandle(freeName(handle.name, used), { create: true })
          const w = await out.createWritable()
          await w.write(await handle.getFile())
          await w.close()
          copied++
        } catch {
          missing.add(p.originalName ?? p.photoId)
        }
      }
      onProgress(++done, total)
    }
  }
  return { folder, copied, missing: [...missing] }
}
