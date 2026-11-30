import type { ReactNode } from 'react'
import { useFaceLive } from '../../components/face/faceApi'

/**
 * /face-recognition: the real feature when FACE_RECOGNITION_ENABLED is on; otherwise exactly what was
 * there before (the demo behind FEATURE_FACE_RECOGNITION, or not found).
 */
export function FaceRoute({ live, fallback }: { live: ReactNode; fallback: ReactNode }) {
  return <>{useFaceLive() ? live : fallback}</>
}
