import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('./engine', () => ({ loadFaceEngine: vi.fn(), readFaces: vi.fn(), readSelfie: vi.fn() }))

import { api } from '../../lib/api'
import { readFaces } from './engine'
import { createRun, createUploadReader, lookAgain, readPhoto } from './reading'

const post = vi.mocked(api.post)
const face = (name: string, low = false) => ({ box: [0.1, 0.1, 0.2, 0.3] as [number, number, number, number], size: 1, low, descriptor: name, look: undefined as string | undefined })
const result = (taken: number[], learned = 0, added = 0) => ({ ok: true, taken, learned, added })
const bodyOf = (call: number) => post.mock.calls[call][1] as { photoId: string; faces: { descriptor: string; low?: boolean }[] }

describe('reading photos, then looking again with what was learned', () => {
  beforeEach(() => {
    post.mockReset()
    vi.mocked(readFaces).mockReset()
  })

  const read = (faces: ReturnType<typeof face>[]) => vi.mocked(readFaces).mockResolvedValueOnce({ aspect: 1.5, faces })

  it('holds back the faces the server did not take, and counts what was learned', async () => {
    const run = createRun()
    read([face('a'), face('b', true), face('c')])
    post.mockResolvedValueOnce(result([1], 1, 1))
    await readPhoto('p1', 'photo-1', new Blob(['x']), run)
    expect(bodyOf(0).faces).toEqual([{ box: [0.1, 0.1, 0.2, 0.3], descriptor: 'a' }, { box: [0.1, 0.1, 0.2, 0.3], descriptor: 'b', low: true }, { box: [0.1, 0.1, 0.2, 0.3], descriptor: 'c' }])
    expect([...run.left.get('photo-1')!.faces.map((f) => f.descriptor)]).toEqual(['a', 'c'])
    expect(run).toMatchObject({ kept: 2, learned: 1, added: 1 })
  })

  it('sends the held faces once more when something was learned, and then lets them go', async () => {
    const run = createRun()
    read([face('a'), face('b')])
    post.mockResolvedValueOnce(result([], 0, 0))
    await readPhoto('p1', 'photo-A', new Blob(['x']), run)
    read([face('c')])
    post.mockResolvedValueOnce(result([0], 1, 1))
    await readPhoto('p1', 'photo-B', new Blob(['x']), run)
    expect(run.left.has('photo-B')).toBe(false)

    post.mockResolvedValueOnce(result([0], 0, 1))
    const shown: number[] = []
    await lookAgain('p1', run, (done) => shown.push(done))
    expect(post).toHaveBeenCalledTimes(3)
    expect(bodyOf(2).photoId).toBe('photo-A')
    expect(bodyOf(2).faces.map((f) => f.descriptor)).toEqual(['a', 'b'])
    expect(shown).toEqual([0])
    // Nothing new was learned by that look, so there is no third.
    expect(run.added).toBe(2)
    expect(run.left.size).toBe(0)
    expect(run.kept).toBe(0)
  })

  it('does not look again when nothing was learned', async () => {
    const run = createRun()
    read([face('a')])
    post.mockResolvedValueOnce(result([], 0, 0))
    await readPhoto('p1', 'photo-A', new Blob(['x']), run)
    await lookAgain('p1', run)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('keeps looking while it learns, but not more than three times', async () => {
    const run = createRun()
    read([face('a')])
    post.mockResolvedValueOnce(result([], 1, 0))
    await readPhoto('p1', 'photo-A', new Blob(['x']), run)
    post.mockResolvedValue(result([], 1, 0))
    await lookAgain('p1', run)
    expect(post).toHaveBeenCalledTimes(1 + 3)
  })

  it('sends what each person wears with their face; only Look again says so, and it keeps saying so when it re-sends', async () => {
    // Step 1 (Find guests): the look goes along, the Look-again flag does not.
    const one = createRun()
    vi.mocked(readFaces).mockResolvedValueOnce({ aspect: 1.5, faces: [{ ...face('a'), look: 'LOOK-A' }, face('b')] })
    post.mockResolvedValueOnce(result([], 0, 0))
    await readPhoto('p1', 'photo-1', new Blob(['x']), one)
    expect(bodyOf(0).faces.map((f) => (f as { look?: string }).look)).toEqual(['LOOK-A', undefined])
    expect(post.mock.calls[0][1]).not.toHaveProperty('again')

    // Step 2 (Look again): flagged, counts the photos found by clothes, and the second look is flagged too.
    const two = createRun(true)
    expect(two.again).toBe(true)
    vi.mocked(readFaces).mockResolvedValueOnce({ aspect: 1.5, faces: [{ ...face('c'), look: 'LOOK-C' }] })
    post.mockResolvedValueOnce({ ...result([], 1, 0), byLook: 2 })
    await readPhoto('p1', 'photo-2', new Blob(['x']), two)
    expect(post.mock.calls[1][1]).toMatchObject({ again: true })
    expect(two.byLook).toBe(2)
    post.mockResolvedValue({ ...result([], 0, 0), byLook: 1 })
    await lookAgain('p1', two)
    expect(post.mock.calls[2][1]).toMatchObject({ photoId: 'photo-2', again: true })
    expect((post.mock.calls[2][1] as { faces: { look?: string }[] }).faces[0].look).toBe('LOOK-C')
    expect(two.byLook).toBe(3)
  })

  it('skips a photo that fails the second time, and stops when asked', async () => {
    const run = createRun()
    for (const id of ['A', 'B', 'C']) {
      read([face(id)])
      post.mockResolvedValueOnce(result([], id === 'A' ? 1 : 0, 0))
      await readPhoto('p1', `photo-${id}`, new Blob(['x']), run)
    }
    post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result([0], 0, 1))
    let calls = 0
    await lookAgain('p1', run, undefined, () => ++calls > 2)
    // A failed (skipped), B was found, and it stopped before C.
    expect(post).toHaveBeenCalledTimes(3 + 2)
    expect(run.added).toBe(1)
  })

  it('"always" makes the first round even when this run learned nothing', async () => {
    const run = createRun()
    read([face('a')])
    post.mockResolvedValueOnce(result([], 0, 0))
    await readPhoto('p1', 'photo-A', new Blob(['x']), run)
    post.mockResolvedValueOnce(result([0], 0, 1))
    await lookAgain('p1', run, undefined, undefined, true)
    expect(post).toHaveBeenCalledTimes(2)
    expect(bodyOf(1).photoId).toBe('photo-A')
    expect(run.added).toBe(1)
  })

  describe('an upload: both steps are done within it', () => {
    const upload = async (steps: { faces: ReturnType<typeof face>[]; reply: ReturnType<typeof result> & { byLook?: number } }[]) => {
      vi.mocked(api.get).mockResolvedValue({ selfies: [] })
      const reader = createUploadReader('p1', () => undefined)
      for (const [i, step] of steps.entries()) {
        read(step.faces)
        post.mockResolvedValueOnce(step.reply)
        reader.push(new Blob(['x']), `photo-${i}`)
      }
      return reader
    }

    it('reads each original as it uploads (step 1), then looks again, the strong way, with the faces it kept (step 2)', async () => {
      const reader = await upload([{ faces: [{ ...face('a'), look: 'LOOK-A' }, face('b')], reply: result([1], 1, 1) }])
      post.mockResolvedValueOnce({ ...result([0], 0, 1), byLook: 1 })
      const out = await reader.done()
      expect(post).toHaveBeenCalledTimes(2)
      // Step 1: no Look-again flag. Step 2: flagged, only the face nobody took, with what that person wears.
      expect(post.mock.calls[0][1]).not.toHaveProperty('again')
      expect(post.mock.calls[1][1]).toMatchObject({ photoId: 'photo-0', again: true })
      expect((post.mock.calls[1][1] as { faces: { descriptor: string; look?: string }[] }).faces).toEqual([{ box: [0.1, 0.1, 0.2, 0.3], descriptor: 'a', look: 'LOOK-A' }])
      expect(out).toMatchObject({ queued: 1, read: 1, failed: 0, added: 2, byLook: 1 })
      // No photo was opened a second time.
      expect(vi.mocked(readFaces)).toHaveBeenCalledTimes(1)
    })

    it('makes the second look even when step 1 found no sure photo to learn from', async () => {
      const reader = await upload([{ faces: [face('a')], reply: result([], 0, 0) }])
      post.mockResolvedValueOnce(result([], 0, 0))
      await reader.done()
      expect(post).toHaveBeenCalledTimes(2)
      expect(post.mock.calls[1][1]).toMatchObject({ photoId: 'photo-0', again: true })
    })

    it('does nothing more when every face was taken in step 1, and not at all when it was stopped', async () => {
      const done = await upload([{ faces: [face('a')], reply: result([0], 1, 1) }])
      await done.done()
      expect(post).toHaveBeenCalledTimes(1)

      post.mockReset()
      const stopped = await upload([{ faces: [face('a')], reply: result([], 0, 0) }])
      stopped.stop()
      await stopped.done()
      expect(post).not.toHaveBeenCalled()
    })
  })
})
