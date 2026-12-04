import { STUDIO_CATEGORY_DELETE_NOTE, STUDIO_CATEGORY_MESSAGES, STUDIO_CATEGORY_NAME_MAX, suggestRoleName, type StudioCategoryDto } from '@weddyzone/shared'
import { useState, type KeyboardEvent } from 'react'
import { isApiError } from '../../lib/api'
import { useCategoryActions } from './categoriesApi'

// Shared categories (SHARED_CATEGORIES_ENABLED) as they are used from a quotation's category dropdown:
// adding a service with the role it gets in Assign team, and editing or deleting categories. Neither is a
// <form>: they sit inside the quotation form.

const why = (e: unknown, fallback: string) => (isApiError(e) ? (e.fields?.serviceName ?? e.fields?.name ?? e.message) : fallback)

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

/** "+ Add new category": a service name, and the role it will have in Assign team (suggested, editable). */
export function NewServiceForm({ idPrefix, onSaved, onCancel }: { idPrefix: string; onSaved: (c: StudioCategoryDto) => void; onCancel: () => void }) {
  const actions = useCategoryActions()
  const [service, setService] = useState('')
  /** null: follows the suggestion. */
  const [role, setRole] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const roleName = role ?? suggestRoleName(service)

  const save = async () => {
    if (busy || !service.trim() || !roleName.trim()) return
    setBusy(true)
    try {
      onSaved(await actions.add({ serviceName: service, roleName }))
    } catch (e) {
      setError(why(e, 'Could not add it'))
      setBusy(false)
    }
  }
  const onKeys = keys(() => void save(), onCancel)

  return (
    <div className="cat-box cat-new" role="group" aria-label="New category">
      <label htmlFor={`${idPrefix}-service`}>Service name</label>
      <input
        id={`${idPrefix}-service`}
        placeholder="e.g. Pre wedding photography"
        value={service}
        maxLength={STUDIO_CATEGORY_NAME_MAX}
        autoFocus
        onChange={(e) => (setService(e.target.value), setError(''))}
        onKeyDown={onKeys}
      />
      <label htmlFor={`${idPrefix}-role`}>Role name</label>
      <input id={`${idPrefix}-role`} value={roleName} maxLength={STUDIO_CATEGORY_NAME_MAX} onChange={(e) => (setRole(e.target.value), setError(''))} onKeyDown={onKeys} />
      {roleName.trim() && (
        <p className="cat-hint" data-testid="role-preview">
          Will appear in Assign Team as: <strong>{roleName.trim()}</strong>
        </p>
      )}
      <div className="cat-row-btns">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy || !service.trim() || !roleName.trim()}>
          Save category
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="field-error cat-note" role="alert">
          <i className="bi bi-exclamation-circle" aria-hidden="true" /> {error}
        </p>
      )}
    </div>
  )
}

/** "Edit or delete categories": every category with its service and role. Captain is locked. */
export function CategoryManager({ categories, idPrefix, onClose }: { categories: StudioCategoryDto[]; idPrefix: string; onClose: () => void }) {
  const actions = useCategoryActions()
  const [editing, setEditing] = useState<{ id: string; service: string; role: string } | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  /** A message under one category: Captain is locked, or something went wrong. */
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const label = (c: StudioCategoryDto) => c.serviceName ?? c.roleName

  const edit = (c: StudioCategoryDto) => {
    setAsking(null)
    if (c.isCaptain) return setNote({ id: c.id, text: STUDIO_CATEGORY_MESSAGES.captainRename })
    setNote(null)
    setEditing({ id: c.id, service: c.serviceName ?? '', role: c.roleName })
  }
  const askDelete = (c: StudioCategoryDto) => {
    setEditing(null)
    if (c.isCaptain) return setNote({ id: c.id, text: STUDIO_CATEGORY_MESSAGES.captainDelete })
    setNote(null)
    setAsking(c.id)
  }
  const run = async (id: string, what: () => Promise<unknown>, fallback: string) => {
    if (busy) return
    setBusy(true)
    try {
      await what()
      setEditing(null)
      setAsking(null)
      setNote(null)
    } catch (e) {
      setAsking(null)
      setNote({ id, text: why(e, fallback) })
    } finally {
      setBusy(false)
    }
  }
  const saveEdit = () => {
    if (!editing || !editing.role.trim()) return
    void run(editing.id, () => actions.rename(editing.id, { roleName: editing.role, ...(editing.service.trim() ? { serviceName: editing.service } : {}) }), 'Could not rename it')
  }

  return (
    <div className="cat-box" data-testid="category-manager" role="group" aria-label="Edit or delete categories">
      <div className="cat-head">
        <p className="cat-title">Edit or delete categories</p>
        <p className="cat-hint">Service (quotation) → role (Assign team)</p>
        <button type="button" className="btn btn-ghost btn-sm cat-close" onClick={onClose}>
          Done
        </button>
      </div>
      <ul className="cat-list">
        {categories.map((c) => (
          <li key={c.id} className="cat-item" data-testid="category-item">
            {editing?.id === c.id ? (
              <div className="cat-edit" role="group" aria-label={`Edit ${label(c)}`}>
                <label htmlFor={`${idPrefix}-es-${c.id}`} className="sr-only">
                  Service name for {label(c)}
                </label>
                <input id={`${idPrefix}-es-${c.id}`} placeholder="Service name (optional)" value={editing.service} maxLength={STUDIO_CATEGORY_NAME_MAX} onChange={(e) => setEditing({ ...editing, service: e.target.value })} onKeyDown={keys(saveEdit, () => setEditing(null))} />
                <label htmlFor={`${idPrefix}-er-${c.id}`} className="sr-only">
                  Role name for {label(c)}
                </label>
                <input id={`${idPrefix}-er-${c.id}`} placeholder="Role name" value={editing.role} maxLength={STUDIO_CATEGORY_NAME_MAX} autoFocus onChange={(e) => setEditing({ ...editing, role: e.target.value })} onKeyDown={keys(saveEdit, () => setEditing(null))} />
                <button type="button" className="icon-btn" aria-label={`Save ${label(c)}`} onClick={saveEdit} disabled={busy || !editing.role.trim()}>
                  <i className="bi bi-check-lg" />
                </button>
                <button type="button" className="icon-btn" aria-label="Cancel edit" onClick={() => setEditing(null)}>
                  <i className="bi bi-x-lg" />
                </button>
              </div>
            ) : (
              <>
                <span className="cat-name">
                  {c.serviceName ? (
                    <>
                      {c.serviceName} <span className="cat-role">→ {c.roleName}</span>
                    </>
                  ) : (
                    <>
                      {c.roleName} <span className="cat-role">(role only)</span>
                    </>
                  )}
                </span>
                {c.isCaptain && <span className="pill cat-lock">Required</span>}
                <button type="button" className="icon-btn" aria-label={`Rename ${label(c)}`} onClick={() => edit(c)}>
                  <i className="bi bi-pencil" />
                </button>
                <button type="button" className="icon-btn rm-danger" aria-label={`Delete ${label(c)}`} onClick={() => askDelete(c)}>
                  <i className="bi bi-trash" />
                </button>
              </>
            )}
            {asking === c.id && (
              <p className="cat-note cat-confirm" role="alert">
                <span>
                  Delete “{label(c)}”? {STUDIO_CATEGORY_DELETE_NOTE}
                </span>
                <button type="button" className="btn btn-sm cat-danger" onClick={() => void run(c.id, () => actions.remove(c.id), 'Could not delete it')} disabled={busy}>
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
        ))}
      </ul>
    </div>
  )
}
