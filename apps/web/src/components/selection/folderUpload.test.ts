import { describe, expect, it } from 'vitest'
import { folderPathOf, groupInputFiles, isRaw, mediaOf, newPhotosFor, PHOTO_ACCEPT, rejectReason, scanInputFiles, splitUploaded, targetsOf, toRow } from './folderUpload'

const file = (name: string, path?: string) => ({ name, size: 10, type: '', webkitRelativePath: path ?? '' }) as unknown as File

describe('mediaOf', () => {
  it('keeps photos (JPG, JPEG, PNG, WebP, HEIC), any case; videos are not uploaded from a folder', () => {
    expect(['a.jpg', 'b.JPEG', 'c.png', 'd.webp', 'e.HEIC', 'f.jfif'].map(mediaOf)).toEqual(['image', 'image', 'image', 'image', 'image', 'image'])
    expect(['clip.mp4', 'CLIP.MOV'].map(mediaOf)).toEqual([null, null])
  })
  it('takes camera RAW files as photos (uploaded as a compressed copy of their preview)', () => {
    expect(['IMG_1.CR2', 'a.nef', 'b.ARW', 'c.dng', 'd.cr3'].map(mediaOf)).toEqual(['image', 'image', 'image', 'image', 'image'])
    expect(['IMG_1.CR2', 'x.jpg'].map(isRaw)).toEqual([true, false])
  })
  it('ignores everything else', () => {
    for (const n of ['notes.txt', 'shot.xmp', 'Thumbs.db', '.DS_Store', 'desktop.ini', 'README']) expect(mediaOf(n)).toBeNull()
  })
})

describe('folder rows', () => {
  it('counts only photos', () => {
    const r = toRow({ name: 'Pictures', files: [file('a.jpg'), file('b.png'), file('x.txt'), file('c.mp4')] }, 'k')
    expect(r).toMatchObject({ name: 'Pictures', images: 2, videos: 0, label: 'Photo' })
    expect(r.files).toHaveLength(2)
  })

  it('blocks a folder already in the list (any case), one named like a video folder, and empty ones', () => {
    const r = toRow({ name: 'Pictures', files: [file('a.jpg')] }, 'k')
    expect(rejectReason(r, ['pictures'], [])).toEqual({ message: 'This folder is already in the list', name: 'Pictures' })
    expect(rejectReason(r, [], ['PICTURES'])).toEqual({ message: 'A video folder with this name already exists', name: 'Pictures' })
    expect(rejectReason(r, ['Haldi'], ['Wedding'])).toBeNull()
    expect(rejectReason(toRow({ name: 'Docs', files: [file('a.pdf')] }, 'k'), [], [])).toEqual({ message: 'This folder has no photos', name: 'Docs' })
  })
})

describe('splitUploaded: a folder already in the event gets only its missing photos', () => {
  const pic = (path: string, size = 10) => ({ ...file(path.split('/').pop()!, path), size }) as unknown as File
  const files = [pic('Haldi/IMG_1.jpg'), pic('Haldi/IMG_2.jpg'), pic('Haldi/Cam2/IMG_1.jpg'), pic('Haldi/IMG_3.jpg', 99)]

  it('nothing uploaded yet (an earlier upload that failed): every photo goes', () => {
    expect(splitUploaded(files, [])).toEqual({ fresh: files, already: 0 })
  })

  it('skips photos already there by path and size, any case; the rest go', () => {
    const r = splitUploaded(files, [
      { originalName: 'img_1.JPG', relativePath: 'haldi/IMG_1.jpg', originalSize: 10 },
      { originalName: 'IMG_3.jpg', relativePath: 'Haldi/IMG_3.jpg', originalSize: 50 }, // a different file with that name
    ])
    expect(r.already).toBe(1)
    expect(r.fresh.map((f) => (f as File & { webkitRelativePath: string }).webkitRelativePath)).toEqual(['Haldi/IMG_2.jpg', 'Haldi/Cam2/IMG_1.jpg', 'Haldi/IMG_3.jpg'])
  })

  it('the same folder picked from one level up (or down) still matches', () => {
    expect(splitUploaded([pic('Wedding/Haldi/IMG_2.jpg')], [{ originalName: 'IMG_2.jpg', relativePath: 'Haldi/IMG_2.jpg', originalSize: 10 }]).already).toBe(1)
    expect(splitUploaded([pic('Haldi/IMG_2.jpg')], [{ originalName: 'IMG_2.jpg', relativePath: 'Wedding/Haldi/IMG_2.jpg', originalSize: 10 }]).already).toBe(1)
  })

  it('photos added with Upload Photos (name only, no path) match by name and size', () => {
    expect(splitUploaded([pic('Haldi/IMG_2.jpg')], [{ originalName: 'IMG_2.jpg', relativePath: null, originalSize: 10 }]).already).toBe(1)
    expect(splitUploaded([pic('Haldi/IMG_2.jpg')], [{ originalName: 'IMG_2.jpg', relativePath: null, originalSize: 11 }]).already).toBe(0)
  })
})

describe('album names', () => {
  const exact = 'Haldi Ceremony – Bride Side (Cam 1) – 25 Nov 2026 Morning Session'

  it("uses the picked folder's exact name: spaces, dots, dashes, brackets and non-English letters kept", () => {
    const g = groupInputFiles([
      file('a.jpg', `${exact}/a.jpg`),
      file('b.jpg', `${exact}/  திருமணம் [Day 2] v1.0  /b.jpg`),
      file('c.jpg', `${exact}/Mehendi.Night - Side (B)/c.jpg`),
    ])
    expect(g.map((x) => x.name)).toEqual([exact, 'திருமணம் [Day 2] v1.0', 'Mehendi.Night - Side (B)'])
  })

  it('keeps the first 255 characters of a longer name, never "Photos" or "Pictures"', () => {
    const long = `${exact} `.repeat(6)
    const [g] = groupInputFiles([file('a.jpg', `${long}/a.jpg`)])
    expect(g.name).toBe(long.trim().slice(0, 255).trimEnd())
    expect(g.name.length).toBeLessThanOrEqual(255)
    expect(g.name.startsWith(exact)).toBe(true)
  })

  it('a photo + video folder makes "<name> Videos", still within 255 characters', () => {
    const name = 'x'.repeat(255)
    expect(targetsOf({ name, images: 1, videos: 1 })).toEqual([
      { name, type: 'photo' },
      { name: `${'x'.repeat(248)} Videos`, type: 'video' },
    ])
    expect(targetsOf({ name: exact, images: 1, videos: 1 })[1].name).toBe(`${exact} Videos`)
  })
})

describe('groupInputFiles', () => {
  it('makes one album per subfolder; deeper folders join their subfolder, loose files the picked folder', () => {
    const g = groupInputFiles([
      file('a.jpg', 'Wedding/a.jpg'),
      file('b.jpg', 'Wedding/Haldi/b.jpg'),
      file('c.jpg', 'Wedding/Haldi/Day 2/c.jpg'),
      file('d.jpg', 'Wedding/Reception/d.jpg'),
    ])
    expect(g.map((x) => [x.name, x.files.map((f) => f.name)])).toEqual([
      ['Wedding', ['a.jpg']],
      ['Haldi', ['b.jpg', 'c.jpg']],
      ['Reception', ['d.jpg']],
    ])
  })

  it('skips "Selected - …" output folders (at any depth) and folders without photos or videos', () => {
    const g = groupInputFiles([
      file('a.jpg', 'Wedding/Haldi/a.jpg'),
      file('b.jpg', 'Wedding/Selected - Priya - Wedding - 2026-10-04/b.jpg'),
      file('c.jpg', 'Wedding/Reception/Selected - Priya - Reception - 2026-10-05/c.jpg'),
      file('notes.txt', 'Wedding/Docs/notes.txt'),
      file('Thumbs.db', 'Wedding/Empty/Thumbs.db'),
    ])
    expect(g.map((x) => [x.name, x.files.map((f) => f.name)])).toEqual([['Haldi', ['a.jpg']]])
    expect(groupInputFiles([file('b.jpg', 'Selected - Priya - Wedding - 2026-10-04/Haldi/b.jpg')])).toEqual([])
  })

  it('skips hidden and system files and folders quietly, and lists files that are not photos', () => {
    const { folders, skipped } = scanInputFiles([
      file('a.jpg', 'Wedding/Haldi/a.jpg'),
      file('b.jpg', 'Wedding/.thumbnails/b.jpg'),
      file('c.jpg', 'Wedding/__MACOSX/Haldi/c.jpg'),
      file('d.jpg', 'Wedding/$RECYCLE.BIN/d.jpg'),
      file('.DS_Store', 'Wedding/Haldi/.DS_Store'),
      file('clip.mp4', 'Wedding/Haldi/clip.mp4'),
      file('notes.txt', 'Wedding/notes.txt'),
    ])
    expect(folders.map((x) => [x.name, x.files.map((f) => f.name)])).toEqual([['Haldi', ['a.jpg']]])
    expect(skipped).toEqual([
      { name: 'Wedding/Haldi/clip.mp4', reason: 'Not a photo' },
      { name: 'Wedding/notes.txt', reason: 'Not a photo' },
    ])
  })

  it('keeps the full folder path of each file', () => {
    expect(folderPathOf(file('c.jpg', 'Wedding/Haldi/Day 2/c.jpg'))).toBe('Wedding/Haldi/Day 2')
    expect(folderPathOf(file('a.jpg', 'Wedding/a.jpg'))).toBe('Wedding')
    expect(folderPathOf(file('loose.jpg'))).toBeNull()
  })
})

describe('Upload Photos into an existing folder', () => {
  it('skips photos whose name is already in the folder (any case) and repeats within the pick', () => {
    const r = newPhotosFor([file('a.jpg'), file('B.JPG'), file('c.png'), file('c.PNG')], ['A.jpg', 'x.jpg'])
    expect(r.fresh.map((f) => f.name)).toEqual(['B.JPG', 'c.png'])
    expect(r.duplicates).toBe(2)
    expect(r.notPhotos).toBe(0)
  })

  it('ignores files that are not photos, and junk files quietly', () => {
    const r = newPhotosFor([file('a.jpg'), file('clip.mp4'), file('notes.txt'), file('Thumbs.db')], [])
    expect(r.fresh.map((f) => f.name)).toEqual(['a.jpg'])
    expect(r).toMatchObject({ duplicates: 0, notPhotos: 2 })
  })

  it('the file picker accepts the same photo types as Upload Folder', () => {
    const accepted = PHOTO_ACCEPT.split(',')
    expect(accepted).toContain('image/*')
    for (const ext of ['.jpg', '.heic', '.cr2', '.dng']) expect(accepted).toContain(ext)
    expect(accepted.some((a) => a.startsWith('video'))).toBe(false)
  })
})
