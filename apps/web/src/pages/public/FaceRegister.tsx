import { cleanFaceName, FACE_NAME_MAX, FACE_SIDE_LABELS, FACE_SIDES, faceRegisterSchema, faceRetentionIsNever, sameFaceName, type FacePageDto, type FaceRegisterResultDto } from '@weddyzone/shared'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { loadFaceFinder, warmUpFaceFinder } from '../../components/face/engine'
import FaceGuide from '../../components/face/FaceGuide'
import { ownWhatsappLink } from '../../components/face/guestWhatsapp'
import { cropToFace, prepareSelfie, SelfieError } from '../../components/face/selfie'
import { checkFrame, checkPhoto, type PhotoProblem, type Placing } from '../../components/face/selfieCheck'
import { Spinner } from '../../components/ui'
import { api, isApiError, request } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import NotFound from '../NotFound'

// Face Recognition: the page a wedding guest opens by scanning the QR (/f/<code>). No app, no login.
// Welcome → details → selfie → register → done. The selfie is prepared on the phone (selfie.ts) and
// checked again on the server.

type Step = 'welcome' | 'details' | 'selfie' | 'register' | 'done'
type Shot = { blob: Blob; url: string }

/** What was wrong, said first, so the next try is different from the last. */
const PROBLEM_TEXT: Record<PhotoProblem, string> = {
  no_face: 'We couldn’t see your face clearly.',
  two_faces: 'Someone else is in the photo. Take it with only your face.',
  far: 'Your face is too small. Hold the phone closer.',
  turned: 'Look straight at the camera.',
  dark: 'It’s too dark. Face a window or a light.',
  blurry: 'The photo is blurry. Wipe the camera and hold still.',
}
/** After this many refusals the guest may send the photo as it is: nobody is left unable to register. */
const REFUSALS_BEFORE_ANYWAY = 2

type Note = { problem: PhotoProblem; second: boolean; anyway?: () => Promise<Blob> }

/** Shown when a photo isn't clear enough; closing it goes back to taking the photo. */
function RetakeNote({ note, onClose, onAnyway }: { note: Note; onClose: () => void; onAnyway?: () => void }) {
  return (
    <div className="fg-note-back">
      <div className="fg-note" role="alertdialog" aria-modal="true" aria-labelledby="fg-note-title">
        <button type="button" className="fg-note-x" onClick={onClose} aria-label="Close" autoFocus>
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>
        <h2 id="fg-note-title">Your photo isn’t clear. Please try again.</h2>
        <FaceGuide placing={{ level: 'wrong', say: PROBLEM_TEXT[note.problem] }} />
        <ul>
          <li>Face the camera in good light</li>
          <li>Remove glasses, mask or cap</li>
          <li>Only your face in the photo</li>
          <li>Hold the phone steady</li>
        </ul>
        {note.second && <p>You can also continue with your first photo.</p>}
        {onAnyway && (
          <button type="button" className="btn btn-ghost fg-big" onClick={onAnyway}>
            Use this photo anyway
          </button>
        )}
      </div>
    </div>
  )
}
const CLOSED: Record<Exclude<FacePageDto['state'], 'open'>, [string, string, string]> = {
  not_started: ['hourglass-split', 'Registration hasn’t opened yet', 'Please come back when the event begins.'],
  closed: ['heart', 'Registration has closed', 'Thank you for being part of the day!'],
  off: ['pause-circle', 'Registration is closed', 'Please ask the photographer.'],
  inactive: ['info-circle', 'Registration isn’t available', 'Please ask the photographer.'],
}

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* private mode */
    }
  },
  del(k: string) {
    try {
      localStorage.removeItem(k)
    } catch {
      /* private mode */
    }
  },
}

/**
 * Who was registered from this phone, each with their "Delete my data" token (older phones kept the token alone) and, when
 * the studio's live gallery is on, the path of their private photo page (`gallery`).
 */
type Mine = { name: string; phone: string; token: string; gallery?: string }

/** The page's address without the site in front of it, so it opens on whatever address this page was opened from. */
const pathOf = (url: string | undefined) => {
  if (!url) return undefined
  try {
    return new URL(url, window.location.origin).pathname
  } catch {
    return undefined
  }
}
function readMine(key: string): Mine[] {
  const raw = store.get(key)
  if (!raw) return []
  try {
    const list: unknown = JSON.parse(raw)
    if (Array.isArray(list)) return list as Mine[]
  } catch {
    /* a token on its own */
  }
  return [{ name: '', phone: '', token: raw }]
}
const lastTen = (phone: string) => phone.replace(/\D/g, '').slice(-10)

function deviceId() {
  const have = store.get('wm-face-device')
  if (have && /^[A-Za-z0-9-]{16,64}$/.test(have)) return have
  const id = crypto.randomUUID()
  store.set('wm-face-device', id)
  return id
}

/** The front camera in the page. Calls onUnavailable when there is no camera or no permission. */
function FrontCamera({ guide, onShot, onClose, onUnavailable }: { guide: boolean; onShot: (b: Blob) => void; onClose: () => void; onUnavailable: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const [placing, setPlacing] = useState<Placing | null>(null)
  // One picture of the camera at a time. A phone that can't run the check gets no face; the shutter still works.
  useEffect(() => {
    if (!guide || !ready) return
    let alive = true
    let timer = 0
    const look = () => {
      if (!video.current) return
      checkFrame(video.current).then(
        (p) => {
          if (!alive) return
          setPlacing(p)
          timer = window.setTimeout(look, 300)
        },
        () => alive && setPlacing(null),
      )
    }
    look()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [guide, ready])
  useEffect(() => {
    let stream: MediaStream | null = null
    let alive = true
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop())
        stream = s
        if (video.current) {
          video.current.srcObject = s
          void video.current.play().then(() => setReady(true))
        }
      })
      .catch(() => alive && onUnavailable())
    return () => {
      alive = false
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onUnavailable])
  const shoot = () => {
    const v = video.current
    if (!v?.videoWidth) return
    const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight })
    c.getContext('2d')?.drawImage(v, 0, 0)
    c.toBlob((b) => b && onShot(b), 'image/jpeg', 0.92)
  }
  return (
    <div className="fg-camera" role="dialog" aria-modal="true" aria-label="Selfie camera">
      <video ref={video} playsInline muted />
      <div className="fg-oval" aria-hidden="true" />
      {placing && <FaceGuide placing={placing} />}
      {!ready && (
        <div className="fg-camera-wait">
          <Spinner size={28} label="Starting the camera" />
        </div>
      )}
      <div className="fg-camera-bar">
        <button type="button" className="fg-cam-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="fg-shutter" onClick={shoot} disabled={!ready} aria-label="Take selfie" />
        <span />
      </div>
    </div>
  )
}

export default function FaceRegister() {
  const { code = '' } = useParams()
  const [page, setPage] = useState<FacePageDto | null>(null)
  const [missing, setMissing] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [step, setStep] = useState<Step>('welcome')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [side, setSide] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [selfie, setSelfie] = useState<Shot | null>(null)
  // The People page: when the first photo is usable but not good enough, one more is asked for.
  const [needSecond, setNeedSecond] = useState(false)
  const [second, setSecond] = useState<Shot | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  /** How the face was placed on the photo shown (or on the one just refused, when none is shown). */
  const [result, setResult] = useState<Placing | null>(null)
  const refusals = useRef(0)
  const [selfieError, setSelfieError] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [camera, setCamera] = useState(false)
  const [cameraBlocked, setCameraBlocked] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState(false)
  const pickRef = useRef<HTMLInputElement>(null)
  const captureRef = useRef<HTMLInputElement>(null)
  const tokenKey = `wm-face-del-${code}`
  const [mine, setMine] = useState(() => readMine(tokenKey))
  const keep = (list: Mine[]) => {
    setMine(list)
    if (list.length) store.set(tokenKey, JSON.stringify(list))
    else store.del(tokenKey)
  }

  const load = useCallback(
    () =>
      api.get<FacePageDto>(`/public/face/${encodeURIComponent(code)}`).then(
        (p) => {
          setPage(p)
          setLoadError(false)
        },
        (e: unknown) => (isApiError(e) && e.status === 404 ? setMissing(true) : setLoadError(true)),
      ),
    [code],
  )
  useEffect(() => {
    void load()
  }, [load])
  useEffect(
    () => () => {
      if (selfie) URL.revokeObjectURL(selfie.url)
    },
    [selfie],
  )
  useEffect(
    () => () => {
      if (second) URL.revokeObjectURL(second.url)
    },
    [second],
  )
  const photoCheck = page?.photoCheck === true
  // Fetch the checker while the guest types, so the photo is checked quickly.
  useEffect(() => {
    if (photoCheck && step === 'details') void loadFaceFinder().catch(() => undefined)
  }, [photoCheck, step])
  // Its first run holds a phone busy for seconds, during which nothing typed or tapped is answered. So it happens a moment
  // after the selfie screen is showing, where nobody is typing: never on the details step (a pause in typing is no sign that
  // the guest is done: a phone froze for ten seconds in the middle of a name), and never as part of tapping Next, which
  // must change the screen at once.
  useEffect(() => {
    if (!photoCheck || step !== 'selfie') return
    const timer = window.setTimeout(() => void warmUpFaceFinder(), 800)
    return () => window.clearTimeout(timer)
  }, [photoCheck, step])
  /** Both photos still wanted are there. */
  const photosReady = Boolean(selfie) && (!needSecond || Boolean(second))
  /** The next photo taken is the second one. */
  const takingSecond = photoCheck && Boolean(selfie) && needSecond && !second
  const startAgain = () => {
    setSelfie(null)
    setSecond(null)
    setNeedSecond(false)
    setSelfieError(null)
    setResult(null)
  }

  const onCameraUnavailable = useCallback(() => {
    setCamera(false)
    setCameraBlocked(true)
    setSelfieError('The camera couldn’t open here. Tap “Take a selfie” again to use your phone’s camera, or choose a photo.')
  }, [])

  const shot = (blob: Blob): Shot => ({ blob, url: URL.createObjectURL(blob) })

  function refused(problem: PhotoProblem, anyway?: () => Promise<Blob>, nothingShown = !selfie) {
    refusals.current += 1
    if (nothingShown) setResult({ level: 'wrong', say: PROBLEM_TEXT[problem] })
    // The second photo only helps: if it won't pass, the first is enough.
    if (takingSecond) setNeedSecond(false)
    setNote({ problem, second: takingSecond, anyway: takingSecond || problem === 'two_faces' || refusals.current < REFUSALS_BEFORE_ANYWAY ? undefined : anyway })
  }

  async function takeFile(file: Blob | undefined) {
    if (!file) return
    setCamera(false)
    setSelfieError(null)
    setPreparing(true)
    try {
      let blob = await prepareSelfie(file)
      if (!photoCheck) return setSelfie(shot(blob))
      let check = await checkPhoto(blob)
      if (check?.crop) {
        blob = await cropToFace(blob, check.crop)
        check = await checkPhoto(blob)
        if (check?.crowded) return refused('two_faces')
      }
      if (check?.verdict === 'refuse') return refused(check.problem ?? 'no_face', () => Promise.resolve(blob))
      refusals.current = 0
      setResult(check && (check.verdict === 'good' ? { level: 'perfect', say: 'Perfect! Your face is clear.' } : { level: 'ok', say: 'Good. Your face is placed correctly.' }))
      if (takingSecond) return setSecond(shot(blob))
      setSelfie(shot(blob))
      setSecond(null)
      // A phone that couldn't run the check keeps one photo; the studio sees it either way.
      setNeedSecond(check?.verdict === 'second')
    } catch (e) {
      if (!takingSecond) {
        setSelfie(null)
        setResult(null)
      }
      if (photoCheck && e instanceof SelfieError && e.problem) refused(e.problem, () => prepareSelfie(file, { anyway: true }), !takingSecond)
      else setSelfieError(e instanceof SelfieError ? e.message : 'This photo can’t be read. Please take a new selfie.')
    } finally {
      setPreparing(false)
    }
  }

  async function sendAnyway(make: () => Promise<Blob>) {
    setNote(null)
    setPreparing(true)
    try {
      const blob = await make()
      refusals.current = 0
      setSelfie(shot(blob))
      setSecond(null)
      setNeedSecond(false)
      setResult(null)
    } catch (e) {
      setSelfieError(e instanceof SelfieError ? e.message : 'This photo can’t be read. Please take a new selfie.')
    } finally {
      setPreparing(false)
    }
  }

  function details(e: FormEvent) {
    e.preventDefault()
    const r = faceRegisterSchema.safeParse({ name, phone, side, consent: true, deviceId: 'x'.repeat(16) })
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
      return
    }
    setErrors({})
    setStep('selfie')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!selfie || !photosReady) return
    setSending(true)
    setSubmitError(null)
    const fd = new FormData()
    fd.append('name', name)
    fd.append('phone', phone)
    if (side) fd.append('side', side)
    // The registration form still carries the flag the server asks for; there is no tick box any more.
    fd.append('consent', 'true')
    fd.append('deviceId', deviceId())
    fd.append('selfie', selfie.blob, 'selfie.jpg')
    if (second) fd.append('selfie2', second.blob, 'selfie2.jpg')
    try {
      const r = await request<FaceRegisterResultDto>('POST', `/public/face/${encodeURIComponent(code)}/register`, { body: fd })
      const who = cleanFaceName(name)
      keep([...mine.filter((m) => !(sameFaceName(m.name, who) && lastTen(m.phone) === lastTen(phone))), { name: who, phone, token: r.deleteToken, gallery: pathOf(r.galleryUrl) }])
      setStep('done')
    } catch (err) {
      if (isApiError(err) && err.fields?.selfie) {
        startAgain()
        // The server only refuses what isn't a picture or is too large: its own words say which.
        setSelfieError(err.fields.selfie)
        setStep('selfie')
      } else setSubmitError(isApiError(err) ? err.message : 'Couldn’t register. Check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  /** The next person on the same number: their own name and selfie. */
  function addAnother() {
    setName('')
    setSubmitError(null)
    setDeleted(false)
    refusals.current = 0
    startAgain()
    setStep('details')
  }

  async function deleteMine(m: Mine) {
    const ask = mine.length > 1 ? `Delete ${m.name || 'the earlier person'}’s selfie and phone number now? Their photos won’t be sent.` : 'Delete your selfie and phone number now? You won’t receive your photos.'
    if (!window.confirm(ask)) return
    setSubmitError(null)
    try {
      await api.post(`/public/face/${encodeURIComponent(code)}/delete`, { deleteToken: m.token })
    } catch (e) {
      // Not found: already deleted, so it only leaves the list.
      if (!(isApiError(e) && e.status === 404)) return setSubmitError('Couldn’t delete. Please try again.')
    }
    keep(mine.filter((x) => x.token !== m.token))
    setDeleted(true)
  }

  if (missing) return <NotFound />
  if (!page) {
    return (
      <main className="fg-page">
        {loadError ? (
          <div className="fg-card fg-msg">
            <i className="bi bi-wifi-off" aria-hidden="true" />
            <h1>We couldn’t load this page</h1>
            <button type="button" className="btn btn-primary fg-big" onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : (
          <Spinner size={28} label="Loading" />
        )}
      </main>
    )
  }

  const head = (
    <header className="fg-head">
      {page.coverUrl && <img className="fg-cover" src={fileUrl(page.coverUrl)} alt="" />}
      <h1>{page.coupleName}</h1>
      <p>Get your photos from {page.eventName}</p>
    </header>
  )

  if (page.state !== 'open' && step !== 'done') {
    const [icon, title, text] = CLOSED[page.state]
    return (
      <main className="fg-page">
        <div className="fg-card fg-msg">
          {head}
          <i className={`bi bi-${icon}`} aria-hidden="true" />
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
      </main>
    )
  }

  return (
    <main className="fg-page">
      <div className="fg-card">
        {head}
        {step !== 'welcome' && step !== 'done' && (
          <ol className="fg-steps" aria-label="Steps">
            {(['details', 'selfie', 'register'] as const).map((s, i) => (
              <li key={s} className={step === s ? 'on' : ''} aria-current={step === s ? 'step' : undefined}>
                {i + 1}
              </li>
            ))}
          </ol>
        )}

        {step === 'welcome' && (
          <div className="fg-welcome">
            {page.welcomeMessage && <p className="fg-welcome-text">{page.welcomeMessage}</p>}
            <p>Share your name, WhatsApp number and a selfie. We’ll send you only the photos you’re in.</p>
            <button type="button" className="btn btn-primary fg-big" onClick={() => setStep('details')}>
              Get started
            </button>
          </div>
        )}

        {step === 'details' && (
          <form className="fg-form" onSubmit={details} noValidate>
            <div className={`field${errors.name ? ' has-error' : ''}`}>
              <label htmlFor="fg-name">Your name</label>
              <input id="fg-name" value={name} maxLength={FACE_NAME_MAX} autoComplete="name" onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name) || undefined} aria-describedby={errors.name ? 'fg-name-e' : undefined} />
              {errors.name && (
                <span id="fg-name-e" className="field-error">
                  {errors.name}
                </span>
              )}
            </div>
            <div className={`field${errors.phone ? ' has-error' : ''}`}>
              <label htmlFor="fg-phone">WhatsApp number</label>
              <div className="fg-phone">
                <span aria-hidden="true">+91</span>
                <input id="fg-phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={Boolean(errors.phone) || undefined} aria-describedby={errors.phone ? 'fg-phone-e' : undefined} />
              </div>
              {errors.phone && (
                <span id="fg-phone-e" className="field-error">
                  {errors.phone}
                </span>
              )}
            </div>
            <fieldset className="fg-side">
              <legend>You are from (optional)</legend>
              <div>
                {FACE_SIDES.map((s) => (
                  <label key={s} className={side === s ? 'on' : ''}>
                    <input type="radio" name="fg-side" value={s} checked={side === s} onChange={() => setSide(s)} />
                    {FACE_SIDE_LABELS[s]}
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="submit" className="btn btn-primary fg-big">
              Next
            </button>
          </form>
        )}

        {step === 'selfie' && (
          <div className="fg-selfie">
            {result && !preparing && <FaceGuide placing={result} />}
            <p>Take a clear selfie: just you, facing the camera, in good light.{photoCheck ? ' Remove glasses, mask or cap.' : ''}</p>
            {takingSecond && (
              <p className="fg-more" role="status">
                Almost there. Please add <strong>one more photo</strong>, looking straight at the camera.
              </p>
            )}
            {selfie ? (
              <div className="fg-shots">
                <img className="fg-selfie-preview" src={selfie.url} alt="Your selfie" />
                {second && <img className="fg-selfie-preview" src={second.url} alt="Your second photo" />}
              </div>
            ) : (
              <div className="fg-selfie-empty" aria-hidden="true">
                <i className="bi bi-person-bounding-box" />
              </div>
            )}
            {preparing && <Spinner label="Checking your selfie" />}
            {selfieError && (
              <p className="fg-error" role="alert">
                {selfieError}
              </p>
            )}
            <button type="button" className="btn btn-primary fg-big" disabled={preparing} onClick={() => (typeof navigator.mediaDevices?.getUserMedia === 'function' && !cameraBlocked ? setCamera(true) : captureRef.current?.click())}>
              <i className="bi bi-camera" aria-hidden="true" /> {takingSecond ? 'Take the second photo' : selfie ? 'Retake selfie' : 'Take a selfie'}
            </button>
            <button type="button" className="btn btn-ghost fg-big" disabled={preparing} onClick={() => pickRef.current?.click()}>
              <i className="bi bi-images" aria-hidden="true" /> Choose from gallery
            </button>
            <input ref={captureRef} type="file" accept="image/*" capture="user" hidden onChange={(e) => (void takeFile(e.target.files?.[0]), (e.target.value = ''))} />
            <input ref={pickRef} type="file" accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif" hidden onChange={(e) => (void takeFile(e.target.files?.[0]), (e.target.value = ''))} />
            {photosReady && (
              <button type="button" className="btn btn-primary fg-big" onClick={() => setStep('register')}>
                {second ? 'Use these photos' : 'Use this selfie'}
              </button>
            )}
            {selfie && needSecond && (
              <button type="button" className="link fg-back" onClick={startAgain}>
                Start again with a new photo
              </button>
            )}
            <button type="button" className="link fg-back" onClick={() => setStep('details')}>
              Back
            </button>
          </div>
        )}

        {step === 'register' && (
          <form className="fg-form" onSubmit={submit} noValidate>
            <details className="fg-privacy">
              <summary>Privacy note</summary>
              <p>
                Your selfie is used only to find you in this event’s photos, and your number only to send them to you. Nothing is shared with anyone else or used for any other event. Your selfie, phone number and face data are{' '}
                {faceRetentionIsNever(page.retentionDays) ? 'kept until the studio deletes them' : `deleted ${page.retentionDays} days after your photos are sent to you`}, or at once if you tap “Delete my data”.
                {page.live ? ' Photos that clearly show you can appear on your own private page as soon as they are found, which only you can open.' : ' Your photos appear on your own private page once the studio has shared them, which only you can open.'}
              </p>
            </details>
            {submitError && (
              <p className="fg-error" role="alert">
                {submitError}
              </p>
            )}
            <button type="submit" className="btn btn-primary fg-big" disabled={sending}>
              {sending ? 'Registering…' : 'Register'}
            </button>
            <button type="button" className="link fg-back" onClick={() => setStep('selfie')}>
              Back
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="fg-done" role="status">
            {deleted && !mine.length ? (
              <>
                <i className="bi bi-trash" aria-hidden="true" />
                <h2>Your data was deleted</h2>
                <p>Your selfie and phone number are gone.</p>
              </>
            ) : (
              <>
                <i className="bi bi-check-circle-fill" aria-hidden="true" />
                <h2>You’re registered!</h2>
                <p>{page.live ? 'Your photos will appear on your private page as soon as they are found. Send the link to your WhatsApp so you can open it any time.' : 'Your photos will appear on your private page once the photographer has shared them. Send the link to your WhatsApp so you can open it any time.'}</p>
                {mine.map((m) => {
                  if (!m.gallery) return null
                  const who = mine.length > 1 ? `${m.name || 'the earlier person'}’s` : 'my'
                  // The guest's own copy of the link, in their own WhatsApp (they tap Send there).
                  const own = ownWhatsappLink(m.phone, page.eventName, m.gallery, window.location.origin)
                  return (
                    <div key={`open-${m.token}`} className="fg-open">
                      {own && (
                        <a className="btn btn-primary fg-big" href={own} target="_blank" rel="noopener noreferrer">
                          <i className="bi bi-whatsapp" aria-hidden="true" /> Send {who} photos link to WhatsApp
                        </a>
                      )}
                      <a className={`btn ${own ? 'btn-ghost' : 'btn-primary'} fg-big`} href={m.gallery}>
                        <i className="bi bi-images" aria-hidden="true" /> {mine.length > 1 ? `Open ${m.name || 'the earlier person'}’s photos` : 'Open my photos'}
                      </a>
                    </div>
                  )
                })}
                {page.state === 'open' && (
                  <button type="button" className="btn btn-ghost fg-big" onClick={addAnother}>
                    <i className="bi bi-person-plus" aria-hidden="true" /> Add another person (same number)
                  </button>
                )}
                {submitError && (
                  <p className="fg-error" role="alert">
                    {submitError}
                  </p>
                )}
                {mine.map((m) => (
                  <button key={m.token} type="button" className="link fg-delete" onClick={() => void deleteMine(m)}>
                    {mine.length > 1 ? `Delete ${m.name || 'the earlier person'}’s data` : 'Delete my data'}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>
      {camera && <FrontCamera guide={photoCheck} onShot={(b) => void takeFile(b)} onClose={() => setCamera(false)} onUnavailable={onCameraUnavailable} />}
      {note && <RetakeNote note={note} onClose={() => setNote(null)} onAnyway={note.anyway && (() => void sendAnyway(note.anyway!))} />}
    </main>
  )
}
