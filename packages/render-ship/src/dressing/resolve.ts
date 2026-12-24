import { type Dressing, nodeAtRest as restOf, type ShipDefinition } from '@luovi/core'
import type { Vec3 } from '../mesh.ts'
import { item, mix, type P2 } from './curve.ts'

// What a dressing names of its ship, resolved once at load: a rig node's place with the rig at rest, and the hull's
// curves as lines a section can be read off at its x.

type Coordinate = number | { readonly node: string; readonly axis: 'x' | 'y' | 'z'; readonly plus: number }

/** The ship as a dressing's parts read her. */
export interface Frame {
  /** A coordinate as written: a number, or a rig node's own with the rig at rest. */
  readonly coordinate: (written: Coordinate) => number
  /** [y, z] of a hull curve at body x. */
  readonly curveAt: (curve: 'hull.sheer' | 'hull.deckCentreline', x: number) => P2
  /** Body x of every point of the hull curves a section can lie on, so that a loft along them breaks where they do. */
  readonly knots: (curve: 'hull.sheer' | 'hull.deckCentreline') => readonly number[]
  /** A hull curve as the line it is drawn: the sheer to port, the others on the centreplane. Empty where not given. */
  readonly line: (curve: 'hull.sheer' | 'hull.deckCentreline' | 'hull.stem' | 'hull.transom') => readonly Vec3[]
}

const AXES = { x: 0, y: 1, z: 2 } as const

/**
 * A node a dressing may name where it stands with every control at rest and every spar straight, as core places it: a
 * node of the base rig, or a hull node of a sail set, which stands where it is whether the set is bent on or not.
 */
const nodeAtRest = (ship: ShipDefinition, id: string): Vec3 => {
  const place = restOf(ship, id)
  if (place === undefined) throw new Error(`Expected a node of the base rig or of a sail set, got ${id}`)
  return place
}

/** The value at x of a line given as points of rising x, straight between them and held level beyond its ends. */
const readAt = (line: readonly (readonly [number, P2])[], x: number): P2 => {
  const next = line.findIndex(([knot]) => knot >= x)
  if (next <= 0) return item(line, next < 0 ? line.length - 1 : 0)[1]
  const [[x0, before], [x1, after]] = [item(line, next - 1), item(line, next)]
  return mix(before, after, x1 > x0 ? (x - x0) / (x1 - x0) : 0)
}

export const frameOf = (dressing: Dressing, ship: ShipDefinition): Frame => {
  // The top of the hull's side at each station, aft first: the hull is drawn straight between them.
  const sheer = ship.hull.stations
    .map((station): readonly [number, P2] => [station.x, item(station.outline, station.outline.length - 1)])
    .reverse()
  const crown = (dressing.hull.deckCentreline?.points ?? []).map(([x, z]): readonly [number, P2] => [x, [0, z]])
  const lines = { 'hull.sheer': sheer, 'hull.deckCentreline': crown }
  return {
    coordinate: (written) =>
      typeof written === 'number' ? written : nodeAtRest(ship, written.node)[AXES[written.axis]] + written.plus,
    curveAt: (curve, x) => readAt(lines[curve], x),
    knots: (curve) => lines[curve].map(([x]) => x),
    line: (curve) => {
      if (curve === 'hull.sheer' || curve === 'hull.deckCentreline') {
        return lines[curve].map(([x, [y, z]]): Vec3 => [x, y, z])
      }
      const { stem, transom } = dressing.hull
      const profile = curve === 'hull.stem' ? stem?.points : transom === undefined ? [] : [transom.bottom, transom.top]
      return (profile ?? []).map(([x, z]): Vec3 => [x, 0, z])
    },
  }
}
