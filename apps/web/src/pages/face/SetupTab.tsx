import { FACE_MESSAGE_MAX, FACE_RETENTION_DAYS, FACE_THRESHOLD_MAX, FACE_THRESHOLD_MIN, FACE_WELCOME_MAX, todayIST, type FaceEventDto, type FaceSetup } from '@weddyzone/shared'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { faceKeys, useFaceActions, useFacePeople } from '../../components/face/faceApi'
import { fileSlug, qrDataUrl, saveFile, standeePdf, tableCardPdf, type CardContent } from '../../components/face/faceCard'
import { FieldShell } from '../../components/form/form'
import { useConfirm } from '../../components/Modal'
import { TimePicker12h } from '../../components/reminders/TimePicker12h'
import { Card, Skeleton, Toggle } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { copyText } from '../../lib/whatsapp'
import { useQueryClient } from '@tanstack/react-query'

type Form = Omit<FaceSetup, 'openFromDate' | 'openFromTime' | 'openTillDate' | 'openTillTime'> & { openFromDate: string; openFromTime: string; openTillDate: string; openTillTime: string }
const formOf = (s: FaceSetup): Form => ({ ...s, openFromDate: s.openFromDate ?? '', openFromTime: s.openFromTime ?? '', openTillDate: s.openTillDate ?? '', openTillTime: s.openTillTime ?? '' })

const WINDOW: Record<FaceEventDto['windowState'], [string, string]> = {
  open: ['Open: guests can register', 'open'],
  not_started: ['Not open yet', 'wait'],
  closed: ['Closed', 'off'],
  off: ['Off', 'off'],
}

/** The TV / LED screen at the venue: cover, couple, a big QR, three steps. No studio contact details. */
export function ShowOnScreen({ c, onClose }: { c: CardContent; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    void qrDataUrl(c.url, 1400).then(setQr)
    void ref.current?.requestFullscreen?.().catch(() => undefined)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const left = () => !document.fullscreenElement && onClose()
    window.addEventListener('keydown', key)
    document.addEventListener('fullscreenchange', left)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('fullscreenchange', left)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    }
  }, [c.url, onClose])
  return (
    <div ref={ref} className="fr-screen" role="dialog" aria-modal="true" aria-label="QR on screen">
      {c.coverUrl && <img className="fr-screen-cover" src={c.coverUrl} alt="" />}
      <h2>{c.coupleName}</h2>
      <p className="fr-screen-lead">Get your photos from {c.eventName}</p>
      {qr ? <img className="fr-screen-qr" src={qr} alt="QR code to register for your photos" /> : <Skeleton width="min(50vh, 70vw)" height="min(50vh, 70vw)" radius={16} />}
      <p className="fr-screen-steps">① Scan &nbsp; ② Fill the form &nbsp; ③ Get your photos on WhatsApp</p>
      <p className="fr-screen-studio">{c.studioName}</p>
      <button type="button" className="fr-screen-close" onClick={onClose} aria-label="Close full screen">
        <i className="bi bi-x-lg" aria-hidden="true" />
      </button>
    </div>
  )
}

export function SetupTab({ event }: { event: FaceEventDto }) {
  const { save, regenerate, remove } = useFaceActions(event.projectId)
  const people = useFacePeople()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState<Form>(() => formOf(event.setup))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [qr, setQr] = useState<string | null>(null)
  const [screen, setScreen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const coverInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    void qrDataUrl(event.url, 480).then((u) => alive && setQr(u))
    return () => {
      alive = false
    }
  }, [event.url])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors(({ [k]: _drop, ...rest }) => rest)
  }
  const card: CardContent = { url: event.url, coupleName: event.customerName, eventName: event.eventName, studioName: event.studioName, coverUrl: event.coverUrl ? fileUrl(event.coverUrl)! : null }
  const name = fileSlug('face-qr', event.eventName)

  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      await save.mutateAsync({ ...form, threshold: Number(form.threshold), retentionDays: Number(form.retentionDays) })
      setErrors({})
      toast.success('Saved')
    } catch (err) {
      if (isApiError(err) && err.fields) setErrors(err.fields)
      toast.error(isApiError(err) ? err.message : 'Could not save')
    }
  }
  async function run(what: string, fn: () => Promise<unknown>) {
    setBusy(what)
    try {
      await fn()
    } catch {
      toast.error('Something went wrong. Please try again.')
    } finally {
      setBusy(null)
    }
  }
  const pdf = (what: string, make: (c: CardContent) => Promise<Blob>, file: string) =>
    run(what, async () => {
      const href = URL.createObjectURL(await make(card))
      saveFile(href, file)
      setTimeout(() => URL.revokeObjectURL(href), 10_000)
    })
  const shareText = `Get your photos from ${event.eventName}! Scan or tap to register: ${event.url}`
  async function share() {
    try {
      if (navigator.share) {
        const files = qr ? [new File([await (await fetch(qr)).blob()], `${name}.png`, { type: 'image/png' })] : []
        const data: ShareData = { title: event.eventName, text: shareText, ...(files.length && navigator.canShare?.({ files }) ? { files } : {}) }
        await navigator.share(data)
        return
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, '_blank', 'noopener')
  }
  async function uploadCover(file: File | undefined) {
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    await run('cover', async () => {
      const d = await api.post<FaceEventDto>(`/face-recognition/${event.projectId}/cover`, fd)
      qc.setQueryData(faceKeys.event(event.projectId), d)
      toast.success('Cover photo saved')
    })
  }

  if (screen) return <ShowOnScreen c={card} onClose={() => setScreen(false)} />

  return (
    <div className="fr-setup">
      <form className="fr-setup-form" onSubmit={submit} noValidate aria-label="QR and setup">
        <Card title="Registration">
          <div className="stack-sm">
            <Toggle checked={form.enabled} onChange={() => set('enabled', !form.enabled)} label="Guests can register" />
            <fieldset className="fr-window">
              <legend>Open window (India time) · optional</legend>
              <div className="fr-when">
                <FieldShell label="Open from" htmlFor="fr-from-date" error={errors.openFromDate}>
                  <input id="fr-from-date" type="date" value={form.openFromDate} onChange={(e) => set('openFromDate', e.target.value)} />
                </FieldShell>
                <FieldShell label="at" htmlFor="fr-from-time" error={errors.openFromTime}>
                  <TimePicker12h id="fr-from-time" value={form.openFromTime} invalid={Boolean(errors.openFromTime)} onChange={(v) => set('openFromTime', v)} />
                </FieldShell>
              </div>
              <div className="fr-when">
                <FieldShell label="Open till" htmlFor="fr-till-date" error={errors.openTillDate}>
                  <input id="fr-till-date" type="date" min={form.openFromDate || todayIST()} value={form.openTillDate} onChange={(e) => set('openTillDate', e.target.value)} />
                </FieldShell>
                <FieldShell label="at" htmlFor="fr-till-time" error={errors.openTillTime}>
                  <TimePicker12h id="fr-till-time" value={form.openTillTime} invalid={Boolean(errors.openTillTime)} onChange={(v) => set('openTillTime', v)} />
                </FieldShell>
              </div>
            </fieldset>
            <FieldShell label="Welcome message" htmlFor="fr-welcome" error={errors.welcomeMessage} counter={{ value: form.welcomeMessage.length, max: FACE_WELCOME_MAX }}>
              <textarea id="fr-welcome" rows={2} maxLength={FACE_WELCOME_MAX} value={form.welcomeMessage} placeholder="Thank you for celebrating with us!" onChange={(e) => set('welcomeMessage', e.target.value)} />
            </FieldShell>
            <div className="fr-cover">
              {event.coverUrl ? <img src={fileUrl(event.coverUrl)} alt="Cover photo" /> : <span className="fr-cover-empty">No cover photo</span>}
              <button type="button" className="btn btn-ghost" disabled={busy === 'cover'} onClick={() => coverInput.current?.click()}>
                <i className="bi bi-image" aria-hidden="true" /> {event.coverUrl ? 'Change cover photo' : 'Add cover photo (couple)'}
              </button>
              <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void uploadCover(e.target.files?.[0])} />
            </div>
          </div>
        </Card>
        <Card title="Matching, privacy and message">
          <div className="stack-sm">
            <div className="fr-row">
              {!people && <FieldShell label="Match strictness" htmlFor="fr-threshold" error={errors.threshold} hint={`${FACE_THRESHOLD_MIN}–${FACE_THRESHOLD_MAX}. Higher = fewer wrong matches, may miss some.`}>
                <input id="fr-threshold" type="number" min={FACE_THRESHOLD_MIN} max={FACE_THRESHOLD_MAX} value={form.threshold} onChange={(e) => set('threshold', Number(e.target.value))} />
              </FieldShell>}
              <FieldShell label="Delete guest data after" htmlFor="fr-retention" error={errors.retentionDays} hint="Days after the event. Wedding photos are never deleted.">
                <select id="fr-retention" value={form.retentionDays} onChange={(e) => set('retentionDays', Number(e.target.value))}>
                  {FACE_RETENTION_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </select>
              </FieldShell>
            </div>
            <Toggle checked={form.watermark} onChange={() => set('watermark', !form.watermark)} label="Watermark guest photos (uses this event’s watermark)" />
            <FieldShell label="WhatsApp message" htmlFor="fr-message" required error={errors.messageTemplate} hint="{name} {event} {gallery_link} {studio}" counter={{ value: form.messageTemplate.length, max: FACE_MESSAGE_MAX }}>
              <textarea id="fr-message" rows={3} maxLength={FACE_MESSAGE_MAX} value={form.messageTemplate} onChange={(e) => set('messageTemplate', e.target.value)} />
            </FieldShell>
            <p className="muted fr-note">Guest data is deleted on {new Date(event.retentionEndsOn).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}.</p>
          </div>
        </Card>
        <div className="fr-actions-row">
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-ghost danger"
            onClick={async () => {
              const ok = await confirm({
                title: 'Delete Face Recognition for this event?',
                message: 'All guests, their selfies, face data and gallery links are deleted for good. The wedding photos stay.',
                confirmLabel: 'Delete setup',
                tone: 'danger',
                icon: 'trash',
                onConfirm: () => remove.mutateAsync(),
              })
              if (ok) navigate('/face-recognition')
            }}
          >
            <i className="bi bi-trash" aria-hidden="true" /> Delete setup
          </button>
        </div>
      </form>

      <section className="fr-qr-side" aria-label="QR code">
        <div className={`fr-window-state ${WINDOW[event.windowState][1]}`}>
          <i className="bi bi-circle-fill" aria-hidden="true" /> {WINDOW[event.windowState][0]}
        </div>
        <div className="fr-qr">{qr ? <img src={qr} width={240} height={240} alt="Registration QR code" /> : <Skeleton width={240} height={240} radius={12} />}</div>
        <p className="fr-url" title={event.url}>
          {event.url}
        </p>
        <div className="fr-qr-actions">
          <button type="button" className="btn btn-primary" onClick={() => setScreen(true)}>
            <i className="bi bi-display" aria-hidden="true" /> Show on screen
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy === 'png'} onClick={() => run('png', async () => saveFile(await qrDataUrl(event.url, 2000), `${name}.png`))}>
            <i className="bi bi-download" aria-hidden="true" /> QR (PNG)
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy === 'card'} onClick={() => void pdf('card', tableCardPdf, `${name}-table-card.pdf`)}>
            <i className="bi bi-file-earmark-pdf" aria-hidden="true" /> Table card
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy === 'standee'} onClick={() => void pdf('standee', standeePdf, `${name}-a4-standee.pdf`)}>
            <i className="bi bi-file-earmark-pdf" aria-hidden="true" /> A4 standee
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void share()}>
            <i className="bi bi-whatsapp" aria-hidden="true" /> Share on WhatsApp
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void copyText(event.url)}>
            <i className="bi bi-link-45deg" aria-hidden="true" /> Copy link
          </button>
          <button
            type="button"
            className="btn btn-ghost danger"
            disabled={regenerate.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: 'Make a new link?',
                message: 'The current QR code and link stop working at once. Print or share the new one. Guests already registered stay.',
                confirmLabel: 'Make new link',
                tone: 'danger',
                icon: 'arrow-repeat',
                onConfirm: () => regenerate.mutateAsync(),
              })
              if (ok) toast.success('New link ready. The old QR no longer works.')
            }}
          >
            <i className="bi bi-arrow-repeat" aria-hidden="true" /> Regenerate link
          </button>
        </div>
      </section>
    </div>
  )
}
