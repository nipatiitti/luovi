import { ownEntry } from './parse.ts'
import type { Line, RigNode, RigPart } from './rig.ts'
import type { Vec3 } from './scenario.ts'
import type { ShipDefinition } from './ship.ts'

// What a dressing reads of its ship's rig, all of it with the rig at rest: which node a record may name, where a node
// stands, which body carries it and how far apart a line's ends can ever be. Nothing here steps the rig.

/** The base rig, and with it the one sail set a record is rigged with. */
export const rigParts = (ship: ShipDefinition, sailSet: string | undefined): readonly RigPart[] => {
  const set = sailSet === undefined ? undefined : ownEntry(ship.rig.sailSets, sailSet)
  return set === undefined ? [ship.rig.base] : [ship.rig.base, set]
}

export const rigNode = (parts: readonly RigPart[], id: string): RigNode | undefined =>
  parts.flatMap((part) => part.nodes).find((node) => node.id === id)

const samePlace = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

/**
 * Why a record may not name this node, or undefined when it may. A node of the base rig and a node of the record's own
 * sail set are always there to name. A hull node of any other sail set is fixed in the body frame whether its set is
 * bent on or not, so it is a place like any other, as long as every set that has it puts it in one place.
 */
export const nodeFault = (ship: ShipDefinition, id: string, sailSet?: string): string | undefined => {
  if (rigNode(rigParts(ship, sailSet), id) !== undefined) return undefined
  const fixed = Object.entries(ship.rig.sailSets).flatMap(([set, part]) =>
    part.nodes.flatMap((node) => (node.id === id && node.kind === 'hull' ? [{ set, position: node.position }] : [])),
  )
  const [first] = fixed
  if (first === undefined) {
    const own = sailSet === undefined ? '' : `, a node of the sail set ${sailSet}`
    return `Expected a node of the base rig${own} or a hull node of a sail set, got ${id}`
  }
  const other = fixed.find((found) => !samePlace(found.position, first.position))
  return other === undefined
    ? undefined
    : `Expected one place for the hull node ${id}, got one in the sail set ${first.set} and another in ${other.set}`
}

const along = (from: Vec3, to: Vec3, t: number): Vec3 => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
  from[2] + (to[2] - from[2]) * t,
]

export const distance = (a: Vec3, b: Vec3): number => {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/** A node within these rig parts where it stands at rest; undefined when a name it leans on is not among them. */
const placeAtRest = (parts: readonly RigPart[], id: string, depth: number): Vec3 | undefined => {
  const node = rigNode(parts, id)
  // A ring of nodes that each stand on the next has no place; the count of nodes bounds any honest chain.
  if (node === undefined || depth > parts.reduce((count, part) => count + part.nodes.length, 0)) return undefined
  if (node.kind === 'hull' || node.kind === 'free') return node.position
  if (node.kind === 'slide') {
    const rest = parts.flatMap((part) => part.controls).find((control) => control.id === node.control)?.rest ?? 0
    const from = placeAtRest(parts, node.from, depth + 1)
    const to = placeAtRest(parts, node.to, depth + 1)
    return from === undefined || to === undefined ? undefined : along(from, to, rest)
  }
  const spar = parts.flatMap((part) => part.spars).find((candidate) => candidate.id === node.spar)
  const heel = spar === undefined ? undefined : placeAtRest(parts, spar.heel, depth + 1)
  const tip = spar === undefined ? undefined : placeAtRest(parts, spar.tip, depth + 1)
  if (heel === undefined || tip === undefined) return undefined
  const on = along(heel, tip, node.at)
  const [dx, dy, dz] = node.offset ?? [0, 0, 0]
  return [on[0] + dx, on[1] + dy, on[2] + dz]
}

/** A node among these rig parts where it stands with every control at rest and every spar straight. */
export const nodeAtRestIn = (parts: readonly RigPart[], id: string): Vec3 | undefined => placeAtRest(parts, id, 0)

/**
 * A node of the base rig, or of the first sail set that has it, where it stands with every control at rest and every
 * spar straight, as the rig contract places it: a hull node and a free node where they are written, a spar node its
 * share of the way from heel to tip and its offset on from there, a slide node its control's rest between its two
 * ends. Undefined for a node no rig part has.
 */
export const nodeAtRest = (ship: ShipDefinition, id: string): Vec3 | undefined => {
  const { base, sailSets } = ship.rig
  if (rigNode([base], id) !== undefined) return nodeAtRestIn([base], id)
  const set = Object.values(sailSets).find((part) => rigNode([part], id) !== undefined)
  return set === undefined ? undefined : nodeAtRestIn([base, set], id)
}

/** The body that carries a spar: the hull when both its ends are fixed to it, else the spar itself. */
export const sparBody = (parts: readonly RigPart[], id: string): string => {
  const spar = parts.flatMap((part) => part.spars).find((candidate) => candidate.id === id)
  const fixed = spar !== undefined && [spar.heel, spar.tip].every((end) => nodeBody(parts, end) === 'hull')
  return fixed ? 'hull' : `spar:${id}`
}

/**
 * The body that carries a node, so that two things on one body are known never to move against each other: the hull,
 * a spar that swings, or the node itself where it slides or flies free. The free tip of a spar is on that spar.
 */
export const nodeBody = (parts: readonly RigPart[], id: string): string => {
  const node = rigNode(parts, id)
  if (node === undefined || node.kind === 'hull') return 'hull'
  if (node.kind === 'spar') return sparBody(parts, node.spar)
  const tipOf = parts.flatMap((part) => part.spars).find((spar) => spar.tip === id)
  return node.kind === 'free' && tipOf !== undefined ? `spar:${tipOf.id}` : `node:${id}`
}

/** A point fixed to the hull and how far from it a node can ever stand. */
interface Tether {
  readonly at: Vec3
  readonly slack: number
}

/**
 * A spar is rigid along its length, so a node on it is never further from the spar's heel than its share of the spar
 * and its own offset, however the spar swings or bends. A node that slides or flies free has no such bound.
 */
const tether = (parts: readonly RigPart[], id: string, depth: number): Tether | undefined => {
  const node = rigNode(parts, id)
  if (node === undefined || depth > parts.reduce((count, part) => count + part.nodes.length, 0)) return undefined
  if (node.kind === 'hull') return { at: node.position, slack: 0 }
  if (node.kind !== 'spar') return undefined
  const spar = parts.flatMap((part) => part.spars).find((candidate) => candidate.id === node.spar)
  const heel = spar === undefined ? undefined : nodeAtRestIn(parts, spar.heel)
  const tip = spar === undefined ? undefined : nodeAtRestIn(parts, spar.tip)
  const held = spar === undefined ? undefined : tether(parts, spar.heel, depth + 1)
  if (heel === undefined || tip === undefined || held === undefined) return undefined
  return {
    at: held.at,
    slack: held.slack + node.at * distance(heel, tip) + distance([0, 0, 0], node.offset ?? [0, 0, 0]),
  }
}

/**
 * m, the most a line's path can ever measure from its first node to its last, by the triangle rule through the heels
 * of the spars its nodes are on: the H-boat's vang cannot span more than the 0.80 m of boom and the 0.55 m of mast
 * between its ends, whatever its control lets out. Infinity where an end slides or flies free.
 */
export const lineReach = (parts: readonly RigPart[], line: Line): number =>
  line.path.slice(1).reduce((sum, id, i) => {
    const from = tether(parts, line.path[i] ?? id, 0)
    const to = tether(parts, id, 0)
    return from === undefined || to === undefined ? Infinity : sum + distance(from.at, to.at) + from.slack + to.slack
  }, 0)
