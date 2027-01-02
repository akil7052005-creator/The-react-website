// What a guest's phone remembers about the events it registered for: who (name, number), their "Delete my data" token and the
// path of their private photos page. It is what lets the registration link (/f/<code>) open the guest's photos straight away
// the next time, instead of asking for the details again. Nothing here leaves the phone.

const PREFIX = 'wm-face-del-'

/** Who was registered from this phone, each with their "Delete my data" token (older phones kept the token alone) and the path of their private photo page (`gallery`). */
export type Mine = { name: string; phone: string; token: string; gallery?: string }

export const memoryKey = (code: string) => `${PREFIX}${code}`

export const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* private mode */
    }
  },
  del(k: string) {
    try {
      localStorage.removeItem(k)
    } catch {
      /* private mode */
    }
  },
}

export function readMine(key: string): Mine[] {
  const raw = store.get(key)
  if (!raw) return []
  try {
    const list: unknown = JSON.parse(raw)
    if (Array.isArray(list)) return list as Mine[]
  } catch {
    /* a token on its own */
  }
  return [{ name: '', phone: '', token: raw }]
}

/** The guest this phone registered for a private photos page (/p/<token>), and the event link (/f/<code>) it was registered through. */
export function findRemembered(galleryToken: string): { code: string; key: string; list: Mine[]; me: Mine } | null {
  if (!galleryToken) return null
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const list = readMine(key)
      const me = list.find((m) => m.gallery?.endsWith(`/p/${galleryToken}`))
      if (me) return { code: key.slice(PREFIX.length), key, list, me }
    }
  } catch {
    /* private mode */
  }
  return null
}

/** Drops a guest from what the phone remembers (their photos page is gone), so the event link asks for details again. */
export function forgetGallery(galleryToken: string) {
  const found = findRemembered(galleryToken)
  if (!found) return
  const rest = found.list.filter((m) => m !== found.me)
  if (rest.length) store.set(found.key, JSON.stringify(rest))
  else store.del(found.key)
}
