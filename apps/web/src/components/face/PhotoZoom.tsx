import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { fileUrl } from '../../lib/env'

// A photo shown large, to look at closely. Zoom with the buttons, the mouse wheel, + and −, or a double
// click; drag a zoomed photo to move it; ← → for the other photos; Esc to close. Give it a `key` that
// changes with the photo so each one starts fitted to the screen.

export interface ZoomPhoto {
  /** The larger copy. */
  url: string
  /** Shown at once while the larger copy loads. */
  thumbUrl: string
}

const MIN = 1
const MAX = 6
const STEP = 1.5
const DOUBLE_CLICK = 2.5

export function PhotoZoom({ photos, index, label, onIndex, onClose }: { photos: ZoomPhoto[]; index: number; label: string; onIndex: (i: number) => void; onClose: () => void }) {
  const photo = photos[index]
  const [scale, setScale] = useState(MIN)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [loaded, setLoaded] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const closeButton = useRef<HTMLButtonElement>(null)

  /** Keeps the photo from being pulled off the screen. */
  const clamp = (x: number, y: number, s: number) => {
    const el = img.current
    const box = stage.current
    if (!el || !box) return { x, y }
    const mx = Math.max(0, (el.offsetWidth * s - box.clientWidth) / 2)
    const my = Math.max(0, (el.offsetHeight * s - box.clientHeight) / 2)
    return { x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) }
  }
  /** `at`: the point to keep still, from the middle of the screen (where the mouse is). */
  const zoomTo = (next: number, at = { x: 0, y: 0 }) => {
    const s = Math.min(MAX, Math.max(MIN, next))
    const k = s / scale
    setScale(s)
    setPos(s === MIN ? { x: 0, y: 0 } : clamp(at.x - (at.x - pos.x) * k, at.y - (at.y - pos.y) * k, s))
  }
  const fromMiddle = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) }
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      // Stay inside the viewer.
      const all = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
      if (!all.length) return
      const at = all.indexOf(document.activeElement as HTMLButtonElement)
      all[e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : at === all.length - 1 ? 0 : at + 1].focus()
    } else if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
    else if (e.key === 'ArrowRight' && index < photos.length - 1) onIndex(index + 1)
    else if (e.key === '+' || e.key === '=') zoomTo(scale * STEP)
    else if (e.key === '-') zoomTo(scale / STEP)
    else if (e.key === '0') zoomTo(MIN)
    else return
    e.preventDefault()
  }
  // The latest handler is always the one listening.
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // The page behind doesn't scroll, and focus goes back to where it was when this closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButton.current?.focus()
    return () => {
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])

  const onWheel = (e: WheelEvent) => zoomTo(scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2), fromMiddle(e))
  const onDown = (e: PointerEvent) => {
    // Not from the arrows: holding the pointer would swallow their click.
    if (scale <= MIN || (e.target as HTMLElement).closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
  }
  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (d) setPos(clamp(d.px + e.clientX - d.x, d.py + e.clientY - d.y, scale))
  }
  const onUp = () => {
    drag.current = null
  }

  return (
    <div ref={dialog} className="fr-zoom" role="dialog" aria-modal="true" aria-label={label}>
      <div className="fr-zoom-bar">
        <span className="fr-zoom-count">
          {index + 1} of {photos.length}
        </span>
        <div className="fr-zoom-tools">
          <button type="button" className="fr-zoom-btn" aria-label="Zoom out" disabled={scale <= MIN} onClick={() => zoomTo(scale / STEP)}>
            <i className="bi bi-zoom-out" aria-hidden="true" />
          </button>
          <span className="fr-zoom-level" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <button type="button" className="fr-zoom-btn" aria-label="Zoom in" disabled={scale >= MAX} onClick={() => zoomTo(scale * STEP)}>
            <i className="bi bi-zoom-in" aria-hidden="true" />
          </button>
          <button type="button" className="fr-zoom-btn text" aria-label="Fit to screen" disabled={scale === MIN} onClick={() => zoomTo(MIN)}>
            Fit
          </button>
          <button ref={closeButton} type="button" className="fr-zoom-btn" aria-label="Close" onClick={onClose}>
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={stage}
        className={`fr-zoom-stage${scale > MIN ? ' zoomed' : ''}`}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        // On the whole stage, not the picture: while a zoomed photo is dragged the stage holds the pointer.
        onDoubleClick={(e) => (scale > MIN ? zoomTo(MIN) : zoomTo(DOUBLE_CLICK, fromMiddle(e)))}
      >
        {index > 0 && (
          <button type="button" className="fr-zoom-nav prev" aria-label="Previous photo" onClick={() => onIndex(index - 1)} onDoubleClick={(e) => e.stopPropagation()}>
            <i className="bi bi-chevron-left" aria-hidden="true" />
          </button>
        )}
        {!loaded && <img className="fr-zoom-img" src={fileUrl(photo.thumbUrl)} alt="" aria-hidden="true" draggable={false} />}
        <img
          ref={img}
          className="fr-zoom-img"
          src={fileUrl(photo.url)}
          alt=""
          draggable={false}
          style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`, opacity: loaded ? 1 : 0 }}
          onLoad={() => setLoaded(true)}
        />
        {index < photos.length - 1 && (
          <button type="button" className="fr-zoom-nav next" aria-label="Next photo" onClick={() => onIndex(index + 1)} onDoubleClick={(e) => e.stopPropagation()}>
            <i className="bi bi-chevron-right" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}
