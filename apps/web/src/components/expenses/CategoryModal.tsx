import { useMutation, useQueryClient } from '@tanstack/react-query'
import { EXPENSE_CATEGORY_NAME_MAX, expenseCategorySchema, type ExpenseCategoryDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { applyApiErrors, SubmitButton, TextField, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { CATEGORIES_KEY, useExpenseCategories } from './expensesApi'

/** The message under the name field for a refused name (empty, duplicate…). */
const nameError = (e: unknown) => (isApiError(e) ? (e.fields?.name ?? e.message) : 'Could not save the category')

/** Creates a category; on success the list everyone uses is refreshed. Used by the modal and inline in the form. */
export function useCreateCategory(onCreated?: (c: ExpenseCategoryDto) => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.post<ExpenseCategoryDto>('/expenses/categories', { name }),
    onSuccess: async (c) => {
      qc.setQueryData<ExpenseCategoryDto[]>(CATEGORIES_KEY, (list) => (list ? [...list, c] : list))
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY })
      onCreated?.(c)
    },
  })
}

/** One custom category in "Manage categories": rename in place, or delete when it isn't used. */
export function CategoryRow({ c }: { c: ExpenseCategoryDto }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(c.name)
  const [error, setError] = useState<string | null>(null)
  const done = () => qc.invalidateQueries({ queryKey: CATEGORIES_KEY })
  const rename = useMutation({
    mutationFn: () => api.patch(`/expenses/categories/${c.id}`, { name }),
    onSuccess: async () => {
      await done()
      setEditing(false)
      toast.success('Category renamed')
    },
    onError: (e) => setError(nameError(e)),
  })
  const remove = useMutation({
    mutationFn: () => api.delete(`/expenses/categories/${c.id}`),
    onSuccess: async () => {
      await done()
      toast.success(`${c.name} deleted`)
    },
    onError: (e) => toastError(e),
  })
  if (editing) {
    return (
      <li className="ex-cat-row">
        <form
          className="ex-cat-edit"
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setError(null)
            rename.mutate()
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={EXPENSE_CATEGORY_NAME_MAX} aria-label={`New name for ${c.name}`} autoFocus />
          <button type="submit" className="btn btn-sm btn-primary" disabled={rename.isPending}>
            Save
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => (setEditing(false), setName(c.name), setError(null))}>
            Cancel
          </button>
        </form>
        {error && <p className="field-error">{error}</p>}
      </li>
    )
  }
  return (
    <li className="ex-cat-row">
      <span className="ex-cat-name">{c.name}</span>
      {c.isDefault ? (
        <span className="muted ex-cat-tag">Default</span>
      ) : (
        <span className="ex-cat-actions">
          <button type="button" className="icon-btn" aria-label={`Rename ${c.name}`} title="Rename" onClick={() => setEditing(true)}>
            <i className="bi bi-pencil" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Delete ${c.name}`}
            title={c.usedCount ? `Used by ${c.usedCount} expense${c.usedCount === 1 ? '' : 's'}` : 'Delete'}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            <i className="bi bi-trash" />
          </button>
        </span>
      )}
    </li>
  )
}

/** "+ Add category": name, Save / Cancel, and the list to rename or delete the studio's own categories. */
export function CategoryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const form = useZodForm(expenseCategorySchema, { defaultValues: { name: '' } })
  const categories = useExpenseCategories()
  const create = useCreateCategory((c) => {
    toast.success(`${c.name} added`)
    form.reset({ name: '' })
  })
  const close = () => {
    form.reset({ name: '' })
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title="Add category"
      icon="tags"
      size="sm"
      className="ex-modal"
      busy={create.isPending}
      footer={
        <>
          <button className="btn btn-ghost" onClick={close} disabled={create.isPending}>
            Cancel
          </button>
          <SubmitButton busy={create.isPending} form="ex-cat-form" icon="check2">
            Save
          </SubmitButton>
        </>
      }
    >
      <form
        id="ex-cat-form"
        noValidate
        onSubmit={(e) => {
          e.stopPropagation()
          void form.handleSubmit((v) => create.mutate(v.name, { onError: (err) => applyApiErrors(form, err) }))(e)
        }}
      >
        <TextField form={form} name="name" label="Category name" required maxLength={EXPENSE_CATEGORY_NAME_MAX} placeholder="e.g. Drone pilot" autoFocus full />
      </form>
      <details className="ex-cat-manage">
        <summary>Manage categories</summary>
        <p className="muted ex-small">Default categories can’t be deleted. A category used by expenses can be renamed, not deleted.</p>
        <ul className="ex-cat-list" aria-label="Your categories">
          {(categories.data ?? []).map((c) => (
            <CategoryRow key={c.id} c={c} />
          ))}
        </ul>
      </details>
    </Modal>
  )
}
