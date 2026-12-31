import {
  CQ_COLOUR_THEMES,
  CQ_DEFAULT_FORMAT,
  CQ_FORMAT_NAME_MAX,
  CQ_FORMATS_MAX,
  CQ_HIDEABLE_LABELS,
  CQ_LABEL_DEFAULTS,
  CQ_LABEL_KEYS,
  CQ_LABEL_MAX,
  CQ_LABEL_NAMES,
  CQ_SECTION_LABELS,
  cqContrast,
  cqTint,
  quoteHtml,
  QUOTE_WIDTH,
  type CqColourKey,
  type CqDefaultsDto,
  type CqFormatConfig,
  type CqFormatDto,
  type CqHideable,
  type CqLabelKey,
  type CqRenderData,
  type CqSectionId,
} from '@weddyzone/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { Modal, useConfirm } from '../Modal'
import { Spinner } from '../ui'
import { cqSampleData } from './cqSample'
import { renderQuoteJpeg } from './renderQuote'
import { CQ_LIMIT_MESSAGE, useCqDefaults, useCqFormats, useRefreshCq } from './cqApi'

// Quotations → Customize format: the studio makes its own quotation templates (colours, the order of the parts, what
// shows, and every heading) and sees them change live. A template is picked per quotation in the quotation form.

interface Draft {
  name: string
  config: CqFormatConfig
  isDefault: boolean
}
const HEX = /^#[0-9a-fA-F]{6}$/
const CLASSIC = 'classic'
const NEW = 'new'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Open the window on a new template (copied from the template with this id, or from Classic). */
export interface StartNew {
  fromId?: string
}

const COLOURS: { key: CqColourKey; label: string; hint: string }[] = [
  { key: 'brand', label: 'Main colour', hint: 'Table heading, Total box and the contact footer' },
  { key: 'accent', label: 'Accent colour', hint: 'Icons, ticks and the soft tints' },
  { key: 'background', label: 'Page background', hint: 'Behind everything' },
  { key: 'text', label: 'Text colour', hint: 'Names and descriptions' },
  { key: 'muted', label: 'Soft text colour', hint: 'Small headings and notes' },
]

/** A colour box: the picker, and the code typed or pasted (kept as typed until it is a full #RRGGBB). Empty = automatic. */
function ColourRow({ label, hint, value, auto, onChange, disabled }: { label: string; hint: string; value: string | undefined; auto: string; onChange: (v: string | undefined) => void; disabled: boolean }) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <div className="cqd-colour">
      <div className="cqd-colour-text">
        <strong>{label}</strong>
        <small>{hint}</small>
      </div>
      <div className="cq-colour">
        <input
          type="color"
          aria-label={`${label}: pick`}
          value={value ?? auto}
          disabled={disabled}
          onChange={(e) => {
            setTyped(null)
            onChange(e.target.value.toUpperCase())
          }}
        />
        <input
          aria-label={`${label}: code`}
          maxLength={7}
          disabled={disabled}
          placeholder={auto.toUpperCase()}
          value={typed ?? value ?? ''}
          onChange={(e) => {
            const t = e.target.value.trim()
            if (t === '') {
              setTyped(null)
              onChange(undefined)
            } else if (HEX.test(t)) {
              setTyped(null)
              onChange(t.toUpperCase())
            } else setTyped(t)
          }}
          onBlur={() => setTyped(null)}
        />
        {value && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => (setTyped(null), onChange(undefined))} aria-label={`${label}: back to automatic`}>
            Auto
          </button>
        )}
      </div>
    </div>
  )
}

/** The page drawn small, exactly as the image will be laid out (the fonts may differ a little from the final image). */
function Preview({ data }: { data: CqRenderData }) {
  const html = useMemo(() => quoteHtml(data, ''), [data])
  const wrap = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [scale, setScale] = useState(0.45)
  const [height, setHeight] = useState(1500)
  useEffect(() => {
    const el = wrap.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const fit = () => setScale(Math.min(1, Math.max(0.2, el.clientWidth / QUOTE_WIDTH)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={wrap} className="cqd-preview" data-testid="cqd-preview">
      <div style={{ height: height * scale }}>
        <iframe
          ref={frame}
          title="Quotation preview"
          sandbox="allow-same-origin"
          srcDoc={html}
          onLoad={() => setHeight(frame.current?.contentDocument?.documentElement.scrollHeight || 1500)}
          style={{ width: QUOTE_WIDTH, height, border: 0, transform: `scale(${scale})`, transformOrigin: 'top left', pointerEvents: 'none' }}
        />
      </div>
    </div>
  )
}

/** A free name for a new template: "Template 2", "Template 3", … */
const nextName = (formats: CqFormatDto[]) => {
  let n = formats.length + 1
  while (formats.some((f) => f.name.toLowerCase() === `template ${n}`)) n++
  return `Template ${n}`
}

function Designer({ formats, defaults, onClose, startNew, onSaved }: { formats: CqFormatDto[]; defaults: CqDefaultsDto | undefined; onClose: () => void; startNew?: StartNew; onSaved?: (f: CqFormatDto) => void }) {
  const refresh = useRefreshCq()
  const confirm = useConfirm()
  // Opened to add a template (from the quotation form): start on a new one, a copy of the one the form had (or Classic).
  const adding = startNew && formats.length < CQ_FORMATS_MAX ? { name: nextName(formats), config: formats.find((f) => f.id === startNew.fromId)?.config ?? CQ_DEFAULT_FORMAT, isDefault: false } : null
  const start = adding ? undefined : (formats.find((f) => f.isDefault) ?? formats[0])
  const [selected, setSelected] = useState<string>(start?.id ?? NEW)
  const [draft, setDraft] = useState<Draft>(() => adding ?? (start ? { name: start.name, config: start.config, isDefault: start.isDefault } : { name: 'My template', config: CQ_DEFAULT_FORMAT, isDefault: false }))
  /** What a not-yet-saved template started as, so an untouched one is not "unsaved work". */
  const [fresh, setFresh] = useState<Draft | null>(() => adding ?? (start ? null : { name: 'My template', config: CQ_DEFAULT_FORMAT, isDefault: false }))
  const [two, setTwo] = useState(false)
  const [busy, setBusy] = useState<'save' | 'delete' | 'image' | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => () => void (image && URL.revokeObjectURL(image)), [image])

  const saved = formats.find((f) => f.id === selected)
  const isClassic = selected === CLASSIC
  const base = selected === NEW ? fresh : saved
  const dirty = base ? draft.name !== base.name || !same(draft.config, base.config) || draft.isDefault !== base.isDefault : false
  // A new template can always be saved as it is (a copy); a saved one only after a change.
  const canSave = selected === NEW || dirty
  const cfg = draft.config
  const edit = (fn: (c: CqFormatConfig) => CqFormatConfig) => setDraft((d) => ({ ...d, config: fn(d.config) }))

  const data = useMemo(() => cqSampleData(defaults, cfg, two), [defaults, cfg, two])

  const discard = () => confirm({ title: 'Leave without saving?', message: 'Your changes to this template are not saved.', confirmLabel: 'Leave', tone: 'danger', icon: 'exclamation-triangle' })

  const choose = async (id: string) => {
    if (id === selected) return
    if (dirty && !(await discard())) return
    setSelected(id)
    setNameError(null)
    const f = formats.find((x) => x.id === id)
    setDraft(f ? { name: f.name, config: f.config, isDefault: f.isDefault } : { name: 'Classic', config: CQ_DEFAULT_FORMAT, isDefault: false })
  }

  const full = formats.length >= CQ_FORMATS_MAX
  const newTemplate = async () => {
    if (full) return toast.error(CQ_LIMIT_MESSAGE)
    if (dirty && !(await discard())) return
    // A copy of what is on screen, with a free name.
    setSelected(NEW)
    setNameError(null)
    const copy = { name: nextName(formats), config: draft.config, isDefault: false }
    setFresh(copy)
    setDraft(copy)
  }

  /** A name no other template has: the same one, or "… copy", "… copy 2". */
  const freeName = (name: string) => {
    const taken = (n: string) => formats.some((x) => x.name.toLowerCase() === n.toLowerCase())
    const base = name.trim()
    if (!taken(base)) return base
    for (let k = 1; ; k++) {
      const suffix = k === 1 ? ' copy' : ` copy ${k}`
      const n = `${base.slice(0, CQ_FORMAT_NAME_MAX - suffix.length).trimEnd()}${suffix}`
      if (!taken(n)) return n
    }
  }

  /**
   * Save changes to the open template, or (asNew) keep it as it is and save what is on screen as another template.
   * A template that is still new is always created.
   */
  const save = async (asNew = false) => {
    setBusy('save')
    setNameError(null)
    try {
      const create = asNew || selected === NEW
      const name = asNew ? freeName(draft.name) : draft.name
      const body = { name, config: draft.config }
      let f = create ? await api.post<CqFormatDto>('/customer-quotations/formats', body) : await api.put<CqFormatDto>(`/customer-quotations/formats/${selected}`, body)
      // The copy of the default template is not the default too; it is only if "use for new quotations" was just ticked.
      const was = create ? false : (saved?.isDefault ?? false)
      const want = asNew ? draft.isDefault && !(saved?.isDefault ?? false) : draft.isDefault
      if (want !== was) {
        await api.put('/customer-quotations/formats/default', { formatId: want ? f.id : null })
        f = { ...f, isDefault: want }
      }
      // Told before the lists are fetched again, so the quotation form can pick it as soon as its list has it.
      onSaved?.(f)
      await refresh()
      setSelected(f.id)
      setDraft({ name: f.name, config: f.config, isDefault: f.isDefault })
      toast.success(asNew ? `Saved as a new template “${f.name}”` : `Template “${f.name}” saved`)
    } catch (e) {
      // A name that is taken (or empty) is shown on the Name box itself.
      if (isApiError(e) && e.fields?.name) setNameError(e.fields.name)
      else toastError(e)
    } finally {
      setBusy(null)
    }
  }

  const remove = () =>
    confirm({
      title: `Delete “${saved?.name}”?`,
      message: 'Quotations that use it go back to the Classic design the next time their image is made. Images already sent stay as they are.',
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        try {
          await api.delete(`/customer-quotations/formats/${selected}`)
          await refresh()
          const rest = formats.filter((f) => f.id !== selected)
          const next = rest.find((f) => f.isDefault) ?? rest[0]
          setSelected(next?.id ?? NEW)
          const to = next ? { name: next.name, config: next.config, isDefault: next.isDefault } : { name: 'My template', config: CQ_DEFAULT_FORMAT, isDefault: false }
          setDraft(to)
          setFresh(next ? null : to)
          toast.success('Template deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  const exactImage = async () => {
    setBusy('image')
    try {
      setImage(URL.createObjectURL(await renderQuoteJpeg(data)))
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }

  // ---- colours
  const brandAuto = defaults?.branding.brandColour ?? '#0C447C'
  const effBrand = cfg.colours.brand ?? brandAuto
  const effAccent = cfg.colours.accent ?? effBrand
  const autoFor = (k: CqColourKey) => ({ brand: brandAuto, accent: effBrand, background: cqTint(effAccent, 0.975), text: '#1D2733', muted: '#5B6675' })[k].toUpperCase()
  const setColour = (k: CqColourKey, v: string | undefined) =>
    edit((c) => {
      const colours = { ...c.colours }
      if (v) colours[k] = v
      else delete colours[k]
      return { ...c, colours }
    })
  const effBg = cfg.colours.background ?? cqTint(effAccent, 0.975)
  const effText = cfg.colours.text ?? '#1D2733'
  const warnings = [
    cqContrast(effBrand, '#FFFFFF') < 4.5 && 'The main colour is too light for the white text on it (table heading, Total, footer). Pick a darker colour.',
    cqContrast(effText, effBg) < 4.5 && 'The text colour is hard to read on this page background. Make them more different.',
  ].filter(Boolean) as string[]

  // ---- arrangement
  const move = (id: CqSectionId, by: -1 | 1) =>
    edit((c) => {
      const order = [...c.order]
      const i = order.indexOf(id)
      const j = i + by
      if (j < 0 || j >= order.length) return c
      ;[order[i], order[j]] = [order[j], order[i]]
      return { ...c, order }
    })
  const shown = (p: CqHideable) => !cfg.hidden.includes(p)
  const setShown = (p: CqHideable, on: boolean) => edit((c) => ({ ...c, hidden: on ? c.hidden.filter((x) => x !== p) : [...c.hidden, p] }))
  const setLabel = (k: CqLabelKey, v: string) =>
    edit((c) => {
      const labels = { ...c.labels }
      if (v.trim()) labels[k] = v
      else delete labels[k]
      return { ...c, labels }
    })

  const nameOk = draft.name.trim().length > 0
  const off = isClassic || busy !== null

  return (
    <Modal
      open
      onClose={onClose}
      title="Customize format"
      subtitle="Make your own quotation templates"
      icon="palette"
      size="xl"
      busy={busy === 'save' || busy === 'delete'}
      className="cqd-modal"
      footer={
        <>
          {!isClassic && selected !== NEW && (
            <button type="button" className="btn btn-ghost rm-danger cqd-del" onClick={() => void remove()} disabled={busy !== null}>
              <i className="bi bi-trash" /> Delete template
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => void exactImage()} disabled={busy !== null}>
            {busy === 'image' ? <Spinner size={14} /> : <i className="bi bi-eye" />} Exact preview
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy === 'save'}>
            Close
          </button>
          {!isClassic && saved && (
            // An open template: change it, or keep it and make another one from what is on screen.
            <button type="button" className="btn btn-ghost" onClick={() => void save(true)} disabled={busy !== null || !nameOk || full} title={full ? CQ_LIMIT_MESSAGE : undefined}>
              <i className="bi bi-files" /> Save as new template
            </button>
          )}
          {!isClassic && (
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy !== null || !nameOk || !canSave}>
              {busy === 'save' ? <Spinner size={14} /> : <i className="bi bi-check2" />} {saved ? 'Save changes' : 'Save template'}
            </button>
          )}
        </>
      }
    >
      <div className="cqd-top">
        <label className="cqd-pick">
          <span>Template</span>
          <select aria-label="Template" value={selected} onChange={(e) => void choose(e.target.value)}>
            <option value={CLASSIC}>Classic (built-in)</option>
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.isDefault ? ' · default' : ''}
              </option>
            ))}
            {selected === NEW && <option value={NEW}>New template (not saved)</option>}
          </select>
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void newTemplate()} disabled={busy !== null}>
          <i className="bi bi-plus-lg" /> New template
        </button>
        <small className="cqd-count" data-testid="cqd-count">
          {formats.length} of {CQ_FORMATS_MAX} templates{full ? ' · delete one to add another' : ''}
        </small>
        {!isClassic && (
          <label className="cqd-name">
            <span>Name</span>
            <input
              aria-label="Template name"
              value={draft.name}
              maxLength={CQ_FORMAT_NAME_MAX}
              aria-invalid={nameError ? true : undefined}
              onChange={(e) => (setNameError(null), setDraft((d) => ({ ...d, name: e.target.value })))}
            />
            {nameError && (
              <small className="field-error" role="alert">
                <i className="bi bi-exclamation-circle" /> {nameError}
              </small>
            )}
            {saved && !nameError && draft.name.trim() !== saved.name && (
              <small className="field-hint" data-testid="cqd-rename-hint">
                This renames “{saved.name}”. To keep it and make another, use “Save as new template”.
              </small>
            )}
          </label>
        )}
      </div>
      {isClassic && (
        <p className="cq-note" role="status">
          <i className="bi bi-info-circle" /> This is the original design, so it can’t be changed. Click <strong>New template</strong> to start your own copy of it.
        </p>
      )}

      <div className="cqd-grid">
        <div className="cqd-controls">
          <fieldset className="qt-group" disabled={off}>
            <legend>Colours</legend>
            <div className="cqd-themes" role="group" aria-label="Ready-made colours">
              {CQ_COLOUR_THEMES.map((t) => (
                <button key={t.name} type="button" className="cqd-theme" title={t.name} aria-label={`Use the ${t.name} colours`} onClick={() => edit((c) => ({ ...c, colours: { ...t.colours } }))}>
                  <span style={{ background: t.colours.brand }} />
                  <span style={{ background: t.colours.accent ?? t.colours.brand }} />
                  <em>{t.name}</em>
                </button>
              ))}
            </div>
            {COLOURS.map((c) => (
              <ColourRow key={c.key} label={c.label} hint={c.hint} value={cfg.colours[c.key]} auto={autoFor(c.key)} disabled={off} onChange={(v) => setColour(c.key, v)} />
            ))}
            <p className="field-hint">“Auto” follows your Settings → Quotation image colour. You can pick any colour; the quotation is drawn exactly as shown.</p>
            {warnings.map((w) => (
              <p key={w} className="field-hint cq-warn" role="status">
                <i className="bi bi-exclamation-triangle" aria-hidden="true" /> {w}
              </p>
            ))}
          </fieldset>

          <fieldset className="qt-group" disabled={off}>
            <legend>Arrangement</legend>
            <ol className="cqd-sections">
              <li>
                <span>{CQ_HIDEABLE_LABELS.header}</span>
                <span className="cqd-row-tools">
                  <label className="cqd-check">
                    <input type="checkbox" checked={shown('header')} onChange={(e) => setShown('header', e.target.checked)} aria-label={`Show ${CQ_HIDEABLE_LABELS.header}`} /> Show
                  </label>
                  <select aria-label="Logo and name position" value={cfg.headerAlign} onChange={(e) => edit((c) => ({ ...c, headerAlign: e.target.value as 'left' | 'center' }))} disabled={!shown('header')}>
                    <option value="left">Left</option>
                    <option value="center">Centre</option>
                  </select>
                </span>
              </li>
              {cfg.order.map((id, i) => (
                <li key={id}>
                  <span>{CQ_SECTION_LABELS[id]}</span>
                  <span className="cqd-row-tools">
                    {(id === 'title' || id === 'details') && (
                      <label className="cqd-check">
                        <input type="checkbox" checked={shown(id)} onChange={(e) => setShown(id, e.target.checked)} aria-label={`Show ${CQ_SECTION_LABELS[id]}`} /> Show
                      </label>
                    )}
                    <button type="button" className="icon-btn" onClick={() => move(id, -1)} disabled={i === 0} aria-label={`Move ${CQ_SECTION_LABELS[id]} up`}>
                      <i className="bi bi-arrow-up" />
                    </button>
                    <button type="button" className="icon-btn" onClick={() => move(id, 1)} disabled={i === cfg.order.length - 1} aria-label={`Move ${CQ_SECTION_LABELS[id]} down`}>
                      <i className="bi bi-arrow-down" />
                    </button>
                  </span>
                </li>
              ))}
              <li>
                <span>{CQ_HIDEABLE_LABELS.footer}</span>
                <span className="cqd-row-tools">
                  <label className="cqd-check">
                    <input type="checkbox" checked={shown('footer')} onChange={(e) => setShown('footer', e.target.checked)} aria-label={`Show ${CQ_HIDEABLE_LABELS.footer}`} /> Show
                  </label>
                </span>
              </li>
            </ol>
            <div className="cqd-opts">
              <label className="cqd-check">
                <input type="checkbox" checked={cfg.showThanks} onChange={(e) => edit((c) => ({ ...c, showThanks: e.target.checked }))} /> “Thank you” note
              </label>
              <label className="cqd-check">
                <input type="checkbox" checked={cfg.showQuantity} onChange={(e) => edit((c) => ({ ...c, showQuantity: e.target.checked }))} /> Quantity column
              </label>
              <label className="cqd-check">
                <input type="checkbox" checked={cfg.showGstNote} onChange={(e) => edit((c) => ({ ...c, showGstNote: e.target.checked }))} /> “Price includes GST” line
              </label>
            </div>
          </fieldset>

          <fieldset className="qt-group" disabled={off}>
            <legend>Titles</legend>
            <p className="field-hint">Change any heading in the quotation. Leave a box empty to keep the original.</p>
            <div className="cqd-labels">
              {CQ_LABEL_KEYS.map((k) => (
                <label key={k} className="field">
                  <span className="cqd-label-name">{CQ_LABEL_NAMES[k]}</span>
                  <input value={cfg.labels[k] ?? ''} maxLength={CQ_LABEL_MAX} placeholder={CQ_LABEL_DEFAULTS[k]} aria-label={`Title: ${CQ_LABEL_NAMES[k]}`} onChange={(e) => setLabel(k, e.target.value)} />
                </label>
              ))}
            </div>
          </fieldset>

          {!isClassic && (
            <label className="cqd-check cqd-default">
              <input type="checkbox" checked={draft.isDefault} onChange={(e) => setDraft((d) => ({ ...d, isDefault: e.target.checked }))} /> Use this template for new quotations
            </label>
          )}
        </div>

        <div className="cqd-side">
          <div className="cqd-seg" role="group" aria-label="Preview with">
            <button type="button" aria-pressed={!two} className={!two ? 'on' : ''} onClick={() => setTwo(false)}>
              One event
            </button>
            <button type="button" aria-pressed={two} className={two ? 'on' : ''} onClick={() => setTwo(true)}>
              Two events
            </button>
          </div>
          <Preview data={data} />
        </div>
      </div>

      {image && (
        <Modal open onClose={() => setImage(null)} title="Exact preview" subtitle="Sample words in your studio's colours and details" icon="eye" size="lg">
          <img className="cq-preview-img" src={image} alt="Exact preview of the quotation image" data-testid="cqd-exact" />
        </Modal>
      )}
    </Modal>
  )
}

/** The window behind the Customize format button on the Quotations page. */
export function CqFormatDesigner({ onClose, startNew, onSaved }: { onClose: () => void; startNew?: StartNew; onSaved?: (f: CqFormatDto) => void }) {
  const formats = useCqFormats()
  const defaults = useCqDefaults()
  if (formats.isPending)
    return (
      <Modal open onClose={onClose} title="Customize format" icon="palette" size="md">
        <div className="cqd-loading">
          <Spinner size={22} />
        </div>
      </Modal>
    )
  if (formats.isError)
    return (
      <Modal open onClose={onClose} title="Customize format" icon="palette" size="md">
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> Could not load your templates. Close this and try again.
        </p>
      </Modal>
    )
  return <Designer formats={formats.data} defaults={defaults.data} onClose={onClose} startNew={startNew} onSaved={onSaved} />
}
