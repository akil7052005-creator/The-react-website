import type { MediaItem } from '@weddyzone/shared'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'

// The customer's photo grid. It used to be CSS "columns", which spreads the tiles over the columns
// so they end level: every time a picture finished loading (its height changed) or the next page of
// photos arrived, the browser re-spread them and photos hopped to other columns. Here each photo is
// put in a column once, from its shape in the data, and stays there: loading pictures, adding the
// next page or tapping a heart never moves a photo to another column.

/** Columns for the screen width (the same breakpoints the grid always had): 4, 3 up to 1024 px, 2 up to 760 px, 1 up to 340 px. */
export function columnsFor(width: number) {
  return width <= 340 ? 1 : width <= 760 ? 2 : width <= 1024 ? 3 : 4
}

/** Shape guessed for a photo whose size is not known: the 3:4 portrait the tile reserves until the picture arrives. */
const UNKNOWN_RATIO = 4 / 3
/** Videos are shown 16:9. */
const VIDEO_RATIO = 9 / 16

/** Height of a tile for its width of 1. */
const ratioOf = (it: Pick<MediaItem, 'type' | 'width' | 'height'>) => (it.type === 'video' ? VIDEO_RATIO : it.width && it.height ? it.height / it.width : UNKNOWN_RATIO)

/**
 * Item numbers per column: each photo goes to the column that is shortest so far, counting the photos before it only.
 * So adding more photos at the end never changes where an earlier one sits.
 */
export function splitColumns(items: Pick<MediaItem, 'type' | 'width' | 'height'>[], count: number): number[][] {
  const columns: number[][] = Array.from({ length: Math.max(1, count) }, () => [])
  const heights = columns.map(() => 0)
  items.forEach((it, i) => {
    let shortest = 0
    for (let c = 1; c < columns.length; c++) if (heights[c] < heights[shortest]) shortest = c
    columns[shortest].push(i)
    heights[shortest] += ratioOf(it)
  })
  return columns
}

function useColumns() {
  const read = () => (typeof window === 'undefined' ? 4 : columnsFor(window.innerWidth))
  const [count, setCount] = useState(read)
  useEffect(() => {
    const update = () => setCount(read())
    window.addEventListener('resize', update)
    update()
    return () => window.removeEventListener('resize', update)
  }, [])
  return count
}

export function StableGrid<T extends Pick<MediaItem, 'id' | 'type' | 'width' | 'height'>>({ items, children }: { items: T[]; children: (item: T, index: number) => ReactNode }) {
  const count = useColumns()
  const columns = useMemo(() => splitColumns(items, count), [items, count])
  return (
    <div className="cp-grid">
      {columns.map((rows, c) => (
        <div className="cp-col" key={c}>
          {rows.map((i) => (
            <Fragment key={items[i].id}>{children(items[i], i)}</Fragment>
          ))}
        </div>
      ))}
    </div>
  )
}
