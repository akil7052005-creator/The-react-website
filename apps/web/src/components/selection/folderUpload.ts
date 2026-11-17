// Pure logic for "Upload Folder" (no React): which files count, reading a picked folder, and the
// checks that keep duplicate or empty folders out. Unit-tested.

import { cleanFolderName, videoFolderName } from '@weddyzone/shared'
import { isJunk } from '../photoUpload'
import { COPY_FOLDER_PREFIX } from './localCopy'

export type Media = 'image' | 'video'

const IMAGE_EXT = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'heic', 'heif']
/** Camera RAW files: their preview is made from the JPEG embedded in them. */
const RAW_EXT = ['cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', 'x3f', '3fr', 'iiq', 'erf', 'kdc', 'mrw']

const extOf = (name: string) => (name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '')

/**
 * Photos (JPG, PNG, WebP, HEIC, camera RAW); null for anything else. Only photos are uploaded
 * from a folder (as a preview + thumbnail); videos and other files are skipped.
 */
export function mediaOf(name: string): Media | null {
  if (isJunk(name)) return null
  const ext = extOf(name)
  return IMAGE_EXT.includes(ext) || RAW_EXT.includes(ext) ? 'image' : null
}

export const isHeic = (name: string) => ['heic', 'heif'].includes(extOf(name))
export const isRaw = (name: string) => RAW_EXT.includes(extOf(name))

export interface PickedFolder {
  name: string
  files: File[]
}

export interface FolderRow extends PickedFolder {
  key: string
  images: number
  videos: number
  /** "Photo", or "Video" when it holds only videos. */
  label: 'Photo' | 'Video'
  /**
   * The event already has a photo folder with this name (an earlier upload, maybe one that failed
   * part way): the photos go into it, and `uploaded` photos already in it were left out.
   */
  existing?: { id: string; uploaded: number }
}

/** Keeps only photos and labels the folder. */
export function toRow(folder: PickedFolder, key: string): FolderRow {
  const files = folder.files.filter((f) => mediaOf(f.name))
  return { key, name: folder.name, files, images: files.length, videos: 0, label: 'Photo' }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The event folders a picked folder becomes: a photo folder with its name for the photos, and a
 * video folder for the videos (named the same, or "<name> Videos" when it also has photos).
 */
export function targetsOf(row: Pick<FolderRow, 'name' | 'images' | 'videos'>): { name: string; type: 'photo' | 'video' }[] {
  const out: { name: string; type: 'photo' | 'video' }[] = []
  if (row.images) out.push({ name: row.name, type: 'photo' })
  if (row.videos) out.push({ name: row.images ? videoFolderName(row.name) : row.name, type: 'video' })
  return out
}

/**
 * Why a picked folder can't be added, or null when it can: a folder with its name is already in the
 * list, the event has a video folder with that name (photos can't go there), or it holds no photos.
 * A photo folder of the same name already in the event is fine: the photos are added to it.
 */
export function rejectReason(row: FolderRow, listed: string[], videoFolders: string[]): { message: string; name: string } | null {
  const names = [row.name, ...targetsOf(row).map((t) => t.name)]
  const inList = names.find((n) => listed.some((l) => same(l, n)))
  if (inList) return { message: 'This folder is already in the list', name: inList }
  const video = names.find((n) => videoFolders.some((v) => same(v, n)))
  if (video) return { message: 'A video folder with this name already exists', name: video }
  if (row.files.length === 0) return { message: 'This folder has no photos', name: row.name }
  return null
}

/** A photo already in an event folder, as the studio photo list describes it. */
export interface UploadedPhoto {
  originalName: string
  relativePath?: string | null
  originalSize?: number | null
}

const normPath = (p: string) => p.replace(/\\/g, '/').trim().toLowerCase()
/** "wedding/haldi/a.jpg" and "haldi/a.jpg" are the same file picked from a different level. */
const samePlace = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)

/**
 * A picked folder whose event folder already has photos (an earlier upload, maybe one that stopped
 * part way): the photos not uploaded yet, and how many already are. A file counts as uploaded when
 * a photo in the folder has its name, the same path (picked from this folder or one above it) and,
 * when known, the same size.
 */
export function splitUploaded(files: File[], uploaded: UploadedPhoto[]): { fresh: File[]; already: number } {
  const byName = new Map<string, UploadedPhoto[]>()
  for (const p of uploaded) {
    const n = p.originalName.trim().toLowerCase()
    byName.set(n, [...(byName.get(n) ?? []), p])
  }
  const fresh: File[] = []
  let already = 0
  for (const f of files) {
    const path = normPath(relativePathOf(f))
    const there = (byName.get(f.name.trim().toLowerCase()) ?? []).some(
      (p) => samePlace(path, normPath(p.relativePath || p.originalName)) && (!p.originalSize || p.originalSize === f.size),
    )
    if (there) already++
    else fresh.push(f)
  }
  return { fresh, already }
}

const relativePathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name
export { relativePathOf }

/**
 * The folder a file came from, as picked: "Wedding 2024/Haldi" for Wedding 2024/Haldi/IMG_1.jpg.
 * Saved with the photo, so the original can be found again on this computer (Download Selected).
 */
export function folderPathOf(f: File): string | null {
  const parts = relativePathOf(f).split('/')
  return parts.length > 1 ? parts.slice(0, -1).join('/') : null
}

/** A "Selected - …" folder that Download Selected made (our own output), at any depth of the path. */
const isOutputFolder = (dirs: string[]) => dirs.some((d) => d.trim().startsWith(COPY_FOLDER_PREFIX))
/** Hidden and system folders: .git, .thumbnails, __MACOSX, $RECYCLE.BIN, System Volume Information. */
const SYSTEM_DIRS = ['__macosx', '$recycle.bin', 'system volume information', '@eadir']
const isHiddenFolder = (dirs: string[]) => dirs.some((d) => d.startsWith('.') || SYSTEM_DIRS.includes(d.trim().toLowerCase()))

/** Files in a picked folder that aren't uploaded, with the reason (hidden/system files aren't listed). */
export interface SkippedFile {
  name: string
  reason: string
}

/**
 * Files from <input webkitdirectory>, one album per subfolder of the picked folder (anything deeper
 * goes into that subfolder's album). Files directly in the picked folder form an album named after it.
 * Album names are the folders' exact names (ends trimmed, at most FOLDER_NAME_MAX characters).
 * Only photos count: "Selected - …" folders, hidden and system files and folders, and folders
 * without photos are skipped.
 */
export function groupInputFiles(files: ArrayLike<File>): PickedFolder[] {
  return scanInputFiles(files).folders
}

/** groupInputFiles, plus the files left out because they aren't photos (videos, documents…). */
export function scanInputFiles(files: ArrayLike<File>): { folders: PickedFolder[]; skipped: SkippedFile[] } {
  const byAlbum = new Map<string, File[]>()
  const skipped: SkippedFile[] = []
  for (const f of Array.from(files)) {
    const parts = relativePathOf(f).split('/')
    const dirs = parts.slice(0, -1)
    if (isOutputFolder(dirs) || isHiddenFolder(dirs) || isJunk(f.name)) continue
    if (!mediaOf(f.name)) {
      skipped.push({ name: relativePathOf(f), reason: 'Not a photo' })
      continue
    }
    const folder = parts.length > 2 ? parts[1] : parts.length === 2 ? parts[0] : ''
    // Only loose files (not from a picked folder) have no folder name to use.
    const album = cleanFolderName(folder) || 'Photos'
    const list = byAlbum.get(album)
    if (list) list.push(f)
    else byAlbum.set(album, [f])
  }
  return { folders: [...byAlbum].map(([name, list]) => ({ name, files: list })), skipped }
}

/** `accept` for the "Upload Photos" file picker: the same photo types Upload Folder takes. */
export const PHOTO_ACCEPT = ['image/*', ...[...IMAGE_EXT, ...RAW_EXT].map((e) => `.${e}`)].join(',')

/**
 * Photos picked for an existing folder: the ones to upload, and what was left out. A photo whose
 * name is already in the folder (any case) is skipped, and so is a second one with the same name in
 * the same pick; files that aren't photos are ignored.
 */
export function newPhotosFor(files: ArrayLike<File>, existingNames: string[]): { fresh: File[]; duplicates: number; notPhotos: number } {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()))
  const fresh: File[] = []
  let duplicates = 0
  let notPhotos = 0
  for (const f of Array.from(files)) {
    if (isJunk(f.name)) continue
    if (!mediaOf(f.name)) {
      notPhotos++
      continue
    }
    const name = f.name.trim().toLowerCase()
    if (taken.has(name)) {
      duplicates++
      continue
    }
    taken.add(name)
    fresh.push(f)
  }
  return { fresh, duplicates, notPhotos }
}
