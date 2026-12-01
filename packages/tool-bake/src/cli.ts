// pnpm bake [--check]
// Bakes every ship with an authored source, packages/data/src/ships/<id>/authored/ship.ts, in directory-name order,
// into packages/data/src/ships/<id>/baked.ts, and writes the ships index beside them (ADR 0009). With --check it writes
// nothing and fails listing every file a bake would change. Exits 0 when done or unchanged, 1 when a ship fails to bake
// or a file would change, 2 on a usage error. Nothing is written unless every ship bakes. It runs after reindex.ts and
// the compile, so the index it starts from names only ships that are baked.

import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { standardAir, standardGravity } from '@luovi/data'
import { bakeShip } from './bake.ts'
import { bakedModule, shipsIndex } from './serialise.ts'
import { authoredUrl, bakedUrl, current, INDEX, shipIds } from './ships.ts'

/** The authored module's `ship` export, unparsed. */
const authoredShip = async (id: string): Promise<unknown> => {
  const module: unknown = await import(authoredUrl(id).href)
  return typeof module === 'object' && module !== null && 'ship' in module ? module.ship : undefined
}

const main = async (args: readonly string[]): Promise<number> => {
  const check = args.includes('--check')
  if (args.some((arg) => arg !== '--check')) {
    console.error('usage: pnpm bake [--check]')
    return 2
  }
  const constants = { gravity: standardGravity.value, airDensity: standardAir.density.value }
  const ids = await shipIds()
  const files: { url: URL; text: string }[] = []
  let failed = false
  for (const id of ids) {
    try {
      const definition = bakeShip(id, await authoredShip(id), constants)
      files.push({ url: bakedUrl(id), text: bakedModule(definition) })
    } catch (error) {
      failed = true
      console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (failed) return 1
  files.push({ url: INDEX, text: shipsIndex(ids) })

  const changed: { url: URL; text: string }[] = []
  for (const file of files) if ((await current(file.url)) !== file.text) changed.push(file)
  if (check) {
    for (const file of changed) console.error(`would change: ${fileURLToPath(file.url)}`)
    if (changed.length === 0) console.log(`bake:check: ${String(ids.length)} ships and the index unchanged`)
    return changed.length === 0 ? 0 : 1
  }
  for (const file of changed) {
    await writeFile(file.url, file.text)
    console.log(`wrote ${fileURLToPath(file.url)}`)
  }
  console.log(`bake: ${String(ids.length)} ships, ${String(changed.length)} files written`)
  return 0
}

process.exitCode = await main(process.argv.slice(2))
