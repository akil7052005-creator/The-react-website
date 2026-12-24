import { describe, expect, it } from 'vitest'
import { faceSimilarity } from './faceAccurate'
import { allocateGroups, FACE_AURA_GROUP, groupFaces } from './faceGroups'

/** A unit-length vector pointing `degrees` away from the first axis: two are alike by the cosine of the angle between. */
const turn = (degrees: number) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
const flat = (degrees: number[]) => Float32Array.from(degrees.flatMap(turn))
/** The alike pairs [i, j, likeness, ...], as the engine works them out. */
const pairsOf = (degrees: number[]) =>
  degrees.flatMap((a, i) => degrees.slice(i + 1).flatMap((b, k) => (faceSimilarity(turn(a), turn(b)) >= FACE_AURA_GROUP ? [i, i + 1 + k, faceSimilarity(turn(a), turn(b))] : [])))
const group = (degrees: number[], photo = degrees.map((_, i) => i)) => {
  const all = flat(degrees)
  return groupFaces(all, 2, photo, pairsOf(degrees)).map((g) => [...g].sort((a, b) => a - b))
}

describe('grouping the faces that are one person', () => {
  it('groups the alike ones and leaves the rest', () => {
    expect(group([0, 20, 40, 180])).toEqual([[0, 1, 2]])
  })

  it('does not let a chain of near neighbours join faces that are unlike on average', () => {
    // Each face is near the next, but the ends are far apart.
    const groups = group([0, 55, 110, 165])
    expect(groups.every((g) => !(g.includes(0) && g.includes(3)))).toBe(true)
    expect(groups.every((g) => g.length === 2)).toBe(true)
  })

  it('never puts two faces of one photo in a group: they are two people', () => {
    expect(group([0, 5], [7, 7])).toEqual([])
    // The third face joins the one it is nearest to, and the group does not then take the other face of that photo.
    expect(group([0, 8, 2], [1, 1, 2])).toEqual([[0, 2]])
  })
})

describe('naming a group, when the studio has said "Not this person"', () => {
  const faces = (degrees: number[]) => degrees.map((d) => ({ numbers: turn(d) }))
  const priya = { id: 'priya', selfies: [turn(0)] }

  it('does not give a guest the group of the person the studio rejected for them, but still gives their own', () => {
    const relatives = faces([48, 50, 52])
    expect(allocateGroups(relatives, [[0, 1, 2]], [priya]).map((a) => a.guest)).toEqual(['priya', 'priya', 'priya'])
    expect(allocateGroups(relatives, [[0, 1, 2]], [{ ...priya, not: [turn(50)] }])).toEqual([])
    const hers = faces([0, 10, 20])
    expect(allocateGroups(hers, [[0, 1, 2]], [{ ...priya, not: [turn(50)] }]).map((a) => a.guest)).toEqual(['priya', 'priya', 'priya'])
  })

  it('leaves out only the one face ruled out when the rest of the group is the guest', () => {
    // Three faces of Priya and one that looks like the rejected relative.
    const mixed = faces([0, 8, 16, 52])
    const out = allocateGroups(mixed, [[0, 1, 2, 3]], [{ ...priya, not: [turn(50)] }])
    expect(out.map((a) => a.face).sort()).toEqual([0, 1, 2])
  })
})

describe('naming a group', () => {
  const priya = { id: 'priya', selfies: [turn(0)] }
  const faces = (degrees: number[]) => degrees.map((d) => ({ numbers: turn(d) }))

  it('gives the whole group to the guest its best faces are like, with what they are called', () => {
    // The three best average 0.485: sure, and so is the turned face that goes with them.
    const out = allocateGroups(faces([60.5, 61, 61.5, 100]), [[0, 1, 2, 3]], [priya])
    expect(out.map((a) => [a.face, a.guest, a.doubtful])).toEqual([[0, 'priya', false], [1, 'priya', false], [2, 'priya', false], [3, 'priya', false]])
    // The likeness sent is at least what "sure" needs: the server judges by it.
    expect(out[3].sim).toBeGreaterThanOrEqual(0.5)
    expect(out[3].own).toBeCloseTo(Math.cos((100 * Math.PI) / 180), 5)
  })

  it('is "please check" for a group that only nearly looks like the guest, and nothing below that', () => {
    expect(allocateGroups(faces([63, 63, 63]), [[0, 1, 2]], [priya]).map((a) => a.doubtful)).toEqual([true, true, true])
    expect(allocateGroups(faces([70, 70]), [[0, 1]], [priya])).toEqual([])
  })

  it('judges a large group by a tenth of it, so a lookalike in hundreds of photos is not swept in by a few faces', () => {
    // 3 faces like her (0.47) among many that are not (0.09): enough in a group of 30, not in a group of 40.
    const of = (count: number) => faces(Array.from({ length: count }, (_, i) => (i < 3 ? 62 : 85)))
    const members = (count: number) => [Array.from({ length: count }, (_, i) => i)]
    expect(allocateGroups(of(30), members(30), [priya])).toHaveLength(30)
    expect(allocateGroups(of(40), members(40), [priya])).toEqual([])
  })

  it('leaves a group two guests are nearly as alike to', () => {
    expect(allocateGroups(faces([15, 15]), [[0, 1]], [priya, { id: 'twin', selfies: [turn(30)] }])).toEqual([])
  })

  it('never calls a tiny face sure, and does not name a group by small faces', () => {
    const [a, b] = allocateGroups([{ numbers: turn(10) }, { numbers: turn(20), low: true, small: true }], [[0, 1]], [priya])
    expect([a.doubtful, b.doubtful]).toEqual([false, true])
    expect(allocateGroups([{ numbers: turn(10), small: true }, { numbers: turn(80) }], [[0, 1]], [priya])).toEqual([])
  })
})
