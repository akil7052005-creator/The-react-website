import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FACE_DEFAULT_MAX_PER_EVENT, FACE_DEFAULT_MAX_PER_MONTH, type FaceAdminRowDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useMeQuery } from '../../auth/AuthProvider'
import { api, isApiError } from '../../lib/api'
import { Modal } from '../Modal'

// Admin → Studios: the "Face Recognition" column (only when FACE_RECOGNITION_ENABLED is on): on/off per
// studio, scan limits and this month's scan count. Nothing else on that page changes.

const KEY = ['admin', 'face-recognition'] as const
const nf = new Intl.NumberFormat('en-IN')

export function useAdminFaceRows() {
  const live = useMeQuery({ cached: true }).data?.features.faceRecognitionLive === true
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<FaceAdminRowDto[]>('/admin/face-recognition/studios'), enabled: live })
  return { live, rows: new Map((q.data ?? []).map((r) => [r.studioId, r])) }
}

export function AdminFaceCell({ studioId, studioName, row }: { studioId: string; studioName: string; row: FaceAdminRowDto | undefined }) {
  const qc = useQueryClient()
  const r = row ?? { studioId, disabled: false, maxPerEvent: FACE_DEFAULT_MAX_PER_EVENT, maxPerMonth: FACE_DEFAULT_MAX_PER_MONTH, scannedThisMonth: 0, scannedTotal: 0 }
  const [open, setOpen] = useState(false)
  const [perEvent, setPerEvent] = useState(String(r.maxPerEvent))
  const [perMonth, setPerMonth] = useState(String(r.maxPerMonth))
  const save = useMutation({
    mutationFn: (b: { disabled: boolean; maxPerEvent: number; maxPerMonth: number }) => api.put<FaceAdminRowDto>(`/admin/face-recognition/studios/${studioId}`, b),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: KEY })
      toast.success(`Face Recognition ${d.disabled ? 'turned off' : 'on'} for ${studioName}`)
      setOpen(false)
    },
    onError: (e) => toast.error(isApiError(e) ? e.message : 'Could not save'),
  })
  return (
    <>
      <button type="button" className={`fr-admin-toggle ${r.disabled ? 'off' : 'on'}`} onClick={() => (setPerEvent(String(r.maxPerEvent)), setPerMonth(String(r.maxPerMonth)), setOpen(true))} aria-label={`Face Recognition for ${studioName}: ${r.disabled ? 'off' : 'on'}. Change`}>
        {r.disabled ? 'Off' : 'On'}
      </button>
      <span className="pl-event">{nf.format(r.scannedThisMonth)} scanned this month</span>
      {open && (
        <Modal
          open
          onClose={() => setOpen(false)}
          title={`Face Recognition · ${studioName}`}
          subtitle={`${nf.format(r.scannedThisMonth)} photos scanned this month · ${nf.format(r.scannedTotal)} in all`}
          icon="person-bounding-box"
          size="sm"
          busy={save.isPending}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => save.mutate({ disabled: !r.disabled, maxPerEvent: Number(perEvent), maxPerMonth: Number(perMonth) })}>
                {r.disabled ? 'Turn on' : 'Turn off'}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => save.mutate({ disabled: r.disabled, maxPerEvent: Number(perEvent), maxPerMonth: Number(perMonth) })}>
                Save limits
              </button>
            </>
          }
        >
          <div className="stack-sm">
            <div className="field">
              <label htmlFor={`fa-ev-${studioId}`}>Max photos scanned per event</label>
              <input id={`fa-ev-${studioId}`} type="number" min={1} value={perEvent} onChange={(e) => setPerEvent(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={`fa-mo-${studioId}`}>Max photos scanned per month (studio)</label>
              <input id={`fa-mo-${studioId}`} type="number" min={1} value={perMonth} onChange={(e) => setPerMonth(e.target.value)} />
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
