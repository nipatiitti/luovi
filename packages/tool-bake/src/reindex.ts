// node packages/tool-bake/src/reindex.ts [--check]
// The first step of pnpm bake and pnpm bake:check, run from source before the compile (ADR 0009). The ships index
// imports every baked module and the bake compiles the data package that holds it, so an index naming a ship whose
// directory or baked module is gone would stop the compile before the bake could rewrite the index. Without --check
// this removes each baked module that has no authored source beside it and writes the index of the ships that have
// both, which compiles; the bake then writes every ship and the whole index. With --check it writes nothing and fails
// naming each baked module missing beside an authored source, each one with no authored source, and the index when it
// is not the one the bake writes. Exits 0 when done or consistent, 1 when --check finds something, 2 on a usage error.

import { rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { shipsIndex } from './serialise.ts'
import { bakedIds, bakedUrl, current, INDEX, shipIds } from './ships.ts'

const main = async (args: readonly string[]): Promise<number> => {
  const check = args.includes('--check')
  if (args.some((arg) => arg !== '--check')) {
    console.error('usage: node packages/tool-bake/src/reindex.ts [--check]')
    return 2
  }
  const ids = await shipIds()
  const baked = await bakedIds()
  const missing = ids.filter((id) => !baked.includes(id))
  const orphans = baked.filter((id) => !ids.includes(id))
  const index = await current(INDEX)

  if (check) {
    for (const id of missing) console.error(`missing: ${fileURLToPath(bakedUrl(id))}`)
    for (const id of orphans) console.error(`stale, no authored source: ${fileURLToPath(bakedUrl(id))}`)
    const stale = index !== shipsIndex(ids)
    if (stale) console.error(`stale, the bake would change it: ${fileURLToPath(INDEX)}`)
    const failed = missing.length > 0 || orphans.length > 0 || stale
    if (failed) console.error('bake:check: the baked files do not match the authored ships; run pnpm bake')
    return failed ? 1 : 0
  }

  for (const id of orphans) {
    await rm(bakedUrl(id))
    console.log(`removed ${fileURLToPath(bakedUrl(id))}, which has no authored source`)
  }
  const compiles = shipsIndex(ids.filter((id) => baked.includes(id)))
  if (index !== compiles) {
    await writeFile(INDEX, compiles)
    console.log(`wrote ${fileURLToPath(INDEX)} for the ships already baked`)
  }
  return 0
}

process.exitCode = await main(process.argv.slice(2))
