import type { Placing } from './selfieCheck'

const PICTURE = { wrong: '/face-guide/wrong.svg', ok: '/face-guide/ok.svg', perfect: '/face-guide/perfect.webp' }

/** One face at a time that shows the guest how well their own face is placed. */
export default function FaceGuide({ placing }: { placing: Placing }) {
  return (
    <div className="fg-guide" data-level={placing.level} role="status">
      <img src={PICTURE[placing.level]} alt="" width={88} height={88} />
      <span>{placing.say}</span>
    </div>
  )
}
