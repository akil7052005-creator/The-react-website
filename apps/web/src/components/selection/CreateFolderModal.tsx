import { useQueryClient } from '@tanstack/react-query'
import { FOLDER_NAME_MAX, type SelectionFolderDto, type SelectionOverviewDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { Modal } from '../Modal'
import { Spinner } from '../ui'
import { refreshSelection } from './selectionUi'

const MAX = FOLDER_NAME_MAX

/**
 * New Folder: name it (a photo folder; videos are no longer uploaded). The new card shows straight away; the name must
 * be unique in the event (any case).
 */
export function CreateFolderModal({ open, onClose, selectionId, existing }: { open: boolean; onClose: () => void; selectionId: string; existing: string[] }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = () => {
    if (busy) return
    setName('')
    setError('')
    onClose()
  }

  const create = async () => {
    const v = name.trim()
    if (!v) return setError('Enter a folder name')
    if (v.length > MAX) return setError(`At most ${MAX} characters`)
    if (existing.some((e) => e.trim().toLowerCase() === v.toLowerCase())) return setError('A folder with this name already exists')
    setBusy(true)
    try {
      const f = await api.post<SelectionFolderDto>(`/selections/${selectionId}/folders`, { name: v, type: 'photo' })
      // Add the card now; the refetch below fills in the rest.
      qc.setQueryData<SelectionOverviewDto>(['selection-overview', selectionId], (o) => (o ? { ...o, folders: [...o.folders, f] } : o))
      refreshSelection(qc, selectionId)
      toast.success('Folder created')
      setBusy(false)
      close()
    } catch (e) {
      setBusy(false)
      if (isApiError(e) && e.fields?.name) setError(e.fields.name)
      else toastError(e)
    }
  }

  return (
    <Modal open={open} onClose={close} title="Create Folder" className="cf-modal" busy={busy}>
      <form
          className="cf-step"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
          noValidate
        >
          <div className={`field${error ? ' has-error' : ''}`}>
            <label htmlFor="cf-name">
              Folder name <span className="req">*</span>
            </label>
            <input
              id="cf-name"
              className="input"
              value={name}
              maxLength={MAX}
              autoFocus
              placeholder="e.g. Haldi"
              aria-invalid={!!error}
              aria-describedby={error ? 'cf-name-error' : undefined}
              onChange={(e) => {
                setName(e.target.value)
                setError('')
              }}
            />
            {error && (
              <p className="field-error" id="cf-name-error" role="alert">
                <i className="bi bi-exclamation-circle" /> {error}
              </p>
            )}
          </div>
          <div className="cf-foot">
            <button type="button" className="cf-pill ghost" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="cf-pill" disabled={busy}>
              {busy ? <Spinner size={14} /> : null} Create
            </button>
          </div>
      </form>
    </Modal>
  )
}
