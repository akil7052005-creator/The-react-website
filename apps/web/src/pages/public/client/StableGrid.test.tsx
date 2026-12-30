import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { columnsFor, splitColumns, StableGrid } from './StableGrid'

const photo = (width: number | null, height: number | null) => ({ type: 'photo' as const, width, height })
const shapes = [photo(240, 320), photo(320, 240), photo(280, 280), photo(200, 360), photo(360, 200), photo(null, null), photo(300, 400)]

describe('columnsFor', () => {
  it('keeps the breakpoints the grid always had', () => {
    expect([1366, 1024, 1023, 761, 760, 341, 340, 320].map(columnsFor)).toEqual([4, 3, 3, 3, 2, 2, 1, 1])
  })
})

describe('splitColumns', () => {
  it('puts every photo in one column, the shortest so far, in order', () => {
    const cols = splitColumns(shapes, 3)
    expect(cols.flat().sort((a, b) => a - b)).toEqual(shapes.map((_, i) => i))
    for (const c of cols) expect([...c].sort((a, b) => a - b)).toEqual(c)
  })

  it('never moves a photo when more photos are added after it (the next page, a late load)', () => {
    const more = [...shapes, ...shapes, ...shapes]
    for (const count of [1, 2, 3, 4]) {
      const before = splitColumns(shapes, count)
      const after = splitColumns(more, count)
      before.forEach((col, c) => expect(after[c].slice(0, col.length)).toEqual(col))
    }
  })

  it('does not depend on anything but the photos shapes, so a picture arriving changes nothing', () => {
    expect(splitColumns(shapes, 4)).toEqual(splitColumns(shapes.map((s) => ({ ...s })), 4))
  })

  it('treats a photo of unknown shape as a 3:4 portrait and a video as 16:9', () => {
    expect(splitColumns([photo(null, null), { type: 'video', width: null, height: null }, photo(null, null)], 2)).toEqual([[0], [1, 2]])
  })
})

describe('StableGrid', () => {
  const original = window.innerWidth
  afterEach(() => {
    window.innerWidth = original
  })
  const items = shapes.map((s, i) => ({ ...s, id: `p${i}` }))

  it('draws one column per screen size and keeps each photo with its own number', () => {
    window.innerWidth = 1366
    const { container } = render(<StableGrid items={items}>{(it, i) => <div data-testid="t">{`${it.id}:${i}`}</div>}</StableGrid>)
    expect(container.querySelectorAll('.cp-col')).toHaveLength(4)
    expect(screen.getAllByTestId('t').map((e) => e.textContent).sort()).toEqual(items.map((it, i) => `${it.id}:${i}`).sort())
  })

  it('changes the number of columns when the screen is turned, and only then', () => {
    window.innerWidth = 1366
    const { container } = render(<StableGrid items={items}>{(it) => <div data-testid="t">{it.id}</div>}</StableGrid>)
    expect(container.querySelectorAll('.cp-col')).toHaveLength(4)
    act(() => {
      window.innerWidth = 390
      window.dispatchEvent(new Event('resize'))
    })
    expect(container.querySelectorAll('.cp-col')).toHaveLength(2)
  })
})
