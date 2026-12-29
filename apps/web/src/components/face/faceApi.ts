import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FaceEventDto, FaceEventRowDto, FaceGuestDto, FaceReviewDto, FaceSendResultDto, FaceSetupInput, FaceSummaryDto, Paginated } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'

/** FACE_RECOGNITION_ENABLED on the server (from /auth/me). Off: the old demo page / nothing, as before. Faces are found in the browser, so there is no second switch. */
export function useFaceLive() {
  return useMeQuery({ cached: true }).data?.features?.faceRecognitionLive === true
}

export const faceKeys = {
  all: ['face'] as const,
  summary: ['face', 'summary'] as const,
  list: (q: object) => ['face', 'events', q] as const,
  event: (id: string) => ['face', 'event', id] as const,
  /** The People page (the guest circles and each guest's own photos). */
  people: (id: string) => ['face', 'people', id] as const,
  guests: (id: string, q: object) => ['face', 'guests', id, q] as const,
  review: (id: string, guestId: string) => ['face', 'review', id, guestId] as const,
}

export const useFaceSummary = (enabled = true) => useQuery({ queryKey: faceKeys.summary, queryFn: () => api.get<FaceSummaryDto>('/face-recognition/summary'), enabled })

export const useFaceEvents = (q: { page: number; limit: number; search?: string }, enabled: boolean) =>
  useQuery({ queryKey: faceKeys.list(q), queryFn: () => api.get<Paginated<FaceEventRowDto>>('/face-recognition/events', q), enabled, placeholderData: (p) => p })

export const useFaceEvent = (projectId: string) => useQuery({ queryKey: faceKeys.event(projectId), queryFn: () => api.get<FaceEventDto>(`/face-recognition/${projectId}`) })

export const useFaceGuests = (projectId: string, q: { search?: string; side?: string; status?: string }) =>
  useQuery({ queryKey: faceKeys.guests(projectId, q), queryFn: () => api.get<FaceGuestDto[]>(`/face-recognition/${projectId}/guests`, q), placeholderData: (p) => p })

export const useFaceReview = (projectId: string, guestId: string | null) =>
  useQuery({ queryKey: faceKeys.review(projectId, guestId ?? ''), queryFn: () => api.get<FaceReviewDto>(`/face-recognition/${projectId}/guests/${guestId}/review`), enabled: Boolean(guestId) })

export function useFaceActions(projectId: string) {
  const qc = useQueryClient()
  const setEvent = (d: FaceEventDto) => {
    qc.setQueryData(faceKeys.event(projectId), d)
    void qc.invalidateQueries({ queryKey: ['face', 'events'] })
  }
  /**
   * Something changed for a guest (photos added or taken off, reviewed, sent, deleted): every page that shows that guest asks again,
   * the Guests list, the People page (circles and the guest's own photos) and the event's counts, so none of them keeps the old photos.
   */
  const refreshGuests = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['face', 'guests', projectId] }),
      qc.invalidateQueries({ queryKey: faceKeys.people(projectId) }),
      qc.invalidateQueries({ queryKey: faceKeys.event(projectId) }),
    ])
  const setReview = (guestId: string) => (d: FaceReviewDto) => {
    qc.setQueryData(faceKeys.review(projectId, guestId), d)
    void refreshGuests()
  }
  const base = `/face-recognition/${projectId}`
  return {
    save: useMutation({ mutationFn: (b: FaceSetupInput) => api.put<FaceEventDto>(base, b), onSuccess: setEvent }),
    regenerate: useMutation({ mutationFn: () => api.post<FaceEventDto>(`${base}/regenerate`), onSuccess: setEvent }),
    // The event is gone: what is on screen for it is not asked for again (it would only come back "not found" while the page
    // is still showing); everything is marked old, so the list and the counts ask again as soon as they are shown.
    remove: useMutation({ mutationFn: () => api.delete(base), onSuccess: () => qc.invalidateQueries({ queryKey: faceKeys.all, refetchType: 'none' }) }),
    deleteGuest: useMutation({ mutationFn: (guestId: string) => api.delete(`${base}/guests/${guestId}`), onSuccess: () => void refreshGuests() }),
    removeMatch: useMutation({ mutationFn: (v: { guestId: string; matchId: string }) => api.delete<FaceReviewDto>(`${base}/guests/${v.guestId}/matches/${v.matchId}`), onSuccess: (d) => setReview(d.guest.id)(d) }),
    addMatches: useMutation({ mutationFn: (v: { guestId: string; photoIds: string[] }) => api.post<FaceReviewDto>(`${base}/guests/${v.guestId}/matches`, { photoIds: v.photoIds }), onSuccess: (d) => setReview(d.guest.id)(d) }),
    reviewed: useMutation({ mutationFn: (guestId: string) => api.post<FaceReviewDto>(`${base}/guests/${guestId}/reviewed`), onSuccess: (d) => setReview(d.guest.id)(d) }),
    send: useMutation({
      mutationFn: (v: { guestId: string; kind?: 'photos' | 'not_found' }) => api.post<FaceSendResultDto>(`${base}/guests/${v.guestId}/send`, { kind: v.kind ?? 'photos' }),
      onSuccess: () => {
        void refreshGuests()
        void qc.invalidateQueries({ queryKey: ['face', 'review', projectId] })
        void qc.invalidateQueries({ queryKey: ['me'] })
      },
    }),
  }
}
