import type { BoothPhotoDto } from '@weddyzone/shared'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { Spinner } from '../../components/ui'
import { formatIstDate } from '../../lib/admin'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import '../../styles/booth.css'

/** /bp/<token>: the guest's own booth photo, opened by scanning the booth's QR code. */
export default function BoothPhoto() {
  const { token = '' } = useParams()
  const q = useQuery({ queryKey: ['booth-photo', token], queryFn: () => api.get<BoothPhotoDto>(`/public/booth-photo/${token}`), retry: 1 })

  if (q.isPending)
    return (
      <div className="bo bo-centre">
        <Spinner size={40} />
      </div>
    )
  if (!q.data)
    return (
      <div className="bo bo-centre">
        <h1>Selfie booth</h1>
        <p>{isApiError(q.error) ? q.error.message : 'We could not reach the server. Check your internet and try again.'}</p>
      </div>
    )
  const p = q.data
  return (
    <div className="bo bo-centre">
      <h1 className="bo-title">{p.title}</h1>
      <p>{formatIstDate(p.eventDate)}</p>
      <img className="bo-photo" src={fileUrl(p.imageUrl)} alt="Your selfie booth photo" />
      <a className="bo-main" href={fileUrl(p.downloadUrl)} download="selfie-booth.jpg">
        <i className="bi bi-download" aria-hidden="true" /> Download photo
      </a>
      <p className="bo-small">Photography by {p.studioName}</p>
    </div>
  )
}
