// The guest's own copy of their private photos link: a WhatsApp chat with their own number, the link already typed in.
// Nothing is sent by Wedmanage (the studio's WhatsApp messages need Meta's approval); the guest taps Send in WhatsApp
// and the link waits in their own chat ("Message yourself"), so they can open it again any time.

/** wa.me link to the guest's own number with their photos link typed in, or null when the number is not a full number. */
export function ownWhatsappLink(phone: string, eventName: string, galleryPath: string, origin: string): string | null {
  const ten = phone.replace(/\D/g, '').slice(-10)
  if (ten.length !== 10 || !galleryPath.startsWith('/')) return null
  const text = `Your photos from ${eventName.trim() || 'the event'}: ${origin}${galleryPath}`
  return `https://wa.me/91${ten}?text=${encodeURIComponent(text)}`
}
