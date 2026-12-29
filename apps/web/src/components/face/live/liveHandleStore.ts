// The folder the Live tab watches, remembered by this browser, so that reloading the page carries on watching by itself
// instead of sending the studio back to "Choose folder and start". The browser keeps a folder handle in its own database
// (IndexedDB); the folder's files are never copied. Every call is safe to make anywhere: where the browser has no database
// (a private window) or cannot keep the handle, it quietly remembers nothing and the studio picks the folder again.

import type { DirEntryHandle } from '../../selection/localCopy'

const DB = 'wedmanage-live-folder'
const STORE = 'folders'
const KEEP_DAYS = 30
const DAY_MS = 86_400_000

/** The running totals shown on the Live tab: kept with the folder, so a reload carries on from the same numbers instead of starting again at 0. */
export interface LiveCounts {
  sent: number
  readTotal: number
  addedTotal: number
}

export interface StoredLive {
  projectId: string
  handle: DirEntryHandle
  /** The folder's name, for the button. */
  name: string
  /** True while it is being watched; false once the studio pressed Stop (so it is not started again by itself). */
  watching: boolean
  at: number
  /** The totals when last saved (older records have none). */
  counts?: LiveCounts
}

const TAB_KEY = 'wedmanage-live-tab'

/**
 * Which event THIS browser tab is watching. The tab itself keeps it (sessionStorage): a reload of the tab keeps it, a new tab,
 * a closed and reopened browser or another tab do not. The remembered folder above lives on in the browser for weeks, so on
 * its own it cannot tell "this tab was reloaded while watching" from "somebody watched that event last week": only this can.
 */
export const watchingInThisTab = {
  get(): string | null {
    try {
      return sessionStorage.getItem(TAB_KEY)
    } catch {
      return null
    }
  },
  set(projectId: string) {
    try {
      sessionStorage.setItem(TAB_KEY, projectId)
    } catch {
      // Not kept: a reload will not carry on, the studio starts again.
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(TAB_KEY)
    } catch {
      // Nothing to do.
    }
  },
}

let opened: Promise<IDBDatabase> | null = null
const open = () =>
  (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'projectId' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

async function store(mode: IDBTransactionMode) {
  return (await open()).transaction(STORE, mode).objectStore(STORE)
}

/** Remembers that this event's folder is being watched (and which folder), with the totals so far. */
export async function saveLive(projectId: string, handle: DirEntryHandle, counts?: LiveCounts): Promise<void> {
  try {
    if (typeof indexedDB === 'undefined') return
    const record: StoredLive = { projectId, handle, name: handle.name, watching: true, at: Date.now(), ...(counts ? { counts } : {}) }
    await done((await store('readwrite')).put(record))
    // Folders of events long gone are not kept.
    const old = (await store('readwrite')).openCursor()
    await new Promise<void>((resolve) => {
      old.onsuccess = () => {
        const cursor = old.result
        if (!cursor) return resolve()
        if ((cursor.value as StoredLive).at < Date.now() - KEEP_DAYS * DAY_MS) cursor.delete()
        cursor.continue()
      }
      old.onerror = () => resolve()
    })
  } catch {
    // Nothing remembered: the studio picks the folder again after a reload.
  }
}

/** What was being watched for this event before the page was reloaded, if it was still being watched. */
export async function loadLive(projectId: string): Promise<StoredLive | null> {
  try {
    if (typeof indexedDB === 'undefined') return null
    const record = (await done((await store('readonly')).get(projectId))) as StoredLive | undefined
    return record?.watching ? record : null
  } catch {
    return null
  }
}

/** The totals so far, kept with the folder. Nothing is written once watching was stopped, so Stop is never undone. */
export async function saveLiveCounts(projectId: string, counts: LiveCounts): Promise<void> {
  try {
    if (typeof indexedDB === 'undefined') return
    const record = (await done((await store('readonly')).get(projectId))) as StoredLive | undefined
    if (record?.watching) await done((await store('readwrite')).put({ ...record, counts }))
  } catch {
    // Nothing to do: the totals just start again from 0 after a reload.
  }
}

/** The studio stopped watching (or it ended with a message): it is not started again by itself. */
export async function markLiveStopped(projectId: string): Promise<void> {
  try {
    if (typeof indexedDB === 'undefined') return
    const record = (await done((await store('readonly')).get(projectId))) as StoredLive | undefined
    if (record?.watching) await done((await store('readwrite')).put({ ...record, watching: false }))
  } catch {
    // Nothing to do.
  }
}
