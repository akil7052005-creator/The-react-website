import { beforeEach, describe, expect, it } from 'vitest'
import { findRemembered, forgetGallery, memoryKey, readMine, store } from './guestMemory'

const asha = { name: 'Asha', phone: '9840033333', token: 'del-asha', gallery: '/p/tok-asha-aaaaaaaaaaaaaaaa' }
const kiran = { name: 'Kiran', phone: '9840033333', token: 'del-kiran', gallery: '/p/tok-kiran-bbbbbbbbbbbbbbb' }

beforeEach(() => localStorage.clear())

describe('what a guest’s phone remembers', () => {
  it('reads the list, an empty phone, and an old phone that kept a bare token', () => {
    expect(readMine(memoryKey('e1'))).toEqual([])
    store.set(memoryKey('e1'), JSON.stringify([asha]))
    expect(readMine(memoryKey('e1'))).toEqual([asha])
    store.set(memoryKey('e2'), 'just-a-token')
    expect(readMine(memoryKey('e2'))).toEqual([{ name: '', phone: '', token: 'just-a-token' }])
  })

  it('finds the person and the event link a photos page belongs to', () => {
    store.set(memoryKey('e1'), JSON.stringify([asha, kiran]))
    store.set(memoryKey('e2'), JSON.stringify([{ ...asha, gallery: '/p/other-cccccccccccccccccc' }]))
    const found = findRemembered('tok-kiran-bbbbbbbbbbbbbbb')
    expect(found?.code).toBe('e1')
    expect(found?.me).toEqual(kiran)
    expect(findRemembered('other-cccccccccccccccccc')?.code).toBe('e2')
    expect(findRemembered('never-seen-here')).toBeNull()
    expect(findRemembered('')).toBeNull()
  })

  it('forgets one person and keeps the others; the last one clears the event', () => {
    store.set(memoryKey('e1'), JSON.stringify([asha, kiran]))
    forgetGallery('tok-asha-aaaaaaaaaaaaaaaa')
    expect(readMine(memoryKey('e1'))).toEqual([kiran])
    forgetGallery('tok-kiran-bbbbbbbbbbbbbbb')
    expect(store.get(memoryKey('e1'))).toBeNull()
    forgetGallery('tok-kiran-bbbbbbbbbbbbbbb') // nothing left: no error
  })
})
