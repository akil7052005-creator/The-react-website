import * as Dialog from '@radix-ui/react-dialog'
import { useState, type RefObject } from 'react'
import { GUIDE_VIDEOS } from '../../lib/guideVideos'

// The "Watch demo" popup. One component, used by the home page's hero button (HeroSignup.tsx) and the studio
// dashboard's demo tile (pages/Dashboard.tsx), so both play the very same video.

/**
 * The demo on YouTube (privacy mode), in a dark popup, with the guide videos listed under it: one
 * click switches the player. The players are only added while the popup is open, so closing it
 * (✕, Esc or a click outside) stops the video; focus goes back to the button.
 */
export function DemoVideo({ open, onClose, id, returnFocus }: { open: boolean; onClose: () => void; id: string; returnFocus: RefObject<HTMLElement | null> }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="pub-video-overlay">
          <Dialog.Content
            className="pub-video"
            aria-describedby={undefined}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              returnFocus.current?.focus()
            }}
          >
            <Dialog.Title className="sr-only">Wedmanage demo</Dialog.Title>
            <Dialog.Close className="pub-video-x" aria-label="Close video">
              <i className="bi bi-x-lg" aria-hidden="true" />
            </Dialog.Close>
            <VideoPlayer id={id} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** The player and the list under it. It lives inside the popup, so it starts on the demo each time the popup opens. */
function VideoPlayer({ id }: { id: string }) {
  const [playing, setPlaying] = useState<string>('demo')
  const guide = GUIDE_VIDEOS.find((g) => g.key === playing)
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
  return (
    <>
      <div className="pub-video-frame">
        {guide ? (
          <video key={guide.key} src={guide.src} poster={guide.poster} controls autoPlay playsInline preload="metadata" aria-label={guide.label} />
        ) : (
          <iframe src={src} title="Wedmanage demo" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        )}
      </div>
      {GUIDE_VIDEOS.length > 0 && (
        <div className="pub-video-list" role="group" aria-label="More videos">
          <button type="button" className={`pub-video-pick${guide ? '' : ' on'}`} aria-pressed={!guide} onClick={() => setPlaying('demo')}>
            <span className="pub-video-n" aria-hidden="true">1</span>
            <span className="pub-video-t">
              <strong>Product demo</strong>
              <small>2 min · how it works</small>
            </span>
          </button>
          {GUIDE_VIDEOS.map((g, i) => (
            <button key={g.key} type="button" className={`pub-video-pick${guide?.key === g.key ? ' on' : ''}`} aria-pressed={guide?.key === g.key} onClick={() => setPlaying(g.key)}>
              <span className="pub-video-n" aria-hidden="true">{i + 2}</span>
              <span className="pub-video-t">
                <strong>{g.label}</strong>
                <small>{g.length} · {g.blurb}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
