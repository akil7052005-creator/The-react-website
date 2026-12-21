// Business contact details shown in the public footer and the About Us panel (one place to change them).
export const CONTACT = [
  { icon: 'telephone', label: 'Phone', value: '97867 55777', href: 'tel:+919786755777', external: false },
  { icon: 'whatsapp', label: 'WhatsApp', value: '97867 55777', href: 'https://wa.me/919786755777', external: true },
  { icon: 'envelope', label: 'Email', value: 'brandlift123@gmail.com', href: 'mailto:brandlift123@gmail.com', external: false },
  { icon: 'geo-alt', label: 'Address', value: '80, GN Complex, Satri Road, Coimbatore, Tamil Nadu 641009', href: undefined, external: false },
] as const

// The footer's "Follow us" icons. `href` null: that page's link has not been given yet, so the icon leads nowhere.
export const SOCIAL: ReadonlyArray<{ icon: 'instagram' | 'facebook' | 'youtube'; name: string; href: string | null }> = [
  { icon: 'instagram', name: 'Instagram', href: 'https://www.instagram.com/wedmanage/' },
  { icon: 'facebook', name: 'Facebook', href: 'https://www.facebook.com/1520814917780022' },
  { icon: 'youtube', name: 'YouTube', href: 'https://www.youtube.com/watch?v=TD5uY9BHh8U' },
]

export type ContactItem = (typeof CONTACT)[number]

/** A contact value as a link (new tab for WhatsApp), or plain text when it has no link. */
export const contactLinkProps = (c: ContactItem) => (c.external ? { target: '_blank', rel: 'noreferrer' } : {})
