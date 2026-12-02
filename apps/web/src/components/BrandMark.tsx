import markUrl from '../assets/brand/logo-mark.png'

/** The Wedmanage mark (the red W). Decorative: the name is always next to it or on the link. */
export function BrandMark({ className }: { className?: string }) {
  return <img className={className} src={markUrl} alt="" width={64} height={64} decoding="async" draggable={false} />
}
