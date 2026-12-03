import { STUDIO_CATEGORY_DELETE_NOTE, STUDIO_CATEGORY_MESSAGES, STUDIO_CATEGORY_NAME_MAX, type StudioCategoryDto } from '@weddyzone/shared'
import { useState, type KeyboardEvent } from 'react'
import { isApiError } from '../../lib/api'
import { useCategoryActions } from './categoriesApi'

const why = (e: unknown, fallback: string) => (isApiError(e) ? (e.fields?.name ?? e.message) : fallback)

interface Props {
  categories: StudioCategoryDto[]
  /** Makes the ids unique when two lists are on one page. */
  idPrefix: string
  addLabel: string
  /** Quotation form: clicking a category's name adds it as a description. */
  onPick?: (c: StudioCategoryDto) => void
  pickDisabled?: boolean
  pickHint?: string
  onAdded?: (c: StudioCategoryDto) => void
  onRenamed?: (c: StudioCategoryDto) => void
  onRemoved?: (c: StudioCategoryDto) => void
}

/**
 * The studio's shared category list (SHARED_CATEGORIES_ENABLED) with a pencil (rename), a trash (delete) and
 * "+ Add new category" for each, in Customer quotations and Assign team. It only changes what can be picked
 * from now on: quotations and teams already saved keep the name they were saved with. Captain is the
 * required role, so it can't be renamed or deleted (a message says so). Not a <form>: it sits inside one.
 */
export function CategoryChips({ categories, idPrefix, addLabel, onPick, pickDisabled, pickHint, onAdded, onRenamed, onRemoved }: Props) {
  const actions = useCategoryActions()
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  /** A message under one category: Captain is locked, or something went wrong. */
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [addError, setAddError] = useState('')
  const [busy, setBusy] = useState(false)

  const rename = (c: StudioCategoryDto) => {
    setAsking(null)
    if (c.isCaptain) return setNote({ id: c.id, text: STUDIO_CATEGORY_MESSAGES.captainRename })
    setNote(null)
    setEditing({ id: c.id, name: c.name })
  }
  const askDelete = (c: StudioCategoryDto) => {
    setEditing(null)
    if (c.isCaptain) return setNote({ id: c.id, text: STUDIO_CATEGORY_MESSAGES.captainDelete })
    setNote(null)
    setAsking(c.id)
  }

  const saveRename = async () => {
    if (!editing || busy) return
    const c = categories.find((x) => x.id === editing.id)
    if (!c) return setEditing(null)
    if (editing.name.trim() === c.name) return setEditing(null)
    setBusy(true)
    try {
      const r = await actions.rename(c.id, editing.name)
      setEditing(null)
      setNote(null)
      onRenamed?.(r)
    } catch (e) {
      setNote({ id: c.id, text: why(e, 'Could not rename it') })
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async (c: StudioCategoryDto) => {
    if (busy) return
    setBusy(true)
    try {
      await actions.remove(c.id)
      setAsking(null)
      onRemoved?.(c)
    } catch (e) {
      setAsking(null)
      setNote({ id: c.id, text: why(e, 'Could not delete it') })
    } finally {
      setBusy(false)
    }
  }

  const saveAdd = async () => {
    if (adding === null || busy) return
    setBusy(true)
    try {
      const c = await actions.add(adding)
      setAdding(null)
      setAddError('')
      onAdded?.(c)
    } catch (e) {
      setAddError(why(e, 'Could not add it'))
    } finally {
      setBusy(false)
    }
  }

  const closeAdd = () => {
    setAdding(null)
    setAddError('')
  }

  /** Enter saves and Escape cancels (without sending the outer form or closing the dialog). */
  const keys = (save: () => void, cancel: () => void) => (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      save()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
  }

  return (
    <div className="cat-box" data-testid="category-list" role="group" aria-label="Categories">
      <div className="cat-head">
        <p className="cat-title">Categories</p>
        <p className="cat-hint">{pickHint ?? 'Shared by Customer quotations and Assign team.'}</p>
      </div>
      <ul className="cat-list">
        {categories.map((c) => {
          const isEditing = editing?.id === c.id
          return (
            <li key={c.id} className={`cat-item${isEditing ? ' is-editing' : ''}`} data-testid="category-item">
              {isEditing ? (
                <div className="cat-edit">
                  <label htmlFor={`${idPrefix}-rename`} className="sr-only">
                    New name for {c.name}
                  </label>
                  <input
                    id={`${idPrefix}-rename`}
                    value={editing.name}
                    maxLength={STUDIO_CATEGORY_NAME_MAX}
                    autoFocus
                    onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                    onKeyDown={keys(() => void saveRename(), () => setEditing(null))}
                  />
                  <button type="button" className="icon-btn" aria-label={`Save name for ${c.name}`} onClick={() => void saveRename()} disabled={busy || !editing.name.trim()}>
                    <i className="bi bi-check-lg" />
                  </button>
                  <button type="button" className="icon-btn" aria-label="Cancel rename" onClick={() => setEditing(null)}>
                    <i className="bi bi-x-lg" />
                  </button>
                </div>
              ) : (
                <>
                  {onPick ? (
                    <button type="button" className="cat-name cat-pick" onClick={() => onPick(c)} disabled={pickDisabled} title="Add as a description">
                      {c.name}
                    </button>
                  ) : (
                    <span className="cat-name">{c.name}</span>
                  )}
                  {c.isCaptain && <span className="pill cat-lock">Required</span>}
                  <button type="button" className="icon-btn" aria-label={`Rename ${c.name}`} onClick={() => rename(c)}>
                    <i className="bi bi-pencil" />
                  </button>
                  <button type="button" className="icon-btn rm-danger" aria-label={`Delete ${c.name}`} onClick={() => askDelete(c)}>
                    <i className="bi bi-trash" />
                  </button>
                </>
              )}
              {asking === c.id && (
                <p className="cat-note cat-confirm" role="alert">
                  <span>
                    Delete “{c.name}”? {STUDIO_CATEGORY_DELETE_NOTE}
                  </span>
                  <button type="button" className="btn btn-sm cat-danger" onClick={() => void confirmDelete(c)} disabled={busy}>
                    Yes, delete
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsking(null)}>
                    Keep it
                  </button>
                </p>
              )}
              {note?.id === c.id && (
                <p className="cat-note field-error" role="alert">
                  <i className="bi bi-exclamation-circle" aria-hidden="true" /> {note.text}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {adding === null ? (
        <button type="button" className="btn btn-ghost btn-sm cat-add-btn" onClick={() => setAdding('')}>
          <i className="bi bi-plus-lg" aria-hidden="true" /> {addLabel}
        </button>
      ) : (
        <div className="cat-add">
          <label htmlFor={`${idPrefix}-new`} className="sr-only">
            New category name
          </label>
          <input
            id={`${idPrefix}-new`}
            placeholder="e.g. Drone operator"
            value={adding}
            maxLength={STUDIO_CATEGORY_NAME_MAX}
            autoFocus
            aria-invalid={Boolean(addError) || undefined}
            onChange={(e) => {
              setAdding(e.target.value)
              setAddError('')
            }}
            onKeyDown={keys(() => void saveAdd(), closeAdd)}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveAdd()} disabled={busy || !adding.trim()}>
            Add
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={closeAdd}>
            Cancel
          </button>
          {addError && (
            <p className="field-error cat-note" role="alert">
              <i className="bi bi-exclamation-circle" aria-hidden="true" /> {addError}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
