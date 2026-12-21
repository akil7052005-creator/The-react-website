import { BOOTH_PHOTO_MAX_BYTES, type BoothPageDto, type BoothSavedDto } from '@weddyzone/shared'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import markUrl from '../../assets/brand/logo-mark.png'
import { FILTERS, GROUPS, filterById, type FilterGroup } from '../../components/booth/art'
import { drawCamera, drawFilter, FRAME_FONT, framed, loadPictures, MARK_FONT, trimLogo } from '../../components/booth/draw'
import { FilterIcon } from '../../components/booth/FilterIcon'
import { coverCrop, placeFace, type Size } from '../../components/booth/place'
import { loadTracker, type Tracker } from '../../components/booth/tracker'
import { qrDataUrl } from '../../components/face/faceCard'
import { Spinner } from '../../components/ui'
import { api, isApiError, request } from '../../lib/api'
import { appLinks } from '../../lib/env'
import '../../styles/booth.css'

// The selfie booth (/b/<code>), never signed in, on a tablet at the venue or on a guest's own phone.
// Start → camera with filters → countdown → keep or retake → then, on the tablet, a QR to the guest's phone;
// on the guest's own phone (/b/<code>?guest=1, the QR shown at the event), the photo itself to save.

type Step = 'start' | 'live' | 'preview' | 'done'
type Shot = { blob: Blob; url: string }

const COUNT_FROM = 3
/** Back to the start when nobody touches the booth (seconds). */
const IDLE: Record<Step, number> = { start: 0, live: 120, preview: 60, done: 45 }
/** The mark on every photo, for now Wedmanage's own. */
const MARK_NAME = 'Wedmanage'

/** The kept photo's frame says who and when: "Priya & Arjun · 12.02.2027". */
const captionOf = (p: BoothPageDto) => `${p.title} · ${new Date(p.eventDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }).replaceAll('/', '.')}`

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const image = new Image()
    image.onload = () => ok(image)
    image.onerror = () => no(new Error('image'))
    image.src = src
  })

const PHOTO_NAME = 'selfie-booth.jpg'
const photoFile = (blob: Blob) => new File([blob], PHOTO_NAME, { type: 'image/jpeg' })

const toJpeg = (c: HTMLCanvasElement, quality: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('jpeg'))), 'image/jpeg', quality))

/** The photo to keep: the frame, the names and the mark, small enough for the server. */
async function keep(picture: HTMLCanvasElement, caption: string): Promise<Blob> {
  // Without the fonts the photo would be written in whatever the device has.
  await Promise.all([document.fonts.load(FRAME_FONT), document.fonts.load(MARK_FONT)]).catch(() => undefined)
  const logo = await loadImage(markUrl).then(trimLogo, () => null)
  const photo = framed(picture, caption, { name: MARK_NAME, logo })
  let blob = await toJpeg(photo, 0.9)
  for (const quality of [0.8, 0.65]) if (blob.size > BOOTH_PHOTO_MAX_BYTES) blob = await toJpeg(photo, quality)
  return blob
}

/** The camera with the chosen filter on every face, painted into `canvas`. */
function LiveCamera({ filterId, canvas, onReady }: { filterId: string; canvas: RefObject<HTMLCanvasElement | null>; onReady: (ready: boolean) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const chosen = useRef(filterId)
  const [problem, setProblem] = useState<string | null>(null)
  const [filters, setFilters] = useState<'loading' | 'on' | 'off'>('loading')
  // Portrait on a tablet held upright, landscape otherwise; fixed while the camera is on.
  const [out] = useState<Size>(() => (window.innerHeight >= window.innerWidth ? { w: 900, h: 1200 } : { w: 1200, h: 900 }))

  useEffect(() => {
    chosen.current = filterId
  }, [filterId])

  useEffect(() => {
    let alive = true
    let frame = 0
    let stream: MediaStream | null = null
    let tracker: Tracker | null = null
    loadTracker().then(
      (t) => {
        tracker = t
        if (alive) setFilters('on')
      },
      () => alive && setFilters('off'),
    )
    const paint = () => {
      if (!alive) return
      frame = requestAnimationFrame(paint)
      const v = video.current
      const ctx = canvas.current?.getContext('2d')
      if (!v || !ctx || v.readyState < 2 || !v.videoWidth) return
      const size = { w: v.videoWidth, h: v.videoHeight }
      const crop = coverCrop(size, out)
      drawCamera(ctx, v, crop, out)
      const filter = filterById(chosen.current)
      if (!tracker || !filter.parts.length) return
      try {
        const faces = tracker.detectForVideo(v, performance.now()).faceLandmarks
        drawFilter(ctx, filter, faces.flatMap((points) => placeFace(points, size, crop, out) ?? []))
      } catch {
        /* a lost graphics context: the picture goes on without the filter */
      }
    }
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
        if (!alive) return stream.getTracks().forEach((t) => t.stop())
        const v = video.current!
        v.srcObject = stream
        await v.play()
        onReady(true)
        paint()
      } catch {
        if (alive) setProblem('The camera could not be opened. Allow the camera for this page, then close and start again. If this opened inside another app, open it in Chrome or Safari.')
      }
    })()
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach((t) => t.stop())
      onReady(false)
    }
  }, [canvas, onReady, out])

  return (
    <>
      <video ref={video} playsInline muted className="bo-video" />
      <canvas ref={canvas} width={out.w} height={out.h} className="bo-canvas" />
      {problem && <p className="bo-note">{problem}</p>}
      {!problem && filters === 'loading' && <p className="bo-note">Getting the filters ready…</p>}
      {!problem && filters === 'off' && <p className="bo-note">Filters don’t work on this device. Photos still do.</p>}
    </>
  )
}

export default function Booth() {
  const { code = '' } = useParams()
  const own = useSearchParams()[0].has('guest')
  // Only the tablet keeps asking: many guests on the venue's Wi-Fi share one request limit.
  const page = useQuery({ queryKey: ['booth', code], queryFn: () => api.get<BoothPageDto>(`/public/booth/${code}`), retry: 1, refetchInterval: own ? false : 60_000 })
  const [step, setStep] = useState<Step>('start')
  const [group, setGroup] = useState<FilterGroup>('heroes')
  const [filterId, setFilterId] = useState('none')
  const [count, setCount] = useState<number | null>(null)
  const [ready, setReady] = useState(false)
  const [shot, setShot] = useState<Shot | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)

  const toStart = useCallback(() => {
    setStep('start')
    setFilterId('none')
    setGroup('heroes')
    setCount(null)
    setShot(null)
    setQr(null)
    setSaving(false)
    setError(null)
  }, [])

  // The filters are about 18 MB the first time: fetched while the start screen is up.
  useEffect(() => {
    void loadTracker().catch(() => undefined)
    void loadPictures(FILTERS)
  }, [])

  // The tablet's screen stays on while the booth is open.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const hold = () => {
      if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then((l) => (lock = l), () => undefined)
    }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => {
      document.removeEventListener('visibilitychange', hold)
      void lock?.release().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    // A guest's own phone never goes back by itself: the photo would vanish before it was saved.
    if (own || !IDLE[step] || saving) return
    const timer = window.setTimeout(toStart, IDLE[step] * 1000)
    return () => window.clearTimeout(timer)
  }, [own, step, touched, saving, toStart])

  // The preview's and the picture's memory is given back when it goes.
  useEffect(
    () => () => {
      if (shot) URL.revokeObjectURL(shot.url)
    },
    [shot],
  )

  // Three, two, one, then the picture as it is on screen.
  useEffect(() => {
    if (count === null || !page.data) return
    const info = page.data
    const timer = window.setTimeout(async () => {
      if (count > 1) return setCount(count - 1)
      const live = canvas.current
      if (!live) return setCount(null)
      const picture = Object.assign(document.createElement('canvas'), { width: live.width, height: live.height })
      picture.getContext('2d')!.drawImage(live, 0, 0)
      try {
        const blob = await keep(picture, captionOf(info))
        setShot({ blob, url: URL.createObjectURL(blob) })
        setStep('preview')
      } catch {
        setError('The photo could not be made. Please try again.')
      }
      setCount(null)
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [count, page.data])

  async function save() {
    if (!shot) return
    setSaving(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('photo', shot.blob, PHOTO_NAME)
      const saved = await request<BoothSavedDto>('POST', `/public/booth/${code}/photos`, { body: form })
      if (!own) setQr(await qrDataUrl(`${appLinks.origin ?? window.location.origin}/bp/${saved.token}`, 600))
      setStep('done')
    } catch (e) {
      setError(isApiError(e) ? e.message : 'The photo could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  function share() {
    if (!shot) return
    void navigator.share({ files: [photoFile(shot.blob)] }).catch(() => undefined)
  }

  function start() {
    if (!own) void document.documentElement.requestFullscreen?.().catch(() => undefined)
    setError(null)
    setStep('live')
  }

  if (page.isPending)
    return (
      <div className="bo bo-centre">
        <Spinner size={40} />
      </div>
    )
  if (!page.data)
    return (
      <div className="bo bo-centre">
        <h1>Selfie booth</h1>
        <p>{isApiError(page.error) ? page.error.message : 'We could not reach the server. Check the internet and try again.'}</p>
        <button type="button" className="bo-main" onClick={() => void page.refetch()}>
          Try again
        </button>
      </div>
    )
  const info = page.data
  if (!info.open)
    return (
      <div className="bo bo-centre">
        <h1>{info.title}</h1>
        <p>The booth is closed right now. Please ask the photographer.</p>
      </div>
    )

  const name = filterById(filterId).name
  return (
    <div className="bo" onPointerDown={() => setTouched((n) => n + 1)}>
      {step === 'start' && (
        <div className="bo-centre">
          <p className="bo-eyebrow">Selfie booth</p>
          <h1 className="bo-title">{info.title}</h1>
          <p>{captionOf(info).split(' · ')[1]}</p>
          <div className="bo-samples">
            {['samurai', 'peacock', 'tiger', 'crown'].map((id) => (
              <FilterIcon key={id} filter={filterById(id)} />
            ))}
          </div>
          <button type="button" className="bo-main" onClick={start}>
            Tap to start
          </button>
          <p className="bo-small">Photos are saved for the couple and their photographer, {info.studioName}.</p>
        </div>
      )}

      {step === 'live' && (
        <>
          <div className="bo-stage">
            <LiveCamera filterId={filterId} canvas={canvas} onReady={setReady} />
            <button type="button" className="bo-close" onClick={toStart} aria-label="Close">
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
            {filterId !== 'none' && <span className="bo-name">{name}</span>}
            {count !== null && (
              <span className="bo-count" aria-live="assertive">
                {count}
              </span>
            )}
          </div>
          <div className="bo-bar">
            {error && <p className="bo-error">{error}</p>}
            <div className="bo-groups" role="tablist" aria-label="Filter kinds">
              {GROUPS.map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={group === id} className={group === id ? 'on' : ''} onClick={() => setGroup(id)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="bo-filters">
              {FILTERS.filter((f) => f.group === null || f.group === group).map((f) => (
                <button key={f.id} type="button" className={filterId === f.id ? 'on' : ''} aria-pressed={filterId === f.id} onClick={() => setFilterId(f.id)}>
                  <FilterIcon filter={f} />
                  <span>{f.name}</span>
                </button>
              ))}
            </div>
            <button type="button" className="bo-shutter" disabled={!ready || count !== null} onClick={() => (setError(null), setCount(COUNT_FROM))} aria-label="Take the photo" />
          </div>
        </>
      )}

      {step === 'preview' && shot && (
        <div className="bo-centre">
          <h2>Looking good!</h2>
          <img className="bo-photo" src={shot.url} alt="Your photo" />
          {error && <p className="bo-error">{error}</p>}
          <div className="bo-row">
            <button type="button" className="bo-second" disabled={saving} onClick={() => (setShot(null), setError(null), setStep('live'))}>
              Retake
            </button>
            <button type="button" className="bo-main" disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner size={22} label="Saving" /> : 'Keep it'}
            </button>
          </div>
        </div>
      )}

      {step === 'done' && own && shot && (
        <div className="bo-centre bo-own">
          <h2>Your photo is ready</h2>
          <img className="bo-photo" src={shot.url} alt="Your photo" />
          <a className="bo-main" href={shot.url} download={PHOTO_NAME}>
            <i className="bi bi-download" aria-hidden="true" /> Save to phone
          </a>
          <p className="bo-small">On an iPhone, press and hold the photo, then choose “Save to Photos”.</p>
          <div className="bo-row">
            {navigator.canShare?.({ files: [photoFile(shot.blob)] }) && (
              <button type="button" className="bo-second" onClick={share}>
                Share
              </button>
            )}
            <button type="button" className="bo-second" onClick={toStart}>
              Take another
            </button>
          </div>
        </div>
      )}

      {step === 'done' && !own && qr && (
        <div className="bo-centre">
          <h2>Scan to get your photo</h2>
          <p>Open your phone camera and point it here.</p>
          <img className="bo-qr" src={qr} alt="QR code of your photo’s download page" />
          <button type="button" className="bo-main" onClick={toStart}>
            Next guest
          </button>
        </div>
      )}
    </div>
  )
}
