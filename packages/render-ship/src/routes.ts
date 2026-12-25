import {
  type Dressing,
  type DressingFitting,
  dressingPorts,
  type DressingRope,
  nodeBody,
  type RigDefinition,
  sparBody,
} from '@luovi/core'
import type {
  Hand,
  PlacedFitting,
  Pose,
  RigState,
  RouteSolver,
  SolvedFittings,
  SolvedRope,
  SolvedWires,
} from './dressing/solved.ts'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'
import { circleAbout, distance, parted, pastSpar, type Rest, type Seen, stretchOf } from './rope-paths.ts'
import { hankTail, lyingTail, type Pile, pileOf, type SurfaceHeight, type TailSettings } from './rope-tails.ts'
import type { RopeStyle, RopeWriter } from './ropes.ts'

// The route solver: every rope of a dressing laid through its fittings for one frame, as the centreline the rope
// renderer draws. A rope is an authored route of a fixed length. Its path is geometry alone: straight legs tangent to
// its sheaves, arcs round them in the authored sense, turns up a winch's drum, a catenary where a span is slack, and
// what the route does not use left over as the tail, which falls and lies or hangs as the rope says. A block that
// hangs and one that floats on a rope's end are placed here too, since only their ropes say where they are. Nothing
// is simulated and nothing is kept from one frame to the next: the picture is a function of the rig the simulation
// published.
//
// Everything is in the ship's body frame, x forward, y to port, z up, m.

/** How finely and how long the solver works, the picture's own choices. */
export interface RouteSettings extends TailSettings {
  /**
   * Rounds in which hanging and floating blocks settle. A block points at the ports its ropes lead to, and those move
   * as the block at their other end turns, so the poses are found by turns; each round shrinks what is left by about
   * the ratio of a block's size to the distance between the blocks.
   */
  readonly settleRounds: number
  /** Passes in which a rope's tangent points settle, each on the points its neighbours had in the pass before. */
  readonly tangentPasses: number
}

const defaultRouteSettings: RouteSettings = {
  arcStep: Math.PI / 8,
  bend: 3,
  layStep: 0.05,
  layFit: 0.25,
  settleRounds: 6,
  tangentPasses: 6,
}

/** A rope of a dressing that is rigged, of one hand. */
export interface RoutedRope {
  readonly id: string
  readonly hand: Hand
  /** False for a rope whose route has something the solver does not lay; it is not drawn. */
  readonly laid: boolean
  /** The rig control that moves it, undefined where nothing does. */
  readonly control: string | undefined
}

/** A dressing's ropes as they are laid each frame. */
export interface ShipRoutes extends RouteSolver {
  /**
   * The rig lines these ropes are bound to and are drawn for. The rig's own plan leaves them out, so a line shows
   * once: as its rope with its real parts, and no longer as the straight rope from node to node.
   */
  readonly lines: readonly string[]
  readonly ropes: readonly RoutedRope[]
  /**
   * m of each of `ropes` that its route leaves over this frame, undefined for one that is not laid: the tail of a
   * rope that is belayed. Negative where the rope is too short for its route by that much.
   */
  readonly spare: (rig: RigState, fixed: SolvedFittings, wires?: SolvedWires) => readonly (number | undefined)[]
}

/** A port of a fitting of one hand. */
interface PortPlace {
  readonly fitting: string
  readonly hand: Hand
  readonly port: string
  readonly node?: undefined
  readonly wire?: undefined
}

/** The wire a rope starts on the end of, of one hand, and the body its far end is on. */
interface WireStart {
  readonly id: string
  readonly hand: Hand
  readonly body: string
}

/** A place a rope meets: a port of a fitting, a rig node it is made fast to, or the end of a wire. */
type Place =
  | PortPlace
  | { readonly node: string; readonly fitting?: undefined; readonly wire?: undefined }
  | { readonly wire: WireStart; readonly fitting?: undefined; readonly node?: undefined }

/**
 * One thing on a rope's way, in the order it meets them. `hangs` is true where the leg to it from the place before
 * sags when the rope's line is slack. A sheave's or a drum's `sense` is 1 where the rope turns right-handed about the
 * port's axis as this frame gives it. A drum takes `turns` whole turns, landing `entry` m up it and never past `top`.
 * Its `rim` is the edge of the base it stands on, m out from its axis and m up it, which a rope led down from it goes
 * out over. A spar to pass `by` is cleared on the side `side` looks to, a body axis, the rope's centre `radius` m from
 * the spar's axis and the rope itself `rope` m thick. A hidden leg is `length` m at the control's `at`, `gain` m more
 * for each metre let out.
 */
type Step =
  | { readonly kind: 'point'; readonly at: Place; readonly hangs: boolean }
  | { readonly kind: 'sheave'; readonly at: PortPlace; readonly sense: 1 | -1; readonly hangs: boolean }
  | {
      readonly kind: 'drum'
      readonly at: PortPlace
      readonly sense: 1 | -1
      readonly turns: number
      readonly entry: number
      readonly top: number
      readonly rim: { readonly radius: number; readonly height: number }
      readonly hangs: boolean
    }
  | {
      readonly kind: 'by'
      readonly spar: string
      /** The spar's section: the body's direction its first half width lies along, and its two half widths, m. */
      readonly face: Vec3
      readonly half: readonly [number, number]
      readonly rope: number
      readonly side: Vec3
    }
  | { readonly kind: 'hidden'; readonly length: number; readonly gain: number; readonly at: number | undefined }

/** What moves a rope's hidden legs: the control, its value at rest and the metres one unit of it is. */
interface Driver {
  readonly control: string
  readonly rest: number
  /** A slide control runs 0 to 1 between two nodes, so its unit is the distance between them, read each frame. */
  readonly between?: readonly [string, string]
}

/** What a rope does beyond its belay: lies in a pile over surfaces, or hangs from a hook in bights `drop` m long. */
type Tail =
  { readonly rest: readonly string[]; readonly pile: Pile } | { readonly hook: PortPlace; readonly drop: number }

/** One rope of one hand, read once at load. */
interface Laid {
  readonly style: RopeStyle
  /** Its marks and whippings: the m from its dead end each runs between, and the rope's style in the mark's colour. */
  readonly marks: readonly { readonly from: number; readonly to: number; readonly style: RopeStyle }[]
  /** m, the whole rope, dead end to bitter end. */
  readonly length: number
  /** m of the rope that its knot takes, before its first drawn point. */
  readonly taken: number
  readonly steps: readonly Step[]
  readonly belay: PortPlace | undefined
  readonly driver: Driver | undefined
  /** The line whose slack hangs in the rope's spans: the control that sets its length and the nodes it runs through. */
  readonly slack: { readonly control: string; readonly path: readonly string[] } | undefined
  readonly tail: Tail | undefined
  /** The surfaces its drawn legs lie on top of where they would otherwise pass under them. */
  readonly over: readonly string[]
}

/** A fitting whose ropes place it, of one hand: one that hangs on another's pin, or one that floats on a rope's end. */
interface Borne {
  readonly id: string
  readonly hand: Hand
  /** The pin it hangs on. */
  readonly pin: PortPlace | undefined
  /** The rope whose end it floats on, by its place among the laid ropes, and its own port that rope is belayed on. */
  readonly float: { readonly rope: number; readonly eye: PortPlace } | undefined
  readonly rest: 'hang' | 'stand'
  /** The fitting whose +y its sheaves' axis follows, in place of its parent's. */
  readonly turnsTo: { readonly id: string; readonly hand: Hand } | undefined
  /**
   * For a block that swivels, the way its rope turns about its own +y: 1 right-handed, -1 left-handed. Undefined for
   * one that does not swivel or has no rope on a sheave.
   */
  readonly turn: 1 | -1 | undefined
  /** The rope parts that leave it: its own port and the place each leads to. A float's own rope is not among them. */
  readonly parts: readonly (readonly [Place, Place])[]
}

const keyOf = (id: string, hand: Hand): string => `${id}:${String(hand)}`

/** The name a rig name or a port has on the other hand, as the contract's check reads it. */
const otherHand = (id: string): string => (id.endsWith('Port') ? `${id.slice(0, -'Port'.length)}Starboard` : id)
const handed = (id: string, hand: Hand): string => (hand === 1 ? id : otherHand(id))

/** The body axis each face of a spar looks along. */
const FACES = {
  fore: [1, 0, 0],
  aft: [-1, 0, 0],
  port: [0, 1, 0],
  starboard: [0, -1, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
} as const

/** The place a step has, where it has one. */
const placeAt = (step: Step | undefined): Place | undefined =>
  step === undefined || step.kind === 'by' || step.kind === 'hidden' ? undefined : step.at

/** The pose of a block that hangs at `origin` under the load `load`, its sheaves' axis as near `axis` as that allows. */
const hangingPose = (origin: Vec3, load: Vec3, axis: Vec3, parent: Pose): Pose => {
  const z = normalize(scale(load, -1), parent.z)
  const square = sub(axis, scale(z, dot(axis, z)))
  // An axis that lies along the load has no part square to it; the parent's own x then says which way is across.
  const y = normalize(square, normalize(cross(z, parent.x), parent.y))
  return { origin, x: cross(y, z), y, z }
}

/** The body's own axes, which stand for a parent where a fitting has none. */
const BODY: Pose = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }

/**
 * Reads a dressing's ropes once, for the composed rig and the sail sets that are bent on, and returns the solver that
 * lays them each frame. `surface` reads the dressing's surfaces, which a tail lies on.
 *
 * What it lays: a rope made fast to a port, a rig node, another rope's end or a wire's, led round sheaves, through
 * bullseyes, round a winch's drum and clear of a spar, with hidden legs, to its belay, its slack hanging in its spans
 * or left to its tail, its legs lying on the surfaces it names, the tail itself as a heap, a coil or a hank, its
 * marks in their colours, and the blocks that hang or float on a rope's end. The mirror image of a rope may be
 * driven and made fast by its own. A rope that names a fitting, a port, a wire or a spar that is not rigged is left
 * out whole, and its rig line stays the straight rope it was. One made fast to a wire's end starts where the frame's
 * solved wires put that end.
 */
export const createRouteSolver = (
  dressing: Dressing,
  rig: RigDefinition,
  sailSets: readonly string[],
  surface: SurfaceHeight,
  options?: Partial<RouteSettings>,
): ShipRoutes => {
  const settings = { ...defaultRouteSettings, ...options }
  const rigged = (set: string | undefined): boolean => set === undefined || sailSets.includes(set)
  const fittings = new Map(dressing.fittings.filter((fitting) => rigged(fitting.sailSet)).map((f) => [f.id, f]))
  const written = dressing.ropes.filter((rope) => rigged(rope.sailSet))

  /** A port of a rope of this hand: a mirrored fitting's own image, or the other hand's port of one that has no image. */
  const placeOf = (named: string, hand: Hand): PortPlace | undefined => {
    const [owner = '', port = ''] = named.split('.')
    const fitting = fittings.get(owner)
    if (fitting === undefined) return undefined
    return fitting.mirror ? { fitting: owner, hand, port } : { fitting: owner, hand: 1, port: handed(port, hand) }
  }

  /** The body that carries a fitting, by the chain of what holds it: the hull, a spar that swings or a node that slides. */
  const fittingBody = (fitting: DressingFitting, hand: Hand): string => {
    const { mount } = fitting
    if ('spar' in mount) return sparBody([rig], mount.spar)
    if ('track' in mount && mount.node !== undefined) return nodeBody([rig], handed(mount.node, hand))
    const holder = 'hang' in mount ? mount.hang.split('.')[0] : 'track' in mount ? mount.track : undefined
    const held = holder === undefined ? undefined : fittings.get(holder)
    if (held !== undefined) return fittingBody(held, hand)
    if ('float' in mount) return `float:${fitting.id}`
    if ('sail' in mount) return `sail:${mount.sail}`
    return 'node' in mount && mount.node !== undefined ? nodeBody([rig], handed(mount.node, hand)) : 'hull'
  }
  /** The body a place is on, as the contract's rigging check tells the two ends of a tackle apart. */
  const bodyOf = (place: Place): string => {
    if (place.node !== undefined) return nodeBody([rig], place.node)
    if (place.wire !== undefined) return place.wire.body
    const fitting = fittings.get(place.fitting)
    return fitting === undefined ? 'hull' : fittingBody(fitting, place.hand)
  }

  /**
   * What drives a rope of one hand and the rig name it gives: the mirror image's own drive where it has one, which is
   * written in the names of its own side, and otherwise the written rope's in the names of the other hand.
   */
  const driveOf = (rope: DressingRope, hand: Hand): { readonly line?: string; readonly slide?: string } => {
    const own = hand === 1 ? undefined : rope.mirrored?.drive
    const drive = own ?? rope.drive
    if (drive === 'fixed') return {}
    const named = (id: string): string => (own === undefined ? handed(id, hand) : id)
    return 'line' in drive ? { line: named(drive.line) } : { slide: named(drive.slide) }
  }

  /** The line a rope of this hand is bound to, where that line's length is a control's. */
  const lineOf = (rope: DressingRope, hand: Hand) => {
    const id = driveOf(rope, hand).line
    if (id === undefined) return undefined
    const line = rig.lines.find((candidate) => candidate.id === id)
    if (line === undefined || 'fixed' in line.length) return undefined
    const { control } = line.length
    const found = rig.controls.find((candidate) => candidate.id === control)
    return found === undefined ? undefined : { control: found, path: line.path }
  }

  const driverOf = (rope: DressingRope, hand: Hand): Driver | undefined => {
    const drive = driveOf(rope, hand)
    if (drive.line !== undefined) {
      const line = lineOf(rope, hand)
      return line === undefined ? undefined : { control: line.control.id, rest: line.control.rest }
    }
    const id = drive.slide
    if (id === undefined) return undefined
    const slide = rig.nodes.find((node) => node.id === id)
    if (slide?.kind !== 'slide') return undefined
    const control = rig.controls.find((candidate) => candidate.id === slide.control)
    return control === undefined
      ? undefined
      : { control: control.id, rest: control.rest, between: [slide.from, slide.to] }
  }

  /** The tail of a rope of one hand as it is laid; undefined for a rope with none, or with a hook that is not there. */
  const tailOf = (rope: DressingRope, hand: Hand): Tail | undefined => {
    const { tail } = rope
    if (tail === undefined) return undefined
    if (tail.kind === 'hank') {
      const hook = placeOf(tail.on, hand)
      return hook === undefined ? undefined : { hook, drop: tail.drop }
    }
    const last = tail.rest[tail.rest.length - 1] ?? ''
    // A coil is a heap whose loops do not wander.
    const [spread, seed] = tail.kind === 'heap' ? [tail.spread, tail.seed] : [[0, 0] as const, 0]
    const floor = (x: number, y: number): number | undefined => surface(last, x, y)
    return {
      rest: tail.rest,
      pile: pileOf(tail, spread, seed, rope.diameter, rope.length, floor, hand === -1, settings),
    }
  }

  /**
   * Where a rope of one hand starts: a place, `unseen` where it starts on a rope that ends out of sight, which only a
   * route that begins with a hidden leg can follow, or undefined where what it names is not rigged.
   */
  const startOf = (rope: DressingRope, hand: Hand): Place | 'unseen' | undefined => {
    // The mirror image's own start is written as the image has it, so its names are not turned to the other hand.
    const own = hand === 1 ? undefined : rope.mirrored?.start
    const start = own ?? rope.start
    if ('port' in start) {
      if (own === undefined) return placeOf(start.port, hand)
      const [owner = '', port = ''] = start.port.split('.')
      const fitting = fittings.get(owner)
      return fitting === undefined ? undefined : { fitting: owner, hand: fitting.mirror ? hand : 1, port }
    }
    if ('node' in start) return { node: own === undefined ? handed(start.node, hand) : start.node }
    if ('wire' in start) {
      const wire = dressing.wires.find((candidate) => candidate.id === start.wire && rigged(candidate.sailSet))
      if (wire === undefined) return undefined
      // Only a mirrored wire has an image for the image of a rope to start on.
      const side = wire.mirror ? hand : 1
      // The rope hangs from the wire's last point, so it is on whatever that point is on.
      const last = wire.path[wire.path.length - 1]
      const body =
        last === undefined || Array.isArray(last)
          ? 'hull'
          : 'node' in last
            ? nodeBody([rig], handed(last.node, side))
            : 'spar' in last
              ? sparBody([rig], last.spar)
              : `sail:${last.sail}`
      return { wire: { id: wire.id, hand: side, body } }
    }
    // The end of another rope is where that rope is belayed.
    const other = written.find((candidate) => candidate.id === start.rope)
    if (other === undefined) return undefined
    return other.belay === undefined ? 'unseen' : placeOf(other.belay, hand)
  }

  /** A rope of one hand as the solver lays it, or undefined where it names something that is not rigged. */
  const lay = (rope: DressingRope, hand: Hand): Laid | undefined => {
    const first = startOf(rope, hand)
    if (first === undefined || (first === 'unseen' && !('hidden' in (rope.route[0] ?? {})))) return undefined
    const line = rope.slackIn === 'span' ? lineOf(rope, hand) : undefined
    const ends = line === undefined ? [] : [line.path[0], line.path[line.path.length - 1]]
    const sides = ends.map((end) => nodeBody([rig], end ?? ''))
    /** A leg sags with its line's slack when it runs from one end of the line to the other. */
    const hangs = (from: Place | undefined, to: Place): boolean => {
      if (line === undefined || from === undefined) return false
      const [a, b] = [bodyOf(from), bodyOf(to)]
      return a !== b && sides.includes(a) && sides.includes(b)
    }
    const steps: Step[] = first === 'unseen' ? [] : [{ kind: 'point', at: first, hangs: false }]
    let before: Place | undefined = first === 'unseen' ? undefined : first
    for (const step of rope.route) {
      if ('hidden' in step) {
        steps.push({ kind: 'hidden', length: step.hidden, gain: step.gain, at: step.at })
        before = undefined
        continue
      }
      if ('passBy' in step) {
        const spar = rig.spars.find((candidate) => candidate.id === step.passBy)
        if (spar === undefined) return undefined
        const [x, y, z] = FACES[step.side]
        // The spar as it is drawn: its oval where the dressing gives it one, round of the rig's diameter where not.
        // The oval's face is taken as the body's, made square to the spar as it lies each frame, which is right for
        // a spar that bends or swings about that face, as a mast does and a boom about its top.
        const section = dressing.spars.find((candidate) => candidate.spar === spar.id)
        steps.push({
          kind: 'by',
          spar: spar.id,
          face: section === undefined ? FACES.fore : FACES[section.face],
          half:
            section === undefined
              ? [spar.diameter.value / 2, spar.diameter.value / 2]
              : [section.widths[0] / 2, section.widths[1] / 2],
          rope: rope.diameter,
          side: [x, hand * y, z],
        })
        continue
      }
      const at = placeOf('sheave' in step ? step.sheave : 'drum' in step ? step.drum : step.through, hand)
      if (at === undefined) return undefined
      const sags = hangs(before, at)
      if ('sheave' in step) {
        // The mirror image of a turn is a turn the other way about the mirrored axis.
        steps.push({ kind: 'sheave', at, sense: step.sense === hand ? 1 : -1, hangs: sags })
      } else if ('drum' in step) {
        const fitting = fittings.get(at.fitting)
        const drum = fitting === undefined ? undefined : dressingPorts(fitting)[at.port]
        if (drum?.kind !== 'drum') return undefined
        // Both winches of a pair turn the same way, so a drum's sense is the same on either hand. The turns written
        // are whole ones; what leads the rope on to its next place comes on top of them.
        const { entry, top } = drum
        steps.push({
          kind: 'drum',
          at,
          sense: step.sense,
          turns: Math.round(step.turns),
          entry,
          top,
          rim: drum.rim,
          hangs: sags,
        })
      } else steps.push({ kind: 'point', at, hangs: sags })
      before = at
    }
    const belay = rope.belay === undefined ? undefined : placeOf(rope.belay, hand)
    if (rope.belay !== undefined) {
      if (belay === undefined) return undefined
      steps.push({ kind: 'point', at: belay, hangs: hangs(before, belay) })
    }
    // What the mirror image has of its own, green to starboard for red to port.
    const own = hand === 1 ? undefined : rope.mirrored?.look
    const { look } = rope
    // A rope of metal, a wire halyard, by the roughness its look gives it.
    const roughness = own?.metal ?? look.metal
    const style: RopeStyle = {
      diameter: rope.diameter,
      construction: own?.construction ?? look.construction,
      base: own?.base ?? look.base,
      tracer: own?.tracer ?? look.tracer,
      strands: own?.strands ?? look.strands,
      lay: own?.lay ?? look.lay,
      relief: own?.relief ?? look.relief,
      yarns: own?.yarns ?? look.yarns,
      metal: roughness === undefined ? undefined : { roughness },
    }
    // A mark is the rope itself in the mark's colour over its length, measured from the dead end or back from the
    // bitter end.
    const marks = rope.marks.map((mark) => {
      const from = mark.from === 'start' ? mark.at : rope.length - mark.at - mark.length
      return { from, to: from + mark.length, style: { ...style, base: mark.colour, tracer: mark.colour } }
    })
    return {
      style,
      marks,
      length: rope.length,
      taken: ((hand === 1 ? undefined : rope.mirrored?.start) ?? rope.start).takes,
      steps,
      belay,
      driver: driverOf(rope, hand),
      slack: line === undefined ? undefined : { control: line.control.id, path: line.path },
      tail: tailOf(rope, hand),
      over: rope.over,
    }
  }

  interface Read {
    readonly rope: DressingRope
    readonly hand: Hand
    readonly laid: Laid | undefined
  }
  /**
   * The ropes without those led to a floating block that is not there. A block floats only while the rope it floats
   * on is laid and ends on it, and leaving a rope out may leave another block without its rope, so it is asked again
   * until no more go.
   */
  const afloat = (ropes: readonly Read[]): readonly Read[] => {
    const there = (place: Place | undefined): boolean => {
      const mount = place?.fitting === undefined ? undefined : fittings.get(place.fitting)?.mount
      if (place?.fitting === undefined || mount === undefined || !('float' in mount)) return true
      return ropes.some(
        ({ rope, hand, laid }) =>
          rope.id === mount.float && hand === place.hand && laid?.belay?.fitting === place.fitting,
      )
    }
    const kept = ropes.map((read) =>
      read.laid === undefined || read.laid.steps.every((step) => there(placeAt(step)))
        ? read
        : { ...read, laid: undefined },
    )
    return kept.every((read, i) => read.laid === ropes[i]?.laid) ? kept : afloat(kept)
  }
  const all = afloat(
    written.flatMap((rope) =>
      (rope.mirror ? ([1, -1] as const) : ([1] as const)).map((hand) => ({ rope, hand, laid: lay(rope, hand) })),
    ),
  )
  const drawn = all.flatMap(({ rope, hand, laid }) => (laid === undefined ? [] : [{ rope, hand, laid }]))
  const lineOn = (rope: DressingRope, hand: Hand): string | undefined => driveOf(rope, hand).line
  // A line may be several ropes, a strop and its tail, and it is theirs only once every one of them is laid: until
  // then the rig's straight rope still stands for the whole of it.
  const waiting = new Set(all.flatMap(({ rope, hand, laid }) => (laid === undefined ? [lineOn(rope, hand)] : [])))
  const lines = [
    ...new Set(
      drawn.flatMap(({ rope, hand }) => {
        const line = lineOn(rope, hand)
        return line === undefined || waiting.has(line) ? [] : [line]
      }),
    ),
  ]

  /**
   * The rope parts that leave a fitting of one hand: each port of its own beside a place that is not, a spar passed
   * by on the way looked past. The rope `but` is left out: a float's own rope holds it and does not lead it.
   */
  const partsOf = (id: string, hand: Hand, but?: number): (readonly [Place, Place])[] =>
    drawn.flatMap(({ laid }, index) => {
      const placed = laid.steps.filter((step) => step.kind !== 'by')
      return index === but
        ? []
        : placed.flatMap((step, i): (readonly [Place, Place])[] => {
            const own = placeAt(step)
            if (own?.fitting !== id || own.hand !== hand) return []
            return [placeAt(placed[i - 1]), placeAt(placed[i + 1])].flatMap((other): (readonly [Place, Place])[] =>
              other === undefined || other.fitting === id ? [] : [[own, other]],
            )
          })
    })

  /** The way the first rope on a sheave of a fitting of one hand turns about the fitting's own +y. */
  const turnOn = (fitting: DressingFitting, hand: Hand): 1 | -1 | undefined => {
    for (const { laid } of drawn) {
      for (const step of laid.steps) {
        if (step.kind !== 'sheave' || step.at.fitting !== fitting.id || step.at.hand !== hand) continue
        const port = dressingPorts(fitting)[step.at.port]
        // The sense is about the port's axis as the frame gives it, which the mirror image has reflected in y.
        const along = port?.kind === 'sheave' ? port.axis[1] * hand : 1
        return step.sense * along < 0 ? -1 : 1
      }
    }
    return undefined
  }

  const borne: Borne[] = [...fittings.values()].flatMap((fitting: DressingFitting) => {
    const { mount } = fitting
    if (!('hang' in mount) && !('float' in mount)) return []
    return (fitting.mirror ? ([1, -1] as const) : ([1] as const)).flatMap((hand): Borne[] => {
      const still = { id: fitting.id, hand, turn: undefined, turnsTo: undefined, rest: 'hang' as const }
      if ('float' in mount) {
        const rope = drawn.findIndex((candidate) => candidate.rope.id === mount.float && candidate.hand === hand)
        const eye = drawn[rope]?.laid.belay
        return eye?.fitting !== fitting.id
          ? []
          : [{ ...still, pin: undefined, float: { rope, eye }, parts: partsOf(fitting.id, hand, rope) }]
      }
      const pin = placeOf(mount.hang, hand)
      const turned = mount.turnsTo === undefined ? undefined : fittings.get(mount.turnsTo)
      return pin === undefined
        ? []
        : [
            {
              ...still,
              pin,
              float: undefined,
              rest: mount.rest,
              turnsTo: turned === undefined ? undefined : { id: turned.id, hand: turned.mirror ? hand : 1 },
              turn: mount.swivel ? turnOn(fitting, hand) : undefined,
              parts: partsOf(fitting.id, hand),
            },
          ]
    })
  })
  const bornes = new Map(borne.map((block) => [keyOf(block.id, block.hand), block]))
  // Every fitting that hangs or floats is placed here or nowhere: the fittings' own side has no pose for one.
  const ours = new Set(
    [...fittings.values()].flatMap(({ id, mount }) =>
      'hang' in mount || 'float' in mount ? [keyOf(id, 1), keyOf(id, -1)] : [],
    ),
  )

  /**
   * Every laid rope for one frame: its drawn stretches, each with the m of rope before its first point, and the m its
   * route leaves over. The tails are drawn only where `tails` asks, since a length does not need them.
   */
  const layAll = (state: RigState, fixed: SolvedFittings, wires: SolvedWires | undefined, tails: boolean) => {
    const poses = new Map<string, Pose>()
    const poseOf = (id: string, hand: Hand): Pose | undefined =>
      poses.get(keyOf(id, hand)) ?? (ours.has(keyOf(id, hand)) ? undefined : fixed.pose(id, hand))
    /** A port where it is now; of a fitting its ropes place that has no pose yet, undefined. */
    const portOf = (place: PortPlace) => {
      const key = keyOf(place.fitting, place.hand)
      if (!ours.has(key)) return fixed.port(place.fitting, place.port, place.hand)
      const pose = poses.get(key)
      return pose === undefined ? undefined : fixed.port(place.fitting, place.port, place.hand, pose)
    }
    /** Where a fitting its ropes place is taken to be before it has a pose: at the pin it hangs on. */
    const pinOf = (key: string): Vec3 | undefined => {
      const pin = bornes.get(key)?.pin
      return pin === undefined ? undefined : (portOf(pin)?.at ?? pinOf(keyOf(pin.fitting, pin.hand)))
    }
    const where = (place: Place): Vec3 | undefined => {
      if (place.node !== undefined) return state.node(place.node)
      if (place.wire !== undefined) {
        // Only the frame's wires know where a wire ends; without them the rope would be drawn from nowhere.
        if (wires === undefined)
          throw new Error(`Expected the frame's solved wires, to start a rope on ${place.wire.id}`)
        return wires.end(place.wire.id, 'end', place.wire.hand).at
      }
      return portOf(place)?.at ?? pinOf(keyOf(place.fitting, place.hand))
    }

    /**
     * One rope laid: its stretches and the m its route takes. With `toward`, the rope is led to that point in place
     * of its belay, which is how a float's own rope is asked where it would end.
     */
    const layRope = (laid: Laid, toward?: Vec3) => {
      const { diameter } = laid.style
      const { driver, slack } = laid
      const unit =
        driver?.between === undefined ? 1 : distance(state.node(driver.between[0]), state.node(driver.between[1]))
      const letOut = driver === undefined ? 0 : state.control(driver.control)
      // A line longer than the way through its nodes is slack by the difference, in every part that spans it.
      const span = (slack?.path ?? []).reduce(
        (sum, id, i, path) => (i === 0 ? 0 : sum + distance(state.node(path[i - 1] ?? id), state.node(id))),
        0,
      )
      const loose = slack === undefined ? 0 : Math.max(0, state.control(slack.control) - span)
      const stretches: { readonly from: number; readonly points: Vec3[] }[] = []
      let seen: Seen[] = []
      let used = laid.taken
      // What its legs rest on: the highest of the surfaces it names under a point, and its own half diameter over it.
      const rest: Rest | undefined =
        laid.over.length === 0
          ? undefined
          : {
              stride: settings.layStep,
              fit: (settings.layFit * diameter) / 2,
              floor: (x, y) => {
                const top = laid.over.reduce<number | undefined>((high, name) => {
                  const here = surface(name, x, y)
                  return here === undefined || (high !== undefined && high >= here) ? high : here
                }, undefined)
                return top === undefined ? undefined : top + diameter / 2
              },
            }
      const close = (): void => {
        if (seen.length > 1) {
          const stretch = stretchOf(seen, state.down, settings.arcStep, settings.tangentPasses, rest)
          stretches.push({ from: used, points: stretch.points })
          used += stretch.length
        }
        seen = []
      }
      const centre = (here: Seen | undefined): Vec3 | undefined =>
        here === undefined ? undefined : 'point' in here ? here.point : here.circle.centre
      // The slack a spar passed by leaves for the leg beyond it, where the bend round the spar has taken up some.
      let left: number | undefined
      for (const [i, step] of laid.steps.entries()) {
        if (step.kind === 'hidden') {
          close()
          const rest = step.at ?? driver?.rest ?? 0
          used += Math.max(0, step.length + step.gain * (letOut - rest) * unit)
          continue
        }
        if (step.kind === 'by') {
          const next = laid.steps.slice(i + 1).find((later) => later.kind !== 'by')
          const [from, to] = [centre(seen[seen.length - 1]), placeAt(next)]
          const onward = to === undefined ? undefined : where(to)
          const round =
            from === undefined || onward === undefined
              ? undefined
              : pastSpar(
                  state.spar(step.spar),
                  step.face,
                  step.half,
                  step.side,
                  step.rope,
                  from,
                  onward,
                  settings.arcStep,
                )
          if (round !== undefined && from !== undefined && onward !== undefined) {
            // The way round the spar is longer than the straight leg, so it takes up that much of the leg's slack;
            // the rest hangs either side of the spar by the share of the way each side is.
            const { near, far } = round
            const sags = next !== undefined && next.kind !== 'hidden' && next.hangs
            const still = sags ? Math.max(0, loose - (round.length - distance(from, onward))) : 0
            round.points.forEach((point, k) => seen.push({ point, sag: k === 0 ? (still * near) / (near + far) : 0 }))
            left = (still * far) / (near + far)
          }
          continue
        }
        const last = i === laid.steps.length - 1
        const port = step.at.fitting === undefined || (last && toward !== undefined) ? undefined : portOf(step.at)
        const at = last && toward !== undefined ? toward : (port?.at ?? where(step.at))
        // A place that cannot be found this frame, a fitting whose holder has no pose, leaves the rope undrawn.
        if (at === undefined) return { stretches: [], used, whole: false }
        const sag = left ?? (step.hangs && seen.length > 0 ? loose : 0)
        left = undefined
        if (step.kind === 'point' || port === undefined) seen.push({ point: at, sag })
        else if (step.kind === 'sheave') {
          // The rope runs right-handed about the axis its sense gives, half its own diameter outside the groove.
          seen.push({ circle: circleAbout(at, scale(port.axis, step.sense), port.radius + diameter / 2), sag })
        } else {
          // On a drum the rope lands `entry` up from the base and climbs its own diameter a turn, to the top at most.
          const turns = { whole: step.turns, up: port.axis, rise: diameter, room: Math.max(0, step.top - step.entry) }
          const landing = add(at, scale(port.axis, step.entry))
          seen.push({
            circle: circleAbout(landing, scale(port.axis, step.sense), port.radius + diameter / 2),
            turns,
            sag,
          })
          // A rope led from the drum to a place under the edge of its base goes out over that edge first, at the
          // base's top on the side it leaves by, and down from there.
          const onward = placeAt(laid.steps[i + 1])
          const next = onward === undefined ? undefined : where(onward)
          if (next !== undefined) {
            const reach = step.rim.radius + diameter / 2
            const level = step.rim.height + diameter / 2
            const height = dot(sub(next, at), port.axis)
            const across = sub(sub(next, at), scale(port.axis, height))
            const far = Math.hypot(across[0], across[1], across[2])
            // The rope leaves the drum's top at the drum's radius; where the straight leg from there would pass
            // the edge's distance, it must be above the edge.
            const [near, leaving] = [port.radius + diameter / 2, step.entry + turns.room]
            const passing = far > reach ? leaving + ((height - leaving) * (reach - near)) / (far - near) : height
            if (passing < level) {
              const toward = normalize(across, [0, 0, 0])
              seen.push({ point: add(add(at, scale(port.axis, level)), scale(toward, reach)), sag: 0 })
            }
          }
        }
      }
      close()
      return { stretches, used, whole: true }
    }

    for (let round = 0; round < settings.settleRounds; round += 1) {
      for (const block of borne) {
        const key = keyOf(block.id, block.hand)
        const leads = block.parts.flatMap(([own, other]): Vec3[] => {
          const [from, to] = [where(own), where(other)]
          return from === undefined || to === undefined ? [] : [normalize(sub(to, from), [0, 0, 0])]
        })
        const load = leads.reduce<Vec3>((sum, lead) => add(sum, lead), [0, 0, 0])
        const turned = block.turnsTo === undefined ? undefined : poseOf(block.turnsTo.id, block.turnsTo.hand)
        if (block.float !== undefined) {
          // A floating block stands where its own rope runs out, on the straight line from that rope's last turn
          // to the places its other ropes lead it to, and turns its sheaves to the fitting those ropes come from.
          const others = block.parts.flatMap(([, other]): Vec3[] => {
            const at = where(other)
            return at === undefined ? [] : [at]
          })
          const laid = drawn[block.float.rope]?.laid
          if (laid === undefined || others.length === 0) continue
          const pulled = scale(
            others.reduce<Vec3>((sum, at) => add(sum, at), [0, 0, 0]),
            1 / others.length,
          )
          const led = layRope(laid, pulled)
          const run = led.stretches[led.stretches.length - 1]?.points
          const turn = run?.[run.length - 2]
          if (!led.whole || turn === undefined) continue
          const reach = distance(turn, pulled)
          const end = add(
            turn,
            scale(sub(pulled, turn), Math.max(0, Math.min(1, (laid.length - led.used + reach) / reach))),
          )
          const [, source] = block.parts[0] ?? []
          const from = source?.fitting === undefined ? undefined : poseOf(source.fitting, source.hand)
          const stood = hangingPose([0, 0, 0], dot(load, load) > 0 ? load : state.down, (from ?? BODY).y, from ?? BODY)
          // Its own rope is belayed on its eye, so its frame stands where that puts the eye at the rope's end.
          const eye = fixed.port(block.id, block.float.eye.port, block.hand, stood).at
          poses.set(key, { ...stood, origin: sub(end, eye) })
          continue
        }
        const origin = block.pin === undefined ? undefined : portOf(block.pin)?.at
        const parent = block.pin === undefined ? undefined : poseOf(block.pin.fitting, block.pin.hand)
        if (origin === undefined || parent === undefined) continue
        const [one, two] = leads
        // A swivelling single sheave lies in the plane of its two parts, its axis the way the rope turns on it: the
        // rope comes in against the lead to the place before and goes out along the lead to the place after.
        const axis =
          block.turn !== undefined && one !== undefined && two !== undefined
            ? scale(cross(one, two), -block.turn)
            : (turned ?? parent).y
        // With nothing leading from it a block takes its rest: its own weight is then its load, or it stands as
        // its parent holds it, its sheaves up from the pin as if drawn that way.
        const rest = block.rest === 'stand' ? parent.z : state.down
        poses.set(key, hangingPose(origin, dot(load, load) > 0 ? load : rest, axis, parent))
      }
    }

    const ropes = drawn.map(({ laid }) => {
      const { stretches, used, whole } = layRope(laid)
      const spare = laid.length - used
      const held = laid.belay === undefined ? undefined : portOf(laid.belay)
      const { tail } = laid
      if (!whole || !tails || tail === undefined || held === undefined || spare <= 0) return { stretches, spare }

      // The tail goes on from the belay the way the rope came to it, and through a jaw along the jaw.
      const final = laid.steps[laid.steps.length - 2]
      const to = final !== undefined && final.kind !== 'hidden' ? stretches[stretches.length - 1] : undefined
      const [past, here] = [to?.points[to.points.length - 2], to?.points[to.points.length - 1]]
      const came = past === undefined || here === undefined ? held.axis : normalize(sub(here, past), held.axis)
      const lead = held.kind === 'jaw' ? scale(held.axis, dot(held.axis, came) < 0 ? -1 : 1) : came
      const { diameter } = laid.style
      const hook = 'hook' in tail ? portOf(tail.hook) : undefined
      const beyond =
        'pile' in tail
          ? lyingTail(held.at, lead, spare, tail.pile, tail.rest, surface, state.down, diameter, settings)
          : hook === undefined
            ? []
            : hankTail(held.at, hook.at, hook.axis, spare, laid.length, tail.drop, state.down, diameter, settings)
      if (to === undefined) stretches.push({ from: used, points: beyond })
      else to.points.push(...beyond.slice(1))
      return { stretches, spare }
    })
    return { poses, ropes }
  }

  return {
    lines,
    ropes: all.map(({ rope, hand, laid }) => ({
      id: rope.id,
      hand,
      laid: laid !== undefined,
      control: laid?.driver?.control,
    })),
    spare: (state, fixed, wires) => {
      const measured = layAll(state, fixed, wires, false).ropes[Symbol.iterator]()
      return all.map(({ laid }) => (laid === undefined ? undefined : measured.next().value?.spare))
    },
    solve: (state, fixed, wires) => {
      const { poses, ropes } = layAll(state, fixed, wires, true)
      const placed = borne.flatMap(({ id, hand }): PlacedFitting[] => {
        const pose = poses.get(keyOf(id, hand))
        return pose === undefined ? [] : [{ id, hand, pose }]
      })
      const solved = ropes.flatMap(({ stretches, spare }, i): SolvedRope[] => {
        const laid = drawn[i]?.laid
        if (laid === undefined) return []
        const tail = laid.belay === undefined ? 0 : spare
        return stretches
          .filter(({ points }) => points.length > 1)
          .flatMap(({ from, points }) => {
            // A stretch with a mark on it is drawn as the rope up to the mark, the mark, and the rope beyond, each
            // starting where the one before it ends. The stretch is measured along its drawn points.
            const edges = laid.marks
              .flatMap((mark) => [mark.from - from, mark.to - from])
              .filter((edge) => edge > 0)
              .sort((a, b) => a - b)
            let run = from
            return (edges.length === 0 ? [{ points, length: 0 }] : parted(points, edges)).map((part) => {
              const flat = new Float32Array(3 * part.points.length)
              // Written number by number: copying each point as an array of three costs several times as much.
              part.points.forEach(([x, y, z], k) => {
                flat[3 * k] = x
                flat[3 * k + 1] = y
                flat[3 * k + 2] = z
              })
              const middle = run + part.length / 2
              const mark = laid.marks.find((candidate) => candidate.from <= middle && middle < candidate.to)
              const piece = { style: mark?.style ?? laid.style, run, points: flat, tail }
              run += part.length
              return piece
            })
          })
      })
      return { placed, ropes: solved }
    },
  }
}

/** Writes solved ropes to the rope renderer, each stretch a rope of its own whose pattern starts where its rope has run to. */
export const writeRoutes = (solved: readonly SolvedRope[], ropes: RopeWriter): void => {
  for (const { style, run, points } of solved) {
    ropes.begin(style, run)
    for (let i = 0; i + 2 < points.length; i += 3) ropes.point(points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)
  }
}
