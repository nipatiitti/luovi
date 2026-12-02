// One ship's bake on a worker thread: cli.ts starts one per ship, as many at once as the machine has cores, because
// the wave drag table takes most of a ship's bake and the ships do not depend on one another. Takes the ship's id as
// its worker data and posts back the baked module's text, or the reason the bake failed.

import { parentPort, workerData } from 'node:worker_threads'
import { standardAir, standardGravity } from '@luovi/data'
import { bakeShip } from './bake.ts'
import { bakedModule } from './serialise.ts'
import { authoredUrl } from './ships.ts'

/** What a worker posts: the baked module's text, or the reason its ship failed. */
export type WorkerReply = { readonly text: string } | { readonly error: string }

/** The authored module's `ship` export, unparsed. */
const authoredShip = async (id: string): Promise<unknown> => {
  const module: unknown = await import(authoredUrl(id).href)
  return typeof module === 'object' && module !== null && 'ship' in module ? module.ship : undefined
}

const bake = async (id: unknown): Promise<WorkerReply> => {
  if (typeof id !== 'string') return { error: 'Expected a ship id as the worker data' }
  try {
    const constants = { gravity: standardGravity.value, airDensity: standardAir.density.value }
    return { text: bakedModule(bakeShip(id, await authoredShip(id), constants)) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

parentPort?.postMessage(await bake(workerData))
