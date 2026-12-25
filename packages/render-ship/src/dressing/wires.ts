import type { Dressing, DressingWire, ShipDefinition } from '@luovi/core'
import type { Albedo } from '../colour.ts'
import { add, cross, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import type { RopeStyle } from '../ropes.ts'
import { carriedOn, carrierOf, onLine, rigIndexOf, type World, WORLDS } from './carry.ts'
import { item } from './curve.ts'
import { laid, mirrored, reflected } from './pose.ts'
import { frameOf } from './resolve.ts'
import type { Hand, Pose, RigState, SolvedWires, WireEnd } from './solved.ts'
import { terminalSize } from './terminals.ts'

// A ship's standing rigging each frame: every wire as the centreline the rope renderer draws, and where its terminals
// stand. Everything a wire's path names is looked up once, its nodes, its spars, its sail's edge; a frame then reads
// only the rig's nodes and spars and writes each wire into the array it was given at the start.

/** A 1x19 strand is one wire, six round it and twelve round those: twelve show, and five lie across it. */
const OUTER_WIRES = 12
const WIRES_ACROSS = 5
/** Diameters of the strand in which an outer wire turns once round it. Estimate: wire makers lay 1x19 in nine to eleven. */
const LAY = 10

/** A wire as the rope renderer shades it: a laid rope whose strands are the outer wires of the strand. */
const styleOf = (
  diameter: number,
  { colour, metal, roughness }: { readonly colour: Albedo; readonly metal: boolean; readonly roughness: number },
): RopeStyle => ({
  diameter,
  // A wire of a metal finish reflects as that finish does on its terminals; one of any other is shaded as cordage.
  metal: metal ? { roughness } : undefined,
  construction: 'laid',
  base: colour,
  // No wire of the strand is marked, so the one yarn the pattern picks out is of the colour of the rest.
  tracer: colour,
  strands: OUTER_WIRES,
  lay: LAY,
  // Each outer wire touches the next on the circle through their middles, and the groove between two is as deep as
  // that point lies under the round of the strand.
  relief: 1 - (1 - 1 / WIRES_ACROSS) * Math.cos(Math.PI / OUTER_WIRES),
  // An outer wire is one solid wire.
  yarns: 1,
})

const FORWARD: Vec3 = [1, 0, 0]
const UP: Vec3 = [0, 0, 1]
const ATHWART: Vec3 = [0, 1, 0]

/** Puts the points of one written path point on the end of a wire's path for this frame, in its hand's world. */
type Place = (rig: RigState, path: Vec3[]) => void

type Terminal = NonNullable<DressingWire['ends']['start']>

const distance = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

/**
 * The point a length `s` along a path and the way the path runs there: at a corner the way it leaves, at its end the
 * way it arrives. A length past the end gives the end.
 */
const stationAt = (path: readonly Vec3[], s: number): { readonly at: Vec3; readonly heading: Vec3 } => {
  let [left, heading] = [s, FORWARD]
  for (let i = 1; i < path.length; i += 1) {
    const [from, to] = [item(path, i - 1), item(path, i)]
    const leg = distance(from, to)
    if (leg > 0) {
      heading = scale(sub(to, from), 1 / leg)
      if (left < leg) return { at: add(from, scale(heading, left)), heading }
    }
    left -= leg
  }
  return { at: item(path, path.length - 1), heading }
}

/**
 * A terminal's frame at the wire's end with +x along the wire, and its +y laid by what it is made fast to. A pin lies
 * athwartships, since a chainplate, a stem fitting and a crane are plates that stand fore and aft. The bar of a tee
 * lies level and square to the wire, which is along the wall of the spar the wire leans away from: fore and aft on a
 * mast's side, athwartships on its fore face. A tee on a wire that stands plumb has no wall to go by and lies as a
 * pin does.
 */
const terminalPose = (origin: Vec3, x: Vec3, kind: Terminal['kind']): Pose => {
  const pinned = normalize(laid(ATHWART, x), FORWARD)
  const y = kind === 'tee' ? normalize(cross(UP, x), pinned) : pinned
  return { origin, x, y, z: cross(x, y) }
}

const REST: Pose = { origin: [0, 0, 0], x: FORWARD, y: ATHWART, z: UP }

/** One wire on one hand: what was resolved of it at the start, and what the last frame made of it. */
interface Line {
  readonly id: string
  readonly hand: Hand
  readonly style: RopeStyle
  readonly places: readonly Place[]
  /** m, from the first point of the path to where the wire ends; the whole path where the wire is not cut to a length. */
  readonly length: number | undefined
  /** m, what the terminal at the start and the one at the end take out of the drawn wire. */
  readonly trim: readonly [number, number]
  readonly path: Vec3[]
  /** Room for every point of the path; `points` is as much of it as the last frame drew. */
  buffer: Float32Array
  points: Float32Array
  readonly stood: { start: Stood | undefined; end: Stood | undefined }
  ends: { readonly start: WireEnd; readonly end: WireEnd }
}

/** A terminal and where the last frame put it. */
interface Stood {
  readonly id: string
  readonly end: 'start' | 'end'
  readonly hand: Hand
  readonly kind: Terminal['kind']
  pose: Pose
}

/** Lays a wire for a frame: its path through the rig, cut to its length, less its terminals. */
const lay = (line: Line, rig: RigState): void => {
  const { path, hand } = line
  path.length = 0
  for (const place of line.places) place(rig, path)
  let total = 0
  for (let i = 1; i < path.length; i += 1) total += distance(item(path, i - 1), item(path, i))
  // A wire longer than its path would hang slack, which a stay under load does not: it ends at the path's last point.
  const reach = Math.min(line.length ?? total, total)
  const from = Math.min(line.trim[0], reach)
  const to = Math.max(from, reach - line.trim[1])
  const [start, end] = [item(path, 0), stationAt(path, reach)]
  const [first, last] = [stationAt(path, from).at, stationAt(path, to).at]

  if (line.buffer.length < 3 * path.length) line.buffer = new Float32Array(3 * path.length)
  const { buffer } = line
  let count = 0
  // The mirror image is the wire laid in the ship's mirror image and reflected back.
  const write = (point: Vec3): void => {
    buffer[3 * count] = point[0]
    buffer[3 * count + 1] = hand * point[1]
    buffer[3 * count + 2] = point[2]
    count += 1
  }
  write(first)
  let arc = 0
  for (let i = 1; i + 1 < path.length; i += 1) {
    arc += distance(item(path, i - 1), item(path, i))
    if (arc > from && arc < to) write(item(path, i))
  }
  write(last)
  if (line.points.length !== 3 * count || line.points.buffer !== buffer.buffer) {
    line.points = buffer.subarray(0, 3 * count)
  }

  // A terminal lies from the wire's end to where the drawn wire begins, so the two always meet; a wire with no
  // terminal there ends the way its path runs.
  const startX = normalize(sub(first, start), stationAt(path, 0).heading)
  const endX = normalize(sub(last, end.at), scale(end.heading, -1))
  const stand = (terminal: Stood | undefined, origin: Vec3, x: Vec3): void => {
    if (terminal === undefined) return
    const pose = terminalPose(origin, x, terminal.kind)
    terminal.pose = hand === 1 ? pose : reflected(pose)
  }
  stand(line.stood.start, start, startX)
  stand(line.stood.end, end.at, endX)
  const out = (v: Vec3): Vec3 => (hand === 1 ? v : mirrored(v))
  line.ends = {
    start: { at: out(start), outward: out(scale(startX, -1)) },
    end: { at: out(end.at), outward: out(scale(endX, -1)) },
  }
}

/**
 * The wires of a dressing that are rigged with the sail sets bent on, ready to be laid for any frame's rig. A wire of
 * a set that is not bent on is left out, so its nodes, which the rig does not have, are never looked for; a wire that
 * is always there lies in a sail's edge only while that sail's set is bent on.
 *
 * What a frame returns holds until the next frame is laid: the wires are written over where they are.
 */
export const solveWires = (
  dressing: Dressing,
  ship: ShipDefinition,
  sailSets: readonly string[],
): ((rig: RigState) => SolvedWires) => {
  const frame = frameOf(dressing, ship)
  const index = rigIndexOf(ship)
  const bent = new Set(ship.rig.base.sails.map((sail) => sail.id))
  for (const set of sailSets) {
    const part = ship.rig.sailSets[set]
    if (part === undefined) throw new Error(`Expected a sail set of this ship, got ${set}`)
    for (const sail of part.sails) bent.add(sail.id)
  }

  /** Undefined for the edge of a sail that is not bent on, which the wire runs straight past. */
  const placeOf = (point: DressingWire['path'][number], world: World, id: string): Place | undefined => {
    if (Array.isArray(point)) {
      // A point of the hull stands in the mirror image as it is written.
      const at: Vec3 = [frame.coordinate(point[0]), frame.coordinate(point[1]), frame.coordinate(point[2])]
      return (_, path) => path.push(at)
    }
    if ('node' in point) {
      const node = world.name(point.node)
      const { offset } = point
      const on = carrierOf(index, node)
      if (on !== undefined) {
        // The spar that carries the node carries its offset, swing and bend alike, as it does a fitting's there.
        const carry = carriedOn(ship, index, world, on.spar, on.at, id)
        return (rig, path) => path.push(add(world.seen(rig.node(node)), carry.now(rig).turn(offset)))
      }
      const found = index.nodes.get(node)
      if (found?.kind === 'hull') {
        const at = add(world.seen(found.position), offset)
        return (_, path) => path.push(at)
      }
      return (rig, path) => path.push(add(world.seen(rig.node(node)), offset))
    }
    if ('spar' in point) {
      const carry = carriedOn(ship, index, world, world.name(point.spar), point.at, id)
      return (rig, path) => {
        const { at, turn } = carry.now(rig)
        path.push(add(at, turn(point.offset)))
      }
    }
    const sail = index.sails.get(world.name(point.sail))
    if (sail === undefined) throw new Error(`Expected a sail for ${id}, got ${point.sail}`)
    if (!bent.has(sail.id)) return undefined
    const { corners } = sail
    const [edge, foot, head] =
      point.edge === 'a' ? [sail.edgeA, corners.a0, corners.a1] : [sail.edgeB, corners.b0, corners.b1]
    if (edge.attach !== 'spar') {
      return (rig, path) => {
        // Through the cloth's own edge where the rig gives it, so the wire sags with the luff that is bent to it;
        // straight from corner to corner where it does not.
        const drawn = rig.edge?.(sail.id, point.edge)
        if (drawn !== undefined && drawn.length >= 2) path.push(...drawn.map(world.seen))
        else path.push(world.seen(rig.node(foot)), world.seen(rig.node(head)))
      }
    }
    const { spar, from, to } = edge
    const [low, high] = [Math.min(from, to), Math.max(from, to)]
    return (rig, path) => {
      // Along the spar from the edge's foot to its head, through every point of the spar's line between them, so
      // that the wire bends as the spar does.
      const line = rig.spar(spar)
      const last = line.length - 1
      const between = line.filter((_, k) => k / last > low && k / last < high).map(world.seen)
      path.push(world.seen(onLine(line, from)), ...(from <= to ? between : between.reverse()))
      path.push(world.seen(onLine(line, to)))
    }
  }

  const lines: Line[] = []
  const stood: Stood[] = []
  const byName = new Map<string, Line>()
  const key = (id: string, hand: Hand): string => `${id} ${String(hand)}`
  for (const wire of dressing.wires) {
    if (wire.sailSet !== undefined && !sailSets.includes(wire.sailSet)) continue
    const { id, ends } = wire
    const finish = dressing.finishes[wire.finish]
    if (finish === undefined)
      throw new Error(`Expected the finish ${wire.finish} of ${id} among the dressing's finishes`)
    const style = styleOf(wire.diameter, finish)
    const trim = [
      ends.start === undefined ? 0 : terminalSize(wire.diameter, ends.start).length,
      ends.end === undefined ? 0 : terminalSize(wire.diameter, ends.end).length,
    ] as const
    const hands: readonly Hand[] = wire.mirror ? [1, -1] : [1]
    for (const hand of hands) {
      const places = wire.path.flatMap((point) => placeOf(point, WORLDS[hand], id) ?? [])
      if (places.length < 2) throw new Error(`Expected ${id} to run between two points with its sail not bent on`)
      const terminal = (end: 'start' | 'end'): Stood | undefined => {
        const kind = ends[end]?.kind
        return kind === undefined ? undefined : { id, end, hand, kind, pose: REST }
      }
      const buffer = new Float32Array(3 * places.length)
      const still = { at: REST.origin, outward: FORWARD }
      const line: Line = {
        id,
        hand,
        style,
        places,
        length: wire.length,
        trim,
        path: [],
        buffer,
        points: buffer,
        stood: { start: terminal('start'), end: terminal('end') },
        ends: { start: still, end: still },
      }
      lines.push(line)
      byName.set(key(id, hand), line)
      for (const one of [line.stood.start, line.stood.end]) if (one !== undefined) stood.push(one)
    }
  }

  const solved: SolvedWires = {
    wires: lines,
    terminals: stood,
    lines: [
      ...new Set(
        dressing.wires
          .filter((wire) => wire.sailSet === undefined || sailSets.includes(wire.sailSet))
          .flatMap((wire) => wire.lines),
      ),
    ],
    end: (id, which, hand) => {
      const line = byName.get(key(id, hand))
      if (line === undefined) throw new Error(`Expected a wire that is rigged, on that hand, got ${id}`)
      return line.ends[which]
    },
  }
  return (rig) => {
    for (const line of lines) lay(line, rig)
    return solved
  }
}
