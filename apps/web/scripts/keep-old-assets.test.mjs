import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findAssetNames, keepOldAssets, planCarry, readManifest } from './keep-old-assets.mjs'

describe('findAssetNames', () => {
  it('finds the files a page, a script or a stylesheet asks for, once each, and nothing unsafe', () => {
    const text = `<script src="/assets/index-AAA.js"></script><link href="/assets/index-BBB.css">
      import{a as e}from"./ui-CCC.js";const m=["assets/Expenses-DDD.js","assets/ui-CCC.js"];url(/assets/font-EEE.woff2)
      import("./../secret.js") "assets/../etc/passwd.js" ./evil/x.js`
    expect(findAssetNames(text).sort()).toEqual(['assets/Expenses-DDD.js', 'assets/font-EEE.woff2', 'assets/index-AAA.js', 'assets/index-BBB.css', 'assets/ui-CCC.js'])
  })
})

describe('readManifest', () => {
  it('accepts the shape the script writes and refuses anything else', () => {
    expect(readManifest({ files: ['assets/a.js'], older: [['assets/b.js']] })).toEqual({ files: ['assets/a.js'], older: [['assets/b.js']] })
    expect(readManifest({ files: ['assets/a.js', '../x.js', 'assets/../x.js'], older: [] })).toEqual({ files: ['assets/a.js'], older: [] })
    expect(readManifest(null)).toBeNull()
    expect(readManifest('<!doctype html>')).toBeNull()
    expect(readManifest({ files: 'a', older: [] })).toBeNull()
    expect(readManifest({ files: [], older: [1] })).toBeNull()
  })
})

describe('planCarry', () => {
  const live = { files: ['assets/new.js', 'assets/same.js'], older: [['assets/old1.js'], ['assets/old2.js'], ['assets/old3.js']] }

  it('keeps the live version and the ones it kept, newest first, without what the new build already has', () => {
    expect(planCarry(['assets/same.js', 'assets/fresh.js'], live)).toEqual([['assets/new.js'], ['assets/old1.js'], ['assets/old2.js'], ['assets/old3.js']])
  })
  it('keeps only as many earlier versions as asked', () => {
    expect(planCarry([], live, 2)).toEqual([['assets/new.js', 'assets/same.js'], ['assets/old1.js']])
  })
  it('lists a file once, in the newest version that has it', () => {
    expect(planCarry([], { files: ['assets/a.js'], older: [['assets/a.js', 'assets/b.js']] })).toEqual([['assets/a.js'], ['assets/b.js']])
  })
  it('has nothing to keep when there is no live version', () => {
    expect(planCarry(['assets/a.js'], null)).toEqual([])
  })
})

describe('keepOldAssets (against a pretend live site)', () => {
  const dirs = []
  const servers = []
  afterEach(async () => {
    servers.splice(0).forEach((s) => s.close())
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
  })

  const HOME = '<!doctype html><title>home</title>'
  async function folder(files) {
    const dir = await mkdtemp(path.join(tmpdir(), 'keep-assets-'))
    dirs.push(dir)
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true })
      await writeFile(path.join(dir, name), text)
    }
    return dir
  }
  // Answers like the live site: a file it has, or (for anything else) the home page with 200.
  async function live(files) {
    const server = createServer((req, res) => {
      const name = decodeURIComponent((req.url ?? '/').slice(1))
      if (name in files) {
        res.setHeader('content-type', name.endsWith('.json') ? 'application/json' : name.endsWith('.css') ? 'text/css' : 'application/javascript')
        res.end(files[name])
      } else {
        res.setHeader('content-type', 'text/html')
        res.end(HOME)
      }
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    servers.push(server)
    return `http://127.0.0.1:${server.address().port}`
  }

  it('the first time (no manifest yet) reads the live version from its pages and keeps its files', async () => {
    const dist = await folder({ 'assets/index-NEW.js': 'new', 'index.html': '<script src="/assets/index-NEW.js">' })
    // The pretend live home page names its entry file; each file names the next ones.
    const source = await live({
      '': '<script src="/assets/index-OLD.js"></script>',
      'assets/index-OLD.js': 'import("./Expenses-OLD.js");import"./ui-OLD.js"',
      'assets/Expenses-OLD.js': 'import{a}from"./ui-OLD.js"',
      'assets/ui-OLD.js': 'export const a=1',
    })
    await keepOldAssets(dist, source)
    for (const n of ['index-OLD.js', 'Expenses-OLD.js', 'ui-OLD.js']) expect(existsSync(path.join(dist, 'assets', n))).toBe(true)
    expect(await readFile(path.join(dist, 'assets/index-NEW.js'), 'utf8')).toBe('new')
    const manifest = JSON.parse(await readFile(path.join(dist, 'asset-manifest.json'), 'utf8'))
    expect(manifest.files).toEqual(['assets/index-NEW.js'])
    expect(manifest.older).toEqual([['assets/Expenses-OLD.js', 'assets/index-OLD.js', 'assets/ui-OLD.js']])
  })

  it('after that it follows the manifest, keeps the versions before it and never overwrites the new build', async () => {
    const source = await live({
      'asset-manifest.json': JSON.stringify({ files: ['assets/a-V2.js', 'assets/shared.js'], older: [['assets/a-V1.js']] }),
      'assets/a-V2.js': 'v2',
      'assets/a-V1.js': 'v1',
      'assets/shared.js': 'OLD COPY',
    })
    const dist = await folder({ 'assets/a-V3.js': 'v3', 'assets/shared.js': 'new copy' })
    await keepOldAssets(dist, source)
    expect(await readFile(path.join(dist, 'assets/a-V2.js'), 'utf8')).toBe('v2')
    expect(await readFile(path.join(dist, 'assets/a-V1.js'), 'utf8')).toBe('v1')
    expect(await readFile(path.join(dist, 'assets/shared.js'), 'utf8')).toBe('new copy')
    const manifest = JSON.parse(await readFile(path.join(dist, 'asset-manifest.json'), 'utf8'))
    expect(manifest).toEqual({ files: ['assets/a-V3.js', 'assets/shared.js'], older: [['assets/a-V2.js'], ['assets/a-V1.js']] })
  })

  it('never keeps the live home page in place of a file it could not get, and leaves it out of the manifest', async () => {
    const source = await live({ 'asset-manifest.json': JSON.stringify({ files: ['assets/gone-V1.js', 'assets/here-V1.js'], older: [] }), 'assets/here-V1.js': 'here' })
    const dist = await folder({ 'assets/a.js': 'a' })
    await keepOldAssets(dist, source)
    expect(existsSync(path.join(dist, 'assets/gone-V1.js'))).toBe(false)
    expect(JSON.parse(await readFile(path.join(dist, 'asset-manifest.json'), 'utf8')).older).toEqual([['assets/here-V1.js']])
  })

  it('still builds when the live site cannot be reached', async () => {
    const dist = await folder({ 'assets/a.js': 'a' })
    await keepOldAssets(dist, 'http://127.0.0.1:9')
    expect(JSON.parse(await readFile(path.join(dist, 'asset-manifest.json'), 'utf8'))).toEqual({ files: ['assets/a.js'], older: [] })
  })
})
