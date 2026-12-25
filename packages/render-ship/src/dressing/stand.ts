import { type Dressing, type DressingFitting, type DressingPort, dressingPorts, type ShipDefinition } from '@luovi/core'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { atLength, carriedOn, carrierOf, rigIndexOf, type World, WORLDS } from './carry.ts'
import { resolvePads } from './pads.ts'
import { FACES, laid, mirrored, placeIn, poseOf, reflected, turned, turnIn } from './pose.ts'
import { frameOf } from './resolve.ts'
import type { Hand, Pose, RigState, SolvedFittings, SolvedPort } from './solved.ts'
import type { Face } from './surface.ts'

// Where every fitting stands that no rope moves, each frame, and where its ports are: on a pad, a spar, a node, a
// point, a track or a sail's edge. Everything a mount names is
// looked up once: its pad's frame, its spar's line at rest, its track. A frame then reads only the rig's nodes and
// spars. A fitting that hangs or floats has no pose here; its ports are placed in the pose the route solver hands in.

const FORWARD: Vec3 = [1, 0, 0]
const UP: Vec3 = [0, 0, 1]

/** A fitting's pose as written, in one hand's world: fixed to the hull, or found from the rig each frame. */
type Written = { readonly fixed: Pose } | { readonly moving: (rig: RigState) => Pose }

/** A port in its fitting's own frame, in the shape it is handed out in. */
const ownPort = (port: DressingPort): SolvedPort => {
  switch (port.kind) {
    case 'sheave':
    case 'drum':
      // The radius is the groove's or the drum's own, as the contract gives it; the rope adds its half itself.
      return { kind: port.kind, at: port.centre, axis: port.axis, radius: port.radius }
    case 'eye':
      return { kind: port.kind, at: port.centre, axis: port.normal, radius: port.inner }
    case 'bullseye':
      return { kind: port.kind, at: port.centre, axis: port.axis, radius: port.bore }
    case 'jaw':
    case 'hook':
      return { kind: port.kind, at: port.point, axis: port.direction, radius: 0 }
    case 'hang':
    case 'pin':
      // Neither has a direction of its own; the fitting's up stands for it.
      return { kind: port.kind, at: port.point, axis: UP, radius: 0 }
  }
}

/**
 * The fittings of a dressing that stand on a pad, a spar, a node, a point or a track, ready to be placed for any
 * frame's rig. `surfaces` is the expanded structure's, which the pads are resolved against; a pad that a fitting stands on and
 * that is off its surface is refused here.
 */
export const solveFittings = (
  dressing: Dressing,
  ship: ShipDefinition,
  surfaces: ReadonlyMap<string, readonly Face[]>,
): ((rig: RigState) => SolvedFittings) => {
  // Only the pads something stands on are resolved here, so that a pad written ahead of its fitting cannot stop a
  // ship from being drawn; resolvePads over the whole dressing is the check of them all.
  const stoodOn = new Set(dressing.fittings.flatMap(({ mount }) => ('pad' in mount ? [mount.pad] : [])))
  const pads = resolvePads({ ...dressing, pads: dressing.pads.filter((pad) => stoodOn.has(pad.id)) }, ship, surfaces)
  const frame = frameOf(dressing, ship)
  // The mirror-image world, the spar that carries a node and the point carried on a bent spar are carry.ts's, which
  // the wires stand by too, so a wire's point and a fitting at one place on a spar cannot come apart.
  const rigIndex = rigIndexOf(ship)
  const { nodes, sails } = rigIndex
  const fittings = new Map(dressing.fittings.map((fitting) => [fitting.id, fitting] as const))
  const carrier = (id: string): ReturnType<typeof carrierOf> => carrierOf(rigIndex, id)
  const carried = (world: World, spar: string, share: number, by: string): ReturnType<typeof carriedOn> =>
    carriedOn(ship, rigIndex, world, spar, share, by)

  const known = new Map<string, Written | undefined>()
  /** Undefined for a fitting that hangs or floats. */
  const writtenOf = (fitting: DressingFitting, hand: Hand): Written | undefined => {
    const key = `${fitting.id} ${String(hand)}`
    if (!known.has(key)) known.set(key, written(fitting, WORLDS[hand], hand))
    return known.get(key)
  }
  const written = (fitting: DressingFitting, world: World, hand: Hand): Written | undefined => {
    const { mount, id } = fitting
    if ('pad' in mount) {
      const pad = pads.get(mount.pad)
      if (pad === undefined) throw new Error(`Expected a pad for ${id}, got ${mount.pad}`)
      return { fixed: turned(pad, mount.heading, mount.offset) }
    }
    if ('point' in mount) {
      const [x, y, z] = mount.point
      const at: Vec3 = [frame.coordinate(x), frame.coordinate(y), frame.coordinate(z)]
      return { fixed: turned(poseOf(at, FORWARD, mount.up), mount.heading, mount.offset) }
    }
    if ('spar' in mount) {
      const spar = world.name(mount.spar)
      const on = mount.node === undefined ? undefined : carrier(world.name(mount.node))
      if (mount.at === undefined && on?.spar !== spar) {
        throw new Error(`Expected ${id} to stand at a share of the spar ${spar} or at a node on it`)
      }
      const carry = carried(world, spar, mount.at ?? on?.at ?? 0, id)
      const out = normalize(laid(FACES[mount.face], carry.restAxis), UP)
      // A node that slides along the spar takes the fitting with it: the fitting stands on the spar's line abreast
      // of where the node is now.
      const rides = mount.at === undefined && mount.node !== undefined ? world.name(mount.node) : undefined
      const slides = rides !== undefined && nodes.get(rides)?.kind === 'slide'
      return {
        moving: (rig) => {
          const { at, axis, turn } = carry.now(rig)
          const z = turn(out)
          const abreast =
            rides !== undefined && slides ? add(at, scale(axis, dot(sub(world.seen(rig.node(rides)), at), axis))) : at
          return turned(poseOf(add(abreast, scale(z, mount.standOff)), axis, z), mount.heading, mount.offset)
        },
      }
    }
    if ('track' in mount) {
      const track = fittings.get(mount.track)
      if (track?.kind !== 'track') throw new Error(`Expected a track for ${id}, got ${mount.track}`)
      const under = writtenOf(track, hand)
      if (under === undefined) throw new Error(`Expected the track ${mount.track} to stand where no rope moves it`)
      const ride = (pose: Pose, along: number): Pose => ({
        ...pose,
        origin: add(pose.origin, add(scale(pose.y, along), scale(pose.z, track.height))),
      })
      if (mount.node === undefined) {
        const along = mount.at ?? 0
        return 'fixed' in under
          ? { fixed: ride(under.fixed, along) }
          : { moving: (rig) => ride(under.moving(rig), along) }
      }
      const node = world.name(mount.node)
      const reach = track.length / 2
      return {
        moving: (rig) => {
          const pose = 'fixed' in under ? under.fixed : under.moving(rig)
          // The node is the car's pin: the car rides where the track's line comes nearest it, and never off an end.
          const along = dot(sub(world.seen(rig.node(node)), pose.origin), pose.y)
          return ride(pose, Math.max(-reach, Math.min(reach, along)))
        },
      }
    }
    if ('node' in mount) {
      const node = world.name(mount.node)
      const on = carrier(node)
      const found = nodes.get(node)
      if (on === undefined) {
        const stood = (at: Vec3): Pose => turned(poseOf(world.seen(at), FORWARD, UP), mount.heading, mount.offset)
        return found?.kind === 'hull' ? { fixed: stood(found.position) } : { moving: (rig) => stood(rig.node(node)) }
      }
      const carry = carried(world, on.spar, on.at, id)
      return {
        moving: (rig) => {
          const { turn } = carry.now(rig)
          const stood = poseOf(world.seen(rig.node(node)), turn(FORWARD), turn(UP))
          return turned(stood, mount.heading, mount.offset)
        },
      }
    }
    if ('sail' in mount) {
      const sail = sails.get(world.name(mount.sail))
      if (sail === undefined) throw new Error(`Expected a sail for ${id}, got ${mount.sail}`)
      const { corners } = sail
      /** An edge's point at a share from its foot corner to its head corner: along its spar where it slides on one. */
      const along = (
        edge: typeof sail.edgeA,
        which: 'a' | 'b',
        foot: string,
        head: string,
      ): ((rig: RigState) => Vec3) => {
        if (edge.attach === 'spar') {
          const carry = carried(world, edge.spar, edge.from + (edge.to - edge.from) * mount.at, id)
          return (rig) => carry.now(rig).at
        }
        return (rig) => {
          // On the cloth's own edge where the rig gives it, so what stands on a sagging luff sags with it; straight
          // from corner to corner where it does not.
          const drawn = rig.edge?.(sail.id, which)
          if (drawn !== undefined && drawn.length >= 2) return world.seen(atLength(drawn, mount.at))
          const [from, to] = [world.seen(rig.node(foot)), world.seen(rig.node(head))]
          return add(from, scale(sub(to, from), mount.at))
        }
      }
      const [a, b] = [along(sail.edgeA, 'a', corners.a0, corners.a1), along(sail.edgeB, 'b', corners.b0, corners.b1)]
      const [footOf, headOf] = mount.edge === 'a' ? [corners.a0, corners.a1] : [corners.b0, corners.b1]
      return {
        moving: (rig) => {
          const [onA, onB] = [a(rig), b(rig)]
          const up = sub(world.seen(rig.node(headOf)), world.seen(rig.node(footOf)))
          // The cloth's face that is to port with the sail on the centreline: edge A to edge B, crossed with the way
          // up the edge. The cloth is taken as flat across at this height, which near an edge it is.
          const face = normalize(cross(sub(onB, onA), up), [0, 1, 0])
          return turned(poseOf(mount.edge === 'a' ? onA : onB, FORWARD, face), 0, mount.offset)
        },
      }
    }
    return undefined
  }

  // A slot for each fitting and hand: the written one at twice the fitting's place in the dressing, its image next.
  const slotOf = new Map(dressing.fittings.map((fitting, index) => [fitting.id, 2 * index] as const))
  const fixed: (Pose | undefined)[] = dressing.fittings.flatMap(() => [undefined, undefined])
  const movers: ((rig: RigState) => Pose)[] = []
  const ports: (ReadonlyMap<string, SolvedPort> | undefined)[] = fixed.map(() => undefined)
  dressing.fittings.forEach((fitting, index) => {
    const own = Object.entries(dressingPorts(fitting)).map(([name, port]) => [name, ownPort(port)] as const)
    const hands: readonly Hand[] = fitting.mirror ? [1, -1] : [1]
    for (const hand of hands) {
      const slot = 2 * index + (hand === 1 ? 0 : 1)
      // The image's ports are the written ones reflected in the fitting's own frame, as its mesh is.
      ports[slot] = new Map(
        hand === 1
          ? own
          : own.map(([name, port]) => [name, { ...port, at: mirrored(port.at), axis: mirrored(port.axis) }]),
      )
      const stood = writtenOf(fitting, hand)
      if (stood === undefined) continue
      if ('fixed' in stood) fixed[slot] = hand === 1 ? stood.fixed : reflected(stood.fixed)
      else movers[slot] = hand === 1 ? stood.moving : (rig) => reflected(stood.moving(rig))
    }
  })
  const slot = (id: string, hand: Hand): number => {
    const first = slotOf.get(id)
    if (first === undefined) throw new Error(`Expected a fitting of the dressing, got ${id}`)
    return first + (hand === 1 ? 0 : 1)
  }

  return (rig) => {
    // A fitting the rig moves is placed when it is first asked for, so one whose sail set is not bent on, and whose
    // nodes the rig therefore does not have this frame, is never looked for.
    const poses = movers.length === 0 ? fixed : [...fixed]
    const poseAt = (at: number): Pose | undefined => {
      const mover = movers[at]
      if (mover !== undefined && poses[at] === undefined) poses[at] = mover(rig)
      return poses[at]
    }
    return {
      pose: (id, hand) => poseAt(slot(id, hand)),
      port: (id, name, hand, pose) => {
        const at = slot(id, hand)
        const own = ports[at]?.get(name)
        if (own === undefined) throw new Error(`Expected a port of ${id} on that hand, got ${name}`)
        const stood = pose ?? poseAt(at)
        if (stood === undefined) throw new Error(`Expected a pose for ${id}, which its ropes place`)
        return { kind: own.kind, at: placeIn(stood, own.at), axis: turnIn(stood, own.axis), radius: own.radius }
      },
    }
  }
}
