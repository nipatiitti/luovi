// What is aboard a ship, counted from her definition alone (ADR 0016, Mass): her load condition's mass items and every
// part of the rig she has bent on, whatever share of it the world puts in the rigid body and whatever share the rig
// carries. Each benchmark that counts the weight aboard counts it here.

import type { RigDefinition, ShipDefinition } from '@luovi/core'
import { sqrt } from '@luovi/core/math'

/** m: the distance between two of the rig's nodes as it stands at rest. */
export type Span = (from: string, to: string) => number

/** kg, by where the definition holds it. */
export interface Aboard {
  /** The load condition's mass items. */
  readonly items: number
  /** The rig's spars, whole, both the share fixed to the hull and the share the rig carries. */
  readonly spars: number
  /**
   * The rest of the rig: its free nodes (sail corners and blocks), the free edges and each sail's cloth over its cut, the
   * girth and roach of each station joined by straight lines, times its height (the mean of its two edges from corner to
   * corner at rest).
   */
  readonly sails: number
}

/** The span between nodes of `nodeIds`, whose positions are `positions` in that order, three to a node. */
export const spanAmong =
  (nodeIds: readonly string[], positions: Float64Array): Span =>
  (from, to) => {
    const a = 3 * nodeIds.indexOf(from)
    const b = 3 * nodeIds.indexOf(to)
    const dx = (positions[a] ?? 0) - (positions[b] ?? 0)
    const dy = (positions[a + 1] ?? 0) - (positions[b + 1] ?? 0)
    const dz = (positions[a + 2] ?? 0) - (positions[b + 2] ?? 0)
    return sqrt(dx * dx + dy * dy + dz * dz)
  }

export const aboard = (ship: ShipDefinition, loadCondition: string, rig: RigDefinition, span: Span): Aboard => {
  const items = (ship.loadConditions[loadCondition]?.items ?? []).reduce(
    (sum, id) => sum + (ship.massItems.find((item) => item.id === id)?.mass ?? 0),
    0,
  )
  const spars = rig.spars.reduce((sum, spar) => sum + spar.mass.value, 0)
  const free = rig.nodes.reduce((sum, node) => sum + (node.kind === 'free' ? node.mass.value : 0), 0)
  const sails = rig.sails.reduce((sum, sail) => {
    const edges = [sail.edgeA, sail.edgeB].reduce(
      (total, edge) => total + (edge.attach === 'free' ? edge.linearMass.value * edge.length : 0),
      0,
    )
    const cut = [...sail.girths].sort((p, q) => p.at - q.at)
    let girthOverHeight = 0
    for (let i = 1; i < cut.length; i += 1) {
      const low = cut[i - 1]
      const high = cut[i]
      if (low !== undefined && high !== undefined) {
        girthOverHeight += (high.at - low.at) * 0.5 * (low.length + low.roach + high.length + high.roach)
      }
    }
    const { a0, a1, b0, b1 } = sail.corners
    const height = 0.5 * (span(a0, a1) + span(b0, b1))
    return sum + edges + sail.cloth.arealMass.value * girthOverHeight * height
  }, 0)
  return { items, spars, sails: free + sails }
}
