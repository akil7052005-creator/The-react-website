import { useQuery } from '@tanstack/react-query'
import type { FaceGalleryDto } from '@weddyzone/shared'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { findRemembered, forgetGallery } from '../../components/face/guestMemory'
import { Spinner } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { galleryRefreshMs } from '../../components/face/galleryRefresh'
import { fileUrl } from '../../lib/env'
import NotFound from '../NotFound'

/**
 * A guest's private gallery (/p/<token>), the link every guest gets when they register: their reviewed photos, or, until the
 * studio has reviewed them, the ones that clearly show them so far (live gallery on, the default) or a "not ready yet" note
 * (live gallery off). It keeps asking by itself, so new photos appear while it is open (every 45 s until the studio has shared them,
 * then every 90 s so a photo the studio adds or takes off still shows), and again when the guest comes back to the tab. View, download one, download all.
 */
export default function FaceGallery() {
  const { token = '' } = useParams()
  const q = useQuery({
    queryKey: ['face-gallery', token],
    queryFn: () => api.get<FaceGalleryDto>(`/public/face-gallery/${encodeURIComponent(token)}`),
    retry: false,
    staleTime: 30_000,
    // The page looks for changes by itself (the photo links stay the same within the hour, so a quiet check loads no picture again).
    refetchInterval: (query) => galleryRefreshMs(query.state.data),
    refetchOnWindowFocus: true,
  })
  const [open, setOpen] = useState<number | null>(null)
  const [deleted, setDeleted] = useState(false)
  // The event link this phone registered this guest through, if it did: the way back to the form for someone else (or again).
  const [remembered] = useState(() => findRemembered(token))
  const gone = q.isError && isApiError(q.error) && q.error.status === 404
  const photos = q.data?.photos ?? []

  // This page no longer exists (expired or deleted): the phone stops sending the event link here, so it asks for details again.
  useEffect(() => {
    if (gone) forgetGallery(token)
  }, [gone, token])

  useEffect(() => {
    if (open === null) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null)
      if (e.key === 'ArrowRight') setOpen((i) => (i === null ? i : Math.min(photos.length - 1, i + 1)))
      if (e.key === 'ArrowLeft') setOpen((i) => (i === null ? i : Math.max(0, i - 1)))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, photos.length])

  async function deleteMine() {
    if (!window.confirm('Delete your selfie, phone number and this gallery now? This can’t be undone.')) return
    await api.post(`/public/face-gallery/${encodeURIComponent(token)}/delete`).catch(() => undefined)
    forgetGallery(token)
    setDeleted(true)
  }

  if (deleted) {
    return (
      <main className="fg-page">
        <div className="fg-card fg-msg">
          <i className="bi bi-trash" aria-hidden="true" />
          <h1>Your data was deleted</h1>
          <p>Your selfie, phone number and this gallery are gone.</p>
        </div>
      </main>
    )
  }
  if (q.isPending) {
    return (
      <main className="fg-page">
        <Spinner size={28} label="Loading your photos" />
      </main>
    )
  }
  // A failed refresh of a page already on screen leaves it as it is (a dropped connection at the venue is not an expired link).
  if (q.isError && !q.data) {
    if (isApiError(q.error) && q.error.status === 404) {
      return (
        <main className="fg-page">
          <div className="fg-card fg-msg">
            <i className="bi bi-hourglass-bottom" aria-hidden="true" />
            <h1>This link has expired</h1>
            <p>Please ask the photographer if you still need your photos.</p>
            {remembered && (
              <Link className="btn btn-primary fg-big" to={`/f/${remembered.code}?new=1`}>
                Register again
              </Link>
            )}
          </div>
        </main>
      )
    }
    return <NotFound />
  }
  const g = q.data!
  const expires = g.expiresOn ? new Date(g.expiresOn).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null

  return (
    <main className="fg-page fg-gallery-page">
      <header className="fg-gallery-head">
        <p>{g.studioName}</p>
        <h1>{g.eventName}</h1>
        {g.waiting ? (
          <p>Hi {g.guestName}, your photos are not ready yet. The photographer will share them here, so keep this link: this page updates by itself.</p>
        ) : g.live && photos.length === 0 ? (
          <p>Hi {g.guestName}, your photos will appear here as soon as the photographer adds them.</p>
        ) : (
          <p>
            Hi {g.guestName}, here {photos.length === 1 ? 'is your photo' : `are your ${photos.length} photos`}
            {g.live ? ' so far' : ''}.{expires ? ` Available until ${expires}.` : ''}
          </p>
        )}
        {g.live && (
          <p className="fg-live-note" role="status">
            <i className="bi bi-broadcast" aria-hidden="true" /> Live: more photos appear here as they are found. This page updates by itself.
          </p>
        )}
        {g.zipUrl && (
          <a className="btn btn-primary fg-big" href={fileUrl(g.zipUrl)} download>
            <i className="bi bi-download" aria-hidden="true" /> Download all
          </a>
        )}
      </header>
      <ul className="fg-gallery" aria-label="Your photos">
        {photos.map((p, i) => (
          <li key={p.id}>
            <button type="button" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1}`}>
              <img src={fileUrl(p.thumbUrl)} alt="" loading="lazy" />
            </button>
          </li>
        ))}
      </ul>
      {remembered && (
        <Link className="link fg-delete" to={`/f/${remembered.code}?new=1`}>
          Register someone else from this phone
        </Link>
      )}
      <button type="button" className="link fg-delete" onClick={() => void deleteMine()}>
        Delete my data
      </button>
      {open !== null && photos[open] && (
        <div className="fg-viewer" role="dialog" aria-modal="true" aria-label={`Photo ${open + 1} of ${photos.length}`}>
          <img src={fileUrl(photos[open].viewUrl)} alt={`Photo ${open + 1}`} />
          <div className="fg-viewer-bar">
            <button type="button" onClick={() => setOpen(Math.max(0, open - 1))} disabled={open === 0} aria-label="Previous photo">
              <i className="bi bi-chevron-left" aria-hidden="true" />
            </button>
            <a href={fileUrl(photos[open].downloadUrl)} download aria-label="Download this photo">
              <i className="bi bi-download" aria-hidden="true" />
            </a>
            <button type="button" onClick={() => setOpen(Math.min(photos.length - 1, open + 1))} disabled={open === photos.length - 1} aria-label="Next photo">
              <i className="bi bi-chevron-right" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close">
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </main>
  )
}
