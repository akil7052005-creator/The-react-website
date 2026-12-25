// Run after the web build on Vercel (see vercel.json). Every deploy renames the page files (their names carry a hash of
// their contents, and nearly all of them import the main file, which changes each time), and a site only keeps the files
// of its newest version. A tab left open across a deploy then fails to open its next page and has to reload itself.
//
// This copies the page files of the last few live versions into the new build, so such a tab keeps working until it is
// reloaded or closed. It only ever adds files: the new version's own files and index.html are untouched, and a file with
// the same name has the same contents (the name is a hash of them). If anything here fails the deploy goes ahead as it
// would have without it (nothing is carried), so it can never stop a deploy.
//
//   node apps/web/scripts/keep-old-assets.mjs <dist folder>        (the live site is read from KEEP_ASSETS_FROM)

import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** How many earlier versions' files are kept (a tab left open across this many deploys still works). */
export const KEEP_VERSIONS = 6
export const MANIFEST_FILE = 'asset-manifest.json'
const SAFE_NAME = /^assets\/[A-Za-z0-9._-]+\.(?:js|css|woff2?|jpe?g|png|webp|svg|gif|avif|ico|json|wasm|map)$/
const MAX_FILES = 1500
const TIMEOUT_MS = 20_000

/** The asset file names (assets/…) written in a page, a script or a stylesheet. */
export function findAssetNames(text) {
  const names = new Set()
  for (const m of text.matchAll(/(?:(?<![\w.])\.\/|\/assets\/|assets\/)([A-Za-z0-9._-]+\.(?:js|css|woff2?|jpe?g|png|webp|svg|gif|avif))/g)) {
    names.add(`assets/${m[1]}`)
  }
  return [...names].filter((n) => SAFE_NAME.test(n))
}

/** A manifest read from the live site, or null when it is missing or not shaped like one. */
export function readManifest(value) {
  if (!value || typeof value !== 'object') return null
  const { files, older } = value
  const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === 'string')
  if (!strings(files) || !Array.isArray(older) || !older.every(strings)) return null
  return { files: files.filter((n) => SAFE_NAME.test(n)), older: older.map((g) => g.filter((n) => SAFE_NAME.test(n))) }
}

/**
 * The earlier versions to keep: the live site's own files first, then the ones it kept, newest first, each file listed
 * once (in the newest version that has it) and never one the new build already has.
 */
export function planCarry(currentFiles, live, keep = KEEP_VERSIONS) {
  const seen = new Set(currentFiles)
  const older = []
  for (const generation of live ? [live.files, ...live.older] : []) {
    if (older.length >= keep) break
    const files = generation.filter((n) => !seen.has(n))
    files.forEach((n) => seen.add(n))
    older.push(files)
  }
  return older
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'wedmanage-build' } })
  const type = res.headers.get('content-type') ?? ''
  // A missing file on the live site is answered with the site's home page: never keep that as a script.
  if (!res.ok || /text\/html/i.test(type)) return null
  return res
}

/** The live version's files, from the manifest an earlier build wrote; or, the first time, by reading its pages. */
async function readLive(source) {
  try {
    const res = await get(`${source}/${MANIFEST_FILE}`)
    const manifest = res && readManifest(await res.json())
    if (manifest) return manifest
  } catch {
    // fall through to reading the site itself
  }
  try {
    const home = await fetch(`${source}/`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'wedmanage-build' } })
    const found = new Set(findAssetNames(await home.text()))
    const queue = [...found]
    while (queue.length && found.size < MAX_FILES) {
      const name = queue.shift()
      if (!/\.(js|css)$/.test(name)) continue
      const res = await get(`${source}/${name}`).catch(() => null)
      if (!res) {
        found.delete(name)
        continue
      }
      for (const n of findAssetNames(await res.text())) {
        if (!found.has(n)) {
          found.add(n)
          queue.push(n)
        }
      }
    }
    return found.size ? { files: [...found], older: [] } : null
  } catch {
    return null
  }
}

/** Adds the earlier versions' files to the built folder and writes asset-manifest.json. Returns how many files it added. */
export async function keepOldAssets(distFolder, from) {
  const dist = path.resolve(distFolder)
  const source = from.replace(/\/+$/, '')
  const current = (await readdir(path.join(dist, 'assets'))).map((n) => `assets/${n}`)

  const live = await readLive(source)
  const planned = planCarry(current, live)
  const kept = []
  let added = 0
  for (const generation of planned) {
    const present = []
    for (let i = 0; i < generation.length; i += 8) {
      await Promise.all(
        generation.slice(i, i + 8).map(async (name) => {
          const target = path.join(dist, name)
          try {
            if (!existsSync(target)) {
              const res = await get(`${source}/${name}`)
              if (!res) return
              await mkdir(path.dirname(target), { recursive: true })
              await writeFile(target, Buffer.from(await res.arrayBuffer()))
              added++
            }
            present.push(name)
          } catch {
            // a file that can't be fetched is simply not kept
          }
        }),
      )
    }
    if (present.length) kept.push(present.sort())
  }
  await writeFile(path.join(dist, MANIFEST_FILE), JSON.stringify({ files: current.sort(), older: kept }))
  console.log(`keep-old-assets: ${live ? 'read the live version' : 'no live version found'}, kept ${kept.length} earlier version(s), ${added} file(s) added`)
  return added
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  keepOldAssets(process.argv[2] ?? 'dist', process.env.KEEP_ASSETS_FROM ?? 'https://www.wedmanage.com').catch((e) => console.log(`keep-old-assets: skipped (${e instanceof Error ? e.message : e})`))
}

