// pnpm bake [--check]
// Bakes every ship with an authored source, packages/data/src/ships/<id>/authored/ship.ts, in directory-name order,
// into packages/data/src/ships/<id>/baked.ts, and writes the ships index beside them (ADR 0009). With --check it writes
// nothing and fails listing every file a bake would change. Exits 0 when done or unchanged, 1 when a ship fails to bake
// or a file would change, 2 on a usage error. Nothing is written unless every ship bakes. It runs after reindex.ts and
// the compile, so the index it starts from names only ships that are baked. Ships bake side by side on worker threads
// (worker.ts); what is written does not depend on the order they finish in.
//
// The compile before it is tsc -b --noCheck, emit without type checking: the bake's own code runs on the data package,
// whose baked files it is about to rewrite, and a contract change leaves those files not type-checking against the
// new contract until it has. They are data, and running them needs no types, so the bake runs from any committed
// state of them, and --check names the stale ones in words. pnpm check type-checks everything, the bake's code too.

import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { min } from '@luovi/core/math'
import { shipsIndex } from './serialise.ts'
import { bakedUrl, current, INDEX, shipIds } from './ships.ts'
import type { WorkerReply } from './worker.ts'

/** The worker beside this module, as built (.js) or as run from source (.ts). */
const WORKER = new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url)

/** One ship baked on its own thread. */
const bakeOnThread = async (id: string): Promise<WorkerReply> => {
  const worker = new Worker(WORKER, { workerData: id })
  const posted: unknown[] = await once(worker, 'message')
  const reply = posted[0]
  await worker.terminate()
  if (typeof reply === 'object' && reply !== null) {
    if ('text' in reply && typeof reply.text === 'string') return { text: reply.text }
    if ('error' in reply && typeof reply.error === 'string') return { error: reply.error }
  }
  return { error: 'Expected a baked module or a reason from the worker' }
}

/** Every ship's reply in the order of `ids`, at most one thread a core at a time. */
const bakeAll = async (ids: readonly string[]): Promise<WorkerReply[]> => {
  const replies: WorkerReply[] = []
  let next = 0
  const lane = async (): Promise<void> => {
    for (let i = next++; i < ids.length; i = next++) replies[i] = await bakeOnThread(ids[i] ?? '')
  }
  await Promise.all(Array.from({ length: min(ids.length, availableParallelism()) }, lane))
  return replies
}

const main = async (args: readonly string[]): Promise<number> => {
  const check = args.includes('--check')
  if (args.some((arg) => arg !== '--check')) {
    console.error('usage: pnpm bake [--check]')
    return 2
  }
  const ids = await shipIds()
  const replies = await bakeAll(ids)
  const files: { url: URL; text: string }[] = []
  let failed = false
  for (const [i, id] of ids.entries()) {
    const reply = replies[i]
    if (reply !== undefined && 'text' in reply) {
      files.push({ url: bakedUrl(id), text: reply.text })
      continue
    }
    failed = true
    console.error(`${id}: ${reply?.error ?? 'not baked'}`)
  }
  if (failed) return 1
  files.push({ url: INDEX, text: shipsIndex(ids) })

  const changed: { url: URL; text: string }[] = []
  for (const file of files) if ((await current(file.url)) !== file.text) changed.push(file)
  if (check) {
    if (changed.length === 0) {
      console.log(`bake:check: ${String(ids.length)} ships and the index unchanged`)
      return 0
    }
    for (const file of changed) console.error(`stale, the bake would change it: ${fileURLToPath(file.url)}`)
    console.error(`bake:check: ${String(changed.length)} baked files are stale; run pnpm bake`)
    return 1
  }
  for (const file of changed) {
    await writeFile(file.url, file.text)
    console.log(`wrote ${fileURLToPath(file.url)}`)
  }
  console.log(`bake: ${String(ids.length)} ships, ${String(changed.length)} files written`)
  return 0
}

process.exitCode = await main(process.argv.slice(2))
