import { useEffect, useRef } from 'react'
import type { BoothFilter } from './art'
import { drawFilter, loadPictures } from './draw'
import type { Face } from './place'

/** The face the drawings are made around (art.ts), so a filter can be shown on a little figure. */
const FIGURE: Face = { eyes: { x: 200, y: 236 }, angle: 0, eyeDistance: 74, size: 200, nose: { x: 200, y: 268 }, lip: { x: 200, y: 288 }, mouth: { x: 200, y: 320 }, chin: { x: 200, y: 360 } }
const SIZE = 144

export function FilterIcon({ filter }: { filter: BoothFilter }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    let shown = true
    const paint = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, SIZE, SIZE)
      ctx.scale(SIZE / 400, SIZE / 400)
      ctx.translate(0, -10)
      const oval = (x: number, y: number, rx: number, ry: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      oval(200, 500, 170, 130, '#6F6893')
      oval(200, 250, 100, 124, '#D7A889')
      oval(163, 236, 11, 8, '#2A1C16')
      oval(237, 236, 11, 8, '#2A1C16')
      oval(200, 318, 30, 9, '#8E4A45')
      drawFilter(ctx, filter, [FIGURE])
    }
    paint()
    // Pictures arrive after the first paint.
    void loadPictures([filter]).then((got) => shown && got.length && paint())
    return () => {
      shown = false
    }
  }, [filter])
  return <canvas ref={ref} width={SIZE} height={SIZE} aria-hidden="true" />
}
