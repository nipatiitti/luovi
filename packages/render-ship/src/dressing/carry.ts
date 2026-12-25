import { nodeAtRest, type RigNode, type Sail, type ShipDefinition, type Spar } from '@luovi/core'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { item } from './curve.ts'
import { mirrored } from './pose.ts'
import type { Hand, RigState } from './solved.ts'

// What a spar carries with it, and the ship as a mirror image sees her: the two things everything that stands on the
// rig is placed by. They are the fitting stander's own rules, written here as it has them, so that a wire's point and a
// fitting at the same place on a spar stay together however the spar swings and bends.

/**
 * The ship as one hand of a record sees her. The written hand sees her as she is. The mirror image is the written
 * record stood in the ship's own mirror image and reflected back: there a rig name that ends Port stands for the
 * Starboard one, and every place is reflected in the centreplane.
 */
export interface World {
  readonly name: (id: string) => string
  readonly seen: (point: Vec3) => Vec3
}

const PORT = 'Port'
export const WORLDS: Readonly<Record<Hand, World>> = {
  [1]: { name: (id) => id, seen: (point) => point },
  [-1]: {
    name: (id) => (id.endsWith(PORT) ? `${id.slice(0, -PORT.length)}Starboard` : id),
    seen: mirrored,
  },
}

/** The rig's nodes, spars and sails by id: the base rig's and every sail set's, bent on or not. */
export interface RigIndex {
  readonly nodes: ReadonlyMap<string, RigNode>
  readonly spars: ReadonlyMap<string, Spar>
  readonly sails: ReadonlyMap<string, Sail>
}

export const rigIndexOf = (ship: ShipDefinition): RigIndex => {
  const parts = [ship.rig.base, ...Object.values(ship.rig.sailSets)]
  return {
    nodes: new Map(parts.flatMap((part) => part.nodes.map((node) => [node.id, node] as const))),
    spars: new Map(parts.flatMap((part) => part.spars.map((spar) => [spar.id, spar] as const))),
    sails: new Map(parts.flatMap((part) => part.sails.map((sail) => [sail.id, sail] as const))),
  }
}

/**
 * The spar that turns a rig node with it and the node's share of the way along it; undefined for a node the hull or
 * nothing carries. A node that slides between two places on one spar is turned by that spar too, and its share is the
 * middle of its travel, which only says where along a bent spar its turn is read.
 */
export const carrierOf = (
  rig: RigIndex,
  id: string,
  depth = 0,
): { readonly spar: string; readonly at: number } | undefined => {
  const node = rig.nodes.get(id)
  if (node === undefined || depth > rig.nodes.size) return undefined
  if (node.kind === 'spar') return { spar: node.spar, at: node.at }
  if (node.kind === 'slide') {
    const [from, to] = [carrierOf(rig, node.from, depth + 1), carrierOf(rig, node.to, depth + 1)]
    return from !== undefined && to?.spar === from.spar ? { spar: from.spar, at: (from.at + to.at) / 2 } : undefined
  }
  const tipOf = [...rig.spars.values()].find((spar) => spar.tip === id)
  return node.kind === 'free' && tipOf !== undefined ? { spar: tipOf.id, at: 1 } : undefined
}

/** The point of a spar's line at a share of its length, heel to tip, straight between the line's points. */
export const onLine = (line: readonly Vec3[], share: number): Vec3 => {
  const last = line.length - 1
  const span = Math.min(Math.floor(share * last), last - 1)
  const [from, to] = [item(line, span), item(line, span + 1)]
  return add(from, scale(sub(to, from), share * last - span))
}

/** The point of a line of points at a share of its length as it is laid, first point to last. */
export const atLength = (line: readonly Vec3[], share: number): Vec3 => {
  const spans = line.slice(1).map((to, k) => {
    const d = sub(to, item(line, k))
    return Math.hypot(d[0], d[1], d[2])
  })
  let left = share * spans.reduce((sum, span) => sum + span, 0)
  for (const [k, span] of spans.entries()) {
    // The last span takes what rounding leaves over, so a share of 1 is the last point.
    if (left <= span || k === spans.length - 1) {
      const [from, to] = [item(line, k), item(line, k + 1)]
      return add(from, scale(sub(to, from), span > 0 ? left / span : 0))
    }
    left -= span
  }
  return item(line, 0)
}

/** The least 1 + cosine a spar's turn is divided by. */
const TINY = 1e-9

const FORWARD: Vec3 = [1, 0, 0]

/** A spar's point this frame and how the spar has turned there since rest. */
export interface Carried {
  readonly at: Vec3
  readonly axis: Vec3
  readonly turn: (v: Vec3) => Vec3
}

/**
 * A spar's point at a share of its length and how the spar has turned there since rest: by the least turn that takes
 * its axis at rest to its axis now, so that what it carries swings and bends with it and never rolls about it, as the
 * rig carries a node's offset.
 */
export const carriedOn = (
  ship: ShipDefinition,
  rig: RigIndex,
  world: World,
  spar: string,
  share: number,
  by: string,
): { readonly restAxis: Vec3; readonly now: (state: RigState) => Carried } => {
  const found = rig.spars.get(spar)
  if (found === undefined) throw new Error(`Expected a spar for ${by}, got ${spar}`)
  const [heel, tip] = [nodeAtRest(ship, found.heel), nodeAtRest(ship, found.tip)]
  if (heel === undefined || tip === undefined) throw new Error(`Expected the spar ${spar} to have a place at rest`)
  const restAxis = normalize(sub(world.seen(tip), world.seen(heel)), FORWARD)
  return {
    restAxis,
    now: (state) => {
      const line = state.spar(spar)
      const last = line.length - 1
      const span = Math.min(Math.floor(share * last), last - 1)
      const axis = normalize(sub(world.seen(item(line, span + 1)), world.seen(item(line, span))), restAxis)
      const [about, cos] = [cross(restAxis, axis), dot(restAxis, axis)]
      return {
        at: world.seen(onLine(line, share)),
        axis,
        // Rodrigues' turn about restAxis x axis. A spar laid back along itself has no least turn; the bound keeps
        // what it carries finite there, as the rig's own step does.
        turn: (v) => add(add(scale(v, cos), cross(about, v)), scale(about, dot(about, v) / Math.max(1 + cos, TINY))),
      }
    },
  }
}
