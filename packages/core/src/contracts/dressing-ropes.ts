import * as v from 'valibot'
import { PI } from '../math/index.ts'
import {
  children,
  ColourSchema,
  fail,
  finite,
  isRecord,
  name,
  type Named,
  port,
  positive,
  radius,
  SourcesSchema,
  text,
  under,
  unit,
} from './dressing-fields.ts'
import {
  type DressingFitting,
  type DressingPad,
  type DressingPort,
  dressingPorts,
  type DressingSparSection,
  type DressingWire,
  FaceSchema,
} from './dressing-fittings.ts'
import { distance, lineReach, nodeAtRestIn, nodeBody, nodeFault, rigNode, rigParts, sparBody } from './dressing-rig.ts'
import { ownEntry } from './parse.ts'
import type { RigPart } from './rig.ts'
import type { Vec3 } from './scenario.ts'
import type { ShipDefinition } from './ship.ts'

// The ropes of a dressing, and the check that pads, fittings, wires and ropes are one whole that fits the ship. A rope
// is a length of line led from a dead end through ports to a belay, with a tail left over. It is bound to one
// simulated line, to a slide's geometry or to nothing; a per-frame solver in the renderer lays it port to port. The
// number of parts of a tackle is never written: it is counted from the route and held against the purchase quoted.
//
// A rope is written once; `mirror` leads it again on the other hand: through the mirror image of every mirrored
// fitting, through the port of the other hand (`sheavePort` for `sheaveStarboard`) of a fitting that is not mirrored,
// every sheave's sense reversed and every drum's kept, since both winches of a pair turn the same way. A rig name that
// ends `Port` (a node, a line) is the `Starboard` one for the mirror image.

/** What render-ship draws a rope with, all of its rope style but the diameter, which the rope holds. */
const LookSchema = v.strictObject({
  /** A braided cover, or strands laid up right-handed. */
  construction: v.picklist(['braided', 'laid']),
  base: ColourSchema,
  tracer: ColourSchema,
  /** Strands that show round the rope. */
  strands: v.pipe(v.number(), v.integer(), v.minValue(1)),
  /** Diameters of rope in which a strand turns once round it. */
  lay: positive,
  /** How deep the grooves between strands are cut, as a share of the radius. */
  relief: unit,
  /** Yarns that show side by side across one strand. */
  yarns: v.pipe(v.number(), v.integer(), v.minValue(1)),
  /**
   * The roughness of a rope of metal, a wire halyard: from 0, a mirror, to 1, matt, as a finish's. It reflects in its
   * own colour, `base`, as a metal finish does. Left out for cordage.
   */
  metal: v.optional(unit),
})

/** The way a rope turns on a sheave or a drum, right-handed about the port's axis: 1, or -1 the other way. */
const sense = v.picklist([1, -1])

/**
 * One step of a route.
 *
 * `sheave`: round a sheave, in this sense. `through`: through a bullseye. `drum`: this many turns round a winch.
 * `hidden`: a leg below deck or inside a spar, counted in the rope's length and never drawn. It is `hidden` m long with
 * the rope's control at `at`, its rest where absent, and grows by `gain` m for each metre the control lets out (each
 * metre its node moves, for a slide): 16 for the cascade of a 16:1 backstay, negative where hauling lengthens it.
 * `passBy`: clear of a spar on this side when the rope is slack, where the simulated line would run through it.
 */
const StepSchema = v.union(
  [
    v.strictObject({ sheave: port, sense }),
    v.strictObject({ through: port }),
    v.strictObject({ drum: port, sense, turns: positive }),
    v.strictObject({ hidden: positive, gain: v.optional(finite, 0), at: v.optional(finite) }),
    v.strictObject({ passBy: text, side: FaceSchema }),
  ],
  'Expected a step: { sheave, sense }, { through }, { drum, sense, turns }, { hidden } or { passBy, side }',
)

const startFields = {
  by: v.picklist(['becket', 'bowline', 'splice', 'ballKnot', 'eye']),
  /** m, the rope the knot or splice uses up. */
  takes: v.optional(radius, 0),
}

/** Where a rope's dead end is made fast: an eye or a hook of a fitting, a rig node, or the end of another rope or of a wire. */
const StartSchema = v.union(
  [
    v.strictObject({ port, ...startFields }),
    v.strictObject({ node: text, ...startFields }),
    v.strictObject({ rope: name, ...startFields }),
    v.strictObject({ wire: name, ...startFields }),
  ],
  'Expected a start: { port, by }, { node, by }, { rope, by } or { wire, by }',
)

const lies = {
  /** The surfaces the rope meets, in order; it lies on the last. */
  rest: v.pipe(v.array(name), v.minLength(1)),
  /** [x, y], m, seen from above: where it lies on the last surface. */
  centre: v.strictTuple([finite, finite]),
  /** m, the size of a loop. */
  loop: positive,
}

/** What the rope beyond the belay does: falls and lies in loose loops, lies as a flat coil, or hangs gathered. */
const TailSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('heap'),
    ...lies,
    /** m, how far the loops' centres wander fore and aft and athwartships. */
    spread: v.optional(v.strictTuple([radius, radius]), [0, 0]),
    /** So the heap is the same on every load. */
    seed: v.pipe(v.number(), v.integer()),
  }),
  v.strictObject({ kind: v.literal('coil'), ...lies }),
  /** From a `hang` port, `drop` m long. */
  v.strictObject({ kind: v.literal('hank'), on: port, drop: positive }),
])

const DriveSchema = v.union([v.strictObject({ line: text }), v.strictObject({ slide: text }), v.literal('fixed')])

const RopeSchema = v.strictObject({
  /** Unique among the dressing's names. */
  id: name,
  mirror: v.optional(v.boolean(), false),
  /** The sail set it is rigged with: drawn when that set is bent on, and free to name that set's nodes and lines. */
  sailSet: v.optional(text),
  /** m. */
  diameter: positive,
  look: LookSchema,
  /**
   * What the mirror image has of its own. `look`: green to starboard for red to port. `drive` and `start`: where the
   * two sides of one rope are different parts of the rig, as a spinnaker's rope is the guy on the pole's side and the
   * sheet on the other. Both are written as the image has them, in the names of its own side, and are not mirrored
   * again. The route, the belay and the tail are the written rope's, mirrored.
   */
  mirrored: v.optional(
    v.strictObject({
      look: v.optional(v.partial(LookSchema)),
      drive: v.optional(DriveSchema),
      start: v.optional(StartSchema),
    }),
  ),
  /** m, the whole rope, dead end to bitter end. */
  length: positive,
  /**
   * What moves it. `line`: a simulated line, whose length its working parts share. `slide`: a slide node, which has no
   * line; the rope stays taut between its ports as the node moves. `fixed`: nothing; it is drawn as written.
   */
  drive: DriveSchema,
  /**
   * Where the slack of a rope on a line goes when the line is longer than its span: into the `span`, which hangs, or
   * into the `tail`, the parts staying straight, as a tackle that does not overhaul itself.
   */
  slackIn: v.optional(v.picklist(['span', 'tail'])),
  start: StartSchema,
  route: v.array(StepSchema),
  /**
   * The surfaces a drawn leg of this rope lies on top of where it would otherwise pass under them: a slack sheet
   * lies on the cabin top and the deck and does not hang through them. In no order; none where absent.
   */
  over: v.optional(v.array(name), []),
  /** The jaw, hook or eye that holds it; absent where the route ends on a hidden leg. */
  belay: v.optional(port),
  tail: v.optional(TailSchema),
  /** A whipping or a mark: `at` m from the rope's start or from its tail end, `length` m long. */
  marks: v.optional(
    v.array(
      v.strictObject({ from: v.picklist(['start', 'tail']), at: radius, length: positive, colour: ColourSchema }),
    ),
    [],
  ),
  src: SourcesSchema,
})

export const RopesSchema = v.array(RopeSchema)
export type DressingRope = v.InferOutput<typeof RopeSchema>

/**
 * The purchase of a running line as the rig quotes it, by line id: the metres of rope hauled for each metre the line
 * shortens. The rig contract keeps a tackle's purchase only inside the source of its stiffness, so the dressing source
 * carries the figure here, as it carries the hull's figures, and says where the rig quotes it.
 */
export const PurchasesSchema = v.record(
  text,
  v.strictObject({ parts: v.pipe(v.number(), v.integer(), v.minValue(1)), src: text }),
)

/** The hardware and ropes of a dressing, as the check reads them. */
interface Rigging {
  readonly finishes: Readonly<Record<string, unknown>>
  readonly purchases: Readonly<Record<string, { readonly parts: number }>>
  readonly spars: readonly DressingSparSection[]
  readonly pads: readonly DressingPad[]
  readonly fittings: readonly DressingFitting[]
  readonly wires: readonly DressingWire[]
  readonly ropes: readonly DressingRope[]
}

/** What the check asks of the structure, whose names and surfaces dressing.ts holds. */
interface Structure {
  /** The path of the part or face that has this name. */
  readonly holder: (id: string) => string | undefined
  /** Fails unless the name is a surface of the structure. */
  readonly surface: (named: Named) => void
}

/** A place a route touches: the body that carries it, and how far it stands from the rig node its fitting starts at. */
interface Stop {
  readonly body: string
  readonly reach: number
  /** The floating fitting it is on. */
  readonly float?: DressingFitting
}

/** A rope as its route reads against the fittings and the rig. */
interface Routed {
  readonly stops: readonly Stop[]
  /** m of rope bent round sheaves and drums. */
  readonly wraps: number
  /** The line it is bound to: its id, the bodies of its two ends and the most they can stand apart, m. */
  readonly line?: { readonly id: string; readonly ends: readonly [string, string]; readonly reach: number }
  /** The control values the budget is held at, the control's rest, and the metres one unit of it moves. */
  readonly values: readonly number[]
  readonly rest: number
  readonly scale: number
  readonly control: string
}

const size = (point: Vec3): number => distance([0, 0, 0], point)
const ownerOf = (portName: string): string => portName.split('.')[0] ?? ''
const placeOf = (found: DressingPort): Vec3 => ('centre' in found ? found.centre : found.point)

/** The name a rig name or a port has on the other hand: `Starboard` for a final `Port`, itself otherwise. */
const otherHand = (id: string): string => (id.endsWith('Port') ? `${id.slice(0, -'Port'.length)}Starboard` : id)
const hands = (id: string, mirror: boolean): readonly string[] =>
  mirror && otherHand(id) !== id ? [id, otherHand(id)] : [id]

/** The rig nodes named anywhere under a value, each with the path of the field that names it. */
const nodesUnder = (value: unknown, path: string): readonly Named[] =>
  isRecord(value) && typeof value.node === 'string'
    ? [{ path: `${path}.node`, name: value.node }]
    : children(value).flatMap(([key, child]) => nodesUnder(child, under(path, key)))

const AXIS = { fore: 0, aft: 0, port: 1, starboard: 1, top: 2, bottom: 2 } as const

/**
 * Checks that the pads, fittings, wires and ropes are one whole and fit the ship: names unique, every pad on a
 * surface, every mount, port, finish, rig name and resting surface there to be found, a rope fit for every jaw and
 * bullseye it meets, the parts of each tackle as many as the purchase quoted for its line, and no rope shorter than
 * its route at either end of its control's range. Throws ContractError at the first field that breaks it.
 *
 * It lays no rope. What needs a port's place in the body frame is the route solver's: the arc on a sheave is taken as
 * the half turn it has in a tackle, a leg between two fittings on one body is not measured, and a run on a floating
 * block or on a slide's geometry is not counted. The budget is therefore the least a route can take, so a rope it
 * refuses is too short, and one it passes may still be found short by the solver.
 */
export const checkRigging = (rigging: Rigging, structure: Structure, ship: ShipDefinition): void => {
  const { pads, fittings, wires, ropes } = rigging

  const taken = new Map<string, string>()
  const claim = (id: string, at: string): void => {
    const earlier = structure.holder(id) ?? taken.get(id)
    if (earlier !== undefined) fail(`${at}.id`, `Expected a unique name, got ${id}, which ${earlier} has`)
    taken.set(id, at)
  }
  pads.forEach((pad, i) => {
    claim(pad.id, `pads.${String(i)}`)
  })
  fittings.forEach((fitting, i) => {
    claim(fitting.id, `fittings.${String(i)}`)
  })
  wires.forEach((wire, i) => {
    claim(wire.id, `wires.${String(i)}`)
  })
  ropes.forEach((rope, i) => {
    claim(rope.id, `ropes.${String(i)}`)
  })

  const finish = (id: string, path: string): void => {
    if (!Object.hasOwn(rigging.finishes, id)) fail(path, `Expected a finish of this dressing, got ${id}`)
  }
  const sailSet = (set: string | undefined, at: string): void => {
    if (set !== undefined && !Object.hasOwn(ship.rig.sailSets, set)) {
      fail(`${at}.sailSet`, `Expected a sail set of this ship, got ${set}`)
    }
  }
  const rigOf = (set: string | undefined): string => (set === undefined ? 'the base rig' : `the base rig or ${set}`)
  /** A node a record follows or stands at, on both hands of a mirrored record. */
  const node = (id: string, mirror: boolean, set: string | undefined, path: string): void => {
    for (const hand of hands(id, mirror)) {
      const fault = nodeFault(ship, hand, set)
      if (fault !== undefined) fail(path, fault)
    }
  }

  pads.forEach((pad, i) => {
    const at = `pads.${String(i)}`
    structure.surface({ path: `${at}.on`, name: pad.on })
    if ((pad.at === undefined) === (pad.along === undefined))
      fail(`${at}.at`, 'Expected a point `at` or a line `along`')
    for (const named of nodesUnder(pad, at)) node(named.name, false, undefined, named.path)
  })

  const byId = new Map(fittings.map((fitting) => [fitting.id, fitting]))
  const ports = new Map(fittings.map((fitting) => [fitting.id, dressingPorts(fitting)]))
  /**
   * The fitting and the port that `fitting.port` names, of one of these kinds. A mirrored record on a fitting that is
   * not mirrored takes the port of the other hand too, which must be there.
   */
  const portOf = (
    named: Named,
    mirror: boolean,
    kinds: readonly DressingPort['kind'][],
  ): { readonly fitting: DressingFitting; readonly found: DressingPort } => {
    const [owner = '', key = ''] = named.name.split('.')
    const fitting = byId.get(owner)
    if (fitting === undefined) return fail(named.path, `Expected a fitting of this dressing, got ${owner}`)
    const own = ports.get(owner) ?? {}
    const had = Object.keys(own).join(', ')
    const [found] = hands(key, mirror && !fitting.mirror).map((hand) => {
      const port = ownEntry(own, hand)
      if (port === undefined) {
        return fail(named.path, `Expected a port of ${owner}, which has ${had === '' ? 'none' : had}; got ${hand}`)
      }
      return kinds.includes(port.kind)
        ? port
        : fail(named.path, `Expected a port of kind ${kinds.join(' or ')}, got the ${port.kind} ${owner}.${hand}`)
    })
    return found === undefined ? fail(named.path, `Expected a port of ${owner}`) : { fitting, found }
  }

  /** The rules of a kind that the shape of its fields cannot hold. */
  const checkKind = (fitting: DressingFitting, at: string): void => {
    const several =
      (fitting.kind === 'block' || fitting.kind === 'sheaveBox') && fitting.sheaves > 1
        ? 'sheaves'
        : fitting.kind === 'hookPlate' && fitting.hooks > 1
          ? 'hooks'
          : undefined
    if (several !== undefined && 'pitch' in fitting && fitting.pitch === undefined) {
      fail(`${at}.pitch`, `Expected the pitch between the ${several}`)
    }
    if (fitting.kind === 'block') {
      const needed = fitting.body === 'cheek' ? (['sheaveAt', 'base'] as const) : (['headToSheave', 'length'] as const)
      const missing = needed.find((key) => fitting[key] === undefined)
      if (missing !== undefined)
        fail(`${at}.${missing}`, `Expected ${missing} on a block whose body is ${fitting.body}`)
    }
    const held = fitting.kind === 'block' ? fitting.cam?.rope : fitting.kind === 'camCleat' ? fitting.rope : undefined
    if (held !== undefined && held[0] > held[1]) {
      fail(`${at}.${fitting.kind === 'block' ? 'cam.rope' : 'rope'}`, 'Expected the least rope, then the greatest')
    }
    if (fitting.kind === 'winch' && !(fitting.entryHeight <= fitting.drumTop && fitting.drumTop <= fitting.height)) {
      fail(`${at}.drumTop`, "Expected the drum's top between the height a rope lands at and the winch's height")
    }
  }

  /**
   * A face is a body axis made square to the spar, which fails where the spar runs along that axis: nearer along it
   * than across it, with the rig at rest.
   */
  const checkFace = (
    parts: readonly RigPart[],
    spar: { readonly id: string; readonly heel: string; readonly tip: string },
    face: keyof typeof AXIS,
    path: string,
  ): void => {
    const heel = nodeAtRestIn(parts, spar.heel)
    const tip = nodeAtRestIn(parts, spar.tip)
    const run = heel === undefined || tip === undefined ? 0 : (tip[AXIS[face]] - heel[AXIS[face]]) / distance(heel, tip)
    if (run * run > 0.5) {
      fail(path, `Expected a face the spar ${spar.id} has: it runs fore and aft, athwartships or up as that face looks`)
    }
  }

  // A spar's section is hers whatever is bent on, so the spar may be of the base rig or of any sail set.
  rigging.spars.forEach((section, i) => {
    const at = `spars.${String(i)}`
    const earlier = rigging.spars.findIndex((other) => other.spar === section.spar)
    if (earlier < i)
      fail(`${at}.spar`, `Expected one section a spar, got ${section.spar}, which spars.${String(earlier)} has`)
    const sets = [undefined, ...Object.keys(ship.rig.sailSets)]
    const found = sets.flatMap((set) => {
      const parts = rigParts(ship, set)
      const spar = parts.flatMap((part) => part.spars).find((candidate) => candidate.id === section.spar)
      return spar === undefined ? [] : [{ parts, spar }]
    })[0]
    if (found === undefined) return fail(`${at}.spar`, `Expected a spar of the rig, got ${section.spar}`)
    checkFace(found.parts, found.spar, section.face, `${at}.face`)
    const [heel, tip] = [nodeAtRestIn(found.parts, found.spar.heel), nodeAtRestIn(found.parts, found.spar.tip)]
    const length = heel === undefined || tip === undefined ? 0 : distance(heel, tip)
    if (section.ends[0] + section.ends[1] >= length) {
      fail(`${at}.ends`, `Expected ends that leave some of the spar's ${String(length)} m to draw`)
    }
  })

  const checkMount = (fitting: DressingFitting, at: string): void => {
    const { mount, mirror, sailSet: set } = fitting
    const here = `${at}.mount`
    const parts = rigParts(ship, set)
    if ('pad' in mount) {
      if (!pads.some((pad) => pad.id === mount.pad))
        fail(`${here}.pad`, `Expected a pad of this dressing, got ${mount.pad}`)
    } else if ('spar' in mount) {
      const spar = parts.flatMap((part) => part.spars).find((candidate) => candidate.id === mount.spar)
      if (spar === undefined) return fail(`${here}.spar`, `Expected a spar of ${rigOf(set)}, got ${mount.spar}`)
      if ((mount.at === undefined) === (mount.node === undefined)) {
        fail(`${here}.at`, 'Expected a share `at` of the spar or a `node` on it')
      }
      const on = mount.node === undefined ? undefined : rigNode(parts, mount.node)
      if (mount.node !== undefined && !(on?.kind === 'spar' && on.spar === mount.spar)) {
        fail(`${here}.node`, `Expected a node on the spar ${mount.spar}, got ${mount.node}`)
      }
      checkFace(parts, spar, mount.face, `${here}.face`)
    } else if ('point' in mount) {
      for (const named of nodesUnder(mount.point, `${here}.point`)) node(named.name, false, undefined, named.path)
    } else if ('track' in mount) {
      const track = byId.get(mount.track)
      if (track?.kind !== 'track') return fail(`${here}.track`, `Expected a track of this dressing, got ${mount.track}`)
      if ((mount.at === undefined) === (mount.node === undefined)) {
        fail(`${here}.at`, 'Expected a place `at` along the track or a `node` to ride at')
      }
      if (mount.at !== undefined && Math.abs(mount.at) > track.length / 2) {
        fail(`${here}.at`, `Expected a place on the track, within ${String(track.length / 2)} m of its middle`)
      }
      if (mount.node !== undefined) node(mount.node, mirror, set, `${here}.node`)
    } else if ('hang' in mount) {
      portOf({ path: `${here}.hang`, name: mount.hang }, mirror, ['pin'])
      if (mount.turnsTo !== undefined && byId.get(mount.turnsTo)?.kind !== 'block') {
        fail(`${here}.turnsTo`, `Expected a block of this dressing, got ${mount.turnsTo}`)
      }
    } else if ('float' in mount) {
      const rope = ropes.find((candidate) => candidate.id === mount.float)
      if (rope === undefined) return fail(`${here}.float`, `Expected a rope of this dressing, got ${mount.float}`)
      if (rope.belay === undefined || ownerOf(rope.belay) !== fitting.id) {
        fail(`${here}.float`, `Expected a rope that is belayed on ${fitting.id}, got ${mount.float}`)
      }
    } else if ('sail' in mount) {
      if (!parts.some((part) => part.sails.some((sail) => sail.id === mount.sail))) {
        fail(`${here}.sail`, `Expected a sail of ${rigOf(set)}, got ${mount.sail}`)
      }
    } else node(mount.node, mirror, set, `${here}.node`)
  }

  /** The fitting that holds this one, where one does. */
  const holderOf = ({ mount }: DressingFitting): DressingFitting | undefined =>
    'hang' in mount ? byId.get(ownerOf(mount.hang)) : 'track' in mount ? byId.get(mount.track) : undefined

  fittings.forEach((fitting, i) => {
    const at = `fittings.${String(i)}`
    sailSet(fitting.sailSet, at)
    finish(fitting.finish, `${at}.finish`)
    if (fitting.metal !== undefined) finish(fitting.metal, `${at}.metal`)
    if (fitting.kind === 'lamp') finish(fitting.lens, `${at}.lens`)
    checkKind(fitting, at)
    checkMount(fitting, at)
  })
  // A fitting stands where its holder puts it, so a ring of holders could never be placed.
  fittings.forEach((fitting, i) => {
    const trail = [fitting.id]
    for (let holder = holderOf(fitting); holder !== undefined; holder = holderOf(holder)) {
      trail.push(holder.id)
      if (holder === fitting) {
        fail(
          `fittings.${String(i)}.mount`,
          `Expected no ring of fittings that hold each other, got ${trail.join(' on ')}`,
        )
      }
      if (trail.length > fittings.length + 1) break
    }
  })

  /** The body that carries a fitting; a floating one is a body of its own. */
  const bodyOf = (fitting: DressingFitting): string => {
    const { mount } = fitting
    const parts = rigParts(ship, fitting.sailSet)
    const holder = holderOf(fitting)
    if ('spar' in mount) return sparBody(parts, mount.spar)
    if ('track' in mount && mount.node !== undefined) return nodeBody(parts, mount.node)
    if ('track' in mount || 'hang' in mount) return holder === undefined ? 'hull' : bodyOf(holder)
    if ('float' in mount) return `float:${fitting.id}`
    if ('sail' in mount) return `sail:${mount.sail}`
    return 'node' in mount ? nodeBody(parts, mount.node) : 'hull'
  }
  /**
   * m, the most a fitting's origin stands off the rig node its chain of holders starts at, summed from the written
   * offsets alone: a block under a boom hangs a strap's stand-off and a pin's height from its node.
   */
  const rootReach = (fitting: DressingFitting): number => {
    const { mount } = fitting
    if ('hang' in mount) {
      const holder = holderOf(fitting)
      const pin = ownEntry(ports.get(ownerOf(mount.hang)) ?? {}, mount.hang.split('.')[1] ?? '')
      return holder === undefined || pin === undefined ? 0 : size(placeOf(pin)) + rootReach(holder)
    }
    if ('spar' in mount) return mount.standOff + size(mount.offset)
    return 'track' in mount || 'float' in mount ? 0 : size(mount.offset)
  }

  wires.forEach((wire, i) => {
    const at = `wires.${String(i)}`
    sailSet(wire.sailSet, at)
    finish(wire.finish, `${at}.finish`)
    const parts = rigParts(ship, wire.sailSet)
    for (const named of nodesUnder(wire.path, `${at}.path`)) node(named.name, wire.mirror, wire.sailSet, named.path)
    // A wire that is always there may stand for a line of any set, as it may lie in the edge of a sail of any.
    const lined = wire.sailSet === undefined ? [ship.rig.base, ...Object.values(ship.rig.sailSets)] : parts
    wire.lines.forEach((line, k) => {
      if (!lined.some((part) => part.lines.some((candidate) => candidate.id === line))) {
        const among = wire.sailSet === undefined ? 'the base rig or of a sail set' : rigOf(wire.sailSet)
        fail(`${at}.lines.${String(k)}`, `Expected a line of ${among}, got ${line}`)
      }
    })
    wire.path.forEach((point, k) => {
      const here = `${at}.path.${String(k)}`
      if (Array.isArray(point) || 'node' in point) return
      if ('spar' in point && !parts.some((part) => part.spars.some((spar) => spar.id === point.spar))) {
        fail(`${here}.spar`, `Expected a spar of ${rigOf(wire.sailSet)}, got ${point.spar}`)
      }
      // A wire that is always there may lie in the edge of a sail of any set, while that set is bent on.
      const sets = wire.sailSet === undefined ? [ship.rig.base, ...Object.values(ship.rig.sailSets)] : parts
      if ('sail' in point && !sets.some((part) => part.sails.some((sail) => sail.id === point.sail))) {
        fail(`${here}.sail`, `Expected a sail of ${rigOf(wire.sailSet)} or of a sail set, got ${point.sail}`)
      }
    })
  })

  const routes = ropes.map((rope, i): Routed => {
    const at = `ropes.${String(i)}`
    const { mirror, sailSet: set, start, drive } = rope
    sailSet(set, at)
    const parts = rigParts(ship, set)
    const stops: Stop[] = []
    const stop = (portName: string, path: string, kinds: readonly DressingPort['kind'][]): DressingPort => {
      const { fitting, found } = portOf({ path, name: portName }, mirror, kinds)
      stops.push({
        body: bodyOf(fitting),
        reach: rootReach(fitting) + size(placeOf(found)),
        ...('float' in fitting.mount ? { float: fitting } : {}),
      })
      return found
    }

    if ('port' in start) stop(start.port, `${at}.start.port`, ['eye', 'hook'])
    else if ('node' in start) {
      node(start.node, mirror, set, `${at}.start.node`)
      stops.push({ body: nodeBody(parts, start.node), reach: 0 })
    } else if ('rope' in start) {
      if (start.rope === rope.id || !ropes.some((other) => other.id === start.rope)) {
        fail(`${at}.start.rope`, `Expected another rope of this dressing, got ${start.rope}`)
      }
    } else if (!wires.some((wire) => wire.id === start.wire)) {
      fail(`${at}.start.wire`, `Expected a wire of this dressing, got ${start.wire}`)
    }

    // The image's own start and drive are written in its own side's names, so they are looked up as they stand. Its
    // parts and its tail are not counted here: the purchase is checked on the written side, and the length of both
    // sides by the route solver, which lays each.
    const image = rope.mirrored
    if (image?.start !== undefined || image?.drive !== undefined) {
      if (!mirror) fail(`${at}.mirrored`, 'Expected a start or a drive of its own only on a rope that is mirrored')
      const own = image.start
      if (own !== undefined && 'port' in own) {
        portOf({ path: `${at}.mirrored.start.port`, name: own.port }, false, ['eye', 'hook'])
      } else if (own !== undefined && 'node' in own) node(own.node, false, set, `${at}.mirrored.start.node`)
      else if (own !== undefined && 'rope' in own && !ropes.some((other) => other.id === own.rope)) {
        fail(`${at}.mirrored.start.rope`, `Expected a rope of this dressing, got ${own.rope}`)
      } else if (own !== undefined && 'wire' in own && !wires.some((wire) => wire.id === own.wire)) {
        fail(`${at}.mirrored.start.wire`, `Expected a wire of this dressing, got ${own.wire}`)
      }
      const moved = image.drive
      if (
        typeof moved === 'object' &&
        'line' in moved &&
        !parts.some((part) => part.lines.some((l) => l.id === moved.line))
      ) {
        fail(`${at}.mirrored.drive.line`, `Expected a line of ${rigOf(set)}, got ${moved.line}`)
      }
      if (typeof moved === 'object' && 'slide' in moved) node(moved.slide, false, set, `${at}.mirrored.drive.slide`)
    }

    // A rope's centreline runs half its diameter outside the groove or the drum. On a sheave the arc is taken as the
    // half turn it has in a tackle; the true arc is the route solver's.
    const wraps = rope.route.map((step, k): number => {
      const here = `${at}.route.${String(k)}`
      if ('sheave' in step) {
        const found = stop(step.sheave, `${here}.sheave`, ['sheave'])
        return found.kind === 'sheave' ? PI * (found.radius + rope.diameter / 2) : 0
      }
      if ('drum' in step) {
        const found = stop(step.drum, `${here}.drum`, ['drum'])
        return found.kind === 'drum' ? step.turns * 2 * PI * (found.radius + rope.diameter / 2) : 0
      }
      if ('through' in step) {
        const found = stop(step.through, `${here}.through`, ['bullseye'])
        if (found.kind === 'bullseye' && rope.diameter > 2 * found.bore) {
          fail(
            `${here}.through`,
            `Expected a rope of at most ${String(2 * found.bore)} m through ${step.through}, got ${String(rope.diameter)}`,
          )
        }
      }
      if ('passBy' in step && !parts.some((part) => part.spars.some((spar) => spar.id === step.passBy))) {
        fail(`${here}.passBy`, `Expected a spar of ${rigOf(set)}, got ${step.passBy}`)
      }
      return 0
    })

    if (rope.belay === undefined) {
      const last = rope.route[rope.route.length - 1]
      if (last === undefined || !('hidden' in last)) {
        fail(`${at}.belay`, 'Expected a belay, or a route that ends on a hidden leg')
      }
      if (rope.tail !== undefined) fail(`${at}.tail`, 'Expected a tail only on a rope that is belayed')
    } else {
      const held = stop(rope.belay, `${at}.belay`, ['jaw', 'hook', 'eye'])
      if (held.kind === 'jaw' && (rope.diameter < held.rope[0] || rope.diameter > held.rope[1])) {
        fail(
          `${at}.belay`,
          `Expected a rope of ${String(held.rope[0])} to ${String(held.rope[1])} m for the jaw ${rope.belay}, got ${String(rope.diameter)}`,
        )
      }
    }
    if (rope.tail?.kind === 'hank') portOf({ path: `${at}.tail.on`, name: rope.tail.on }, mirror, ['hang'])
    else {
      rope.over.forEach((surface, k) => {
        structure.surface({ path: `${at}.over.${String(k)}`, name: surface })
      })
      rope.tail?.rest.forEach((surface, k) => {
        structure.surface({ path: `${at}.tail.rest.${String(k)}`, name: surface })
      })
    }
    rope.marks.forEach((mark, k) => {
      if (mark.at + mark.length > rope.length) fail(`${at}.marks.${String(k)}.at`, 'Expected a mark within the rope')
    })

    const routed = { stops, wraps: wraps.reduce((sum, wrap) => sum + wrap, 0) }
    if ((typeof drive === 'object' && 'line' in drive) !== (rope.slackIn !== undefined)) {
      fail(`${at}.slackIn`, 'Expected slackIn, span or tail, on a rope bound to a line and on no other')
    }
    if (drive === 'fixed') return { ...routed, values: [0], rest: 0, scale: 0, control: '' }
    const controls = parts.flatMap((part) => part.controls)
    if ('line' in drive) {
      const [line] = hands(drive.line, mirror).map(
        (hand) =>
          parts.flatMap((part) => part.lines).find((candidate) => candidate.id === hand) ??
          fail(`${at}.drive.line`, `Expected a line of ${rigOf(set)}, got ${hand}`),
      )
      if (line === undefined) return fail(`${at}.drive.line`, `Expected a line of ${rigOf(set)}`)
      const [first = '', last = first] = [line.path[0], line.path[line.path.length - 1]]
      const bound = {
        id: line.id,
        ends: [nodeBody(parts, first), nodeBody(parts, last)] as const,
        reach: lineReach(parts, line),
      }
      if ('fixed' in line.length) {
        return {
          ...routed,
          line: bound,
          values: [line.length.fixed],
          rest: line.length.fixed,
          scale: 1,
          control: line.id,
        }
      }
      const id = line.length.control
      const control = controls.find((candidate) => candidate.id === id)
      if (control === undefined) return fail(`${at}.drive.line`, `Expected the control of the line ${line.id}`)
      // The budget falls as the control lets out, but for a hidden leg that hauling lengthens; the span of a rope with
      // its slack in the tail stops growing at the line's reach, so the budget may turn there.
      const turn = control.min < bound.reach && bound.reach < control.max ? [bound.reach] : []
      return {
        ...routed,
        line: bound,
        values: [control.min, ...turn, control.max],
        rest: control.rest,
        scale: 1,
        control: id,
      }
    }
    const [slide] = hands(drive.slide, mirror).map((hand) => {
      const found = rigNode(parts, hand)
      return found?.kind === 'slide'
        ? found
        : fail(`${at}.drive.slide`, `Expected a slide node of ${rigOf(set)}, got ${hand}`)
    })
    const control = controls.find((candidate) => candidate.id === slide?.control)
    if (slide === undefined || control === undefined)
      return fail(`${at}.drive.slide`, 'Expected a slide node with its control')
    const [from, to] = [nodeAtRestIn(parts, slide.from), nodeAtRestIn(parts, slide.to)]
    const travel = from === undefined || to === undefined ? 0 : distance(from, to)
    return { ...routed, values: [control.min, control.max], rest: control.rest, scale: travel, control: control.id }
  })

  for (const line of Object.keys(rigging.purchases)) {
    const lines = [ship.rig.base, ...Object.values(ship.rig.sailSets)].flatMap((part) => part.lines)
    if (!lines.some((candidate) => candidate.id === line))
      fail(`purchases.${line}`, `Expected a line of this rig, got ${line}`)
  }

  /** The rope a floating fitting is placed by. */
  const placedBy = (float: DressingFitting | undefined): number =>
    float !== undefined && 'float' in float.mount
      ? ropes.findIndex((rope) => 'float' in float.mount && rope.id === float.mount.float)
      : -1
  /**
   * The metres of this rope that pass its belay for each metre its line lets out: one for each part that runs from one
   * end of the line to the other, the gain of each hidden leg, and for a part that runs to a floating block the
   * travel of the rope that places the block, since the block moves that much against the end its tackle stands on.
   */
  const travel = (index: number, depth: number): number => {
    const [rope, routed] = [ropes[index], routes[index]]
    if (rope === undefined || routed?.line === undefined || depth > ropes.length) return 0
    const [a, b] = routed.line.ends
    const weigh = (stop: Stop): number => {
      const placer = placedBy(stop.float)
      return placer < 0 || placer === index ? 1 : travel(placer, depth + 1)
    }
    const sides = routed.stops.filter((stop) => stop.body === a || stop.body === b || stop.float !== undefined)
    const crossed = sides.reduce((sum, stop, k) => {
      const before = sides[k - 1]
      return before === undefined || before.body === stop.body ? sum : sum + Math.max(weigh(before), weigh(stop))
    }, 0)
    return rope.route.reduce((sum, step) => sum + ('hidden' in step ? Math.abs(step.gain) : 0), crossed)
  }

  ropes.forEach((rope, i) => {
    const at = `ropes.${String(i)}`
    const routed = routes[i]
    if (routed === undefined) return
    const { line } = routed
    // The rope a hand hauls is the one that is belayed and places no block: a strop ends on its block and a standing
    // part on a hidden cascade, and neither is the tackle's count.
    const hauled =
      rope.belay !== undefined && !fittings.some(({ mount }) => 'float' in mount && mount.float === rope.id)
    if (line !== undefined && hauled) {
      const quoted = ownEntry(rigging.purchases, line.id)
      if (quoted === undefined) {
        return fail(`${at}.drive.line`, `Expected the purchase the rig quotes for the line ${line.id}, under purchases`)
      }
      const counted = travel(i, 0)
      if (counted !== quoted.parts) {
        fail(
          `${at}.route`,
          `Expected ${String(quoted.parts)} parts, the purchase quoted for the line ${line.id}; the route counts ${String(counted)}`,
        )
      }
    }

    const floats = routed.stops.some((stop) => stop.float !== undefined)
    /** m, the least of the rope its route takes with its control at this value. */
    const taken = (value: number): number => {
      const hidden = rope.route.reduce(
        (sum, step) =>
          'hidden' in step
            ? sum + Math.max(0, step.hidden + step.gain * (value - (step.at ?? routed.rest)) * routed.scale)
            : sum,
        0,
      )
      // A line never spans more than its length, and with the slack in the tail no more than its ends can part. Each
      // part between the two ends is shorter than the span by no more than its two ports stand off their nodes.
      const span = line === undefined ? 0 : rope.slackIn === 'tail' ? Math.min(value, line.reach) : value
      const sides = line === undefined || floats ? [] : routed.stops.filter(({ body }) => line.ends.includes(body))
      const run = sides.reduce((sum, stop, k) => {
        const before = sides[k - 1]
        return before === undefined || before.body === stop.body
          ? sum
          : sum + Math.max(0, span - before.reach - stop.reach)
      }, 0)
      return rope.start.takes + routed.wraps + hidden + run
    }
    for (const value of routed.values) {
      const used = taken(value)
      if (used > rope.length) {
        const where = routed.control === '' ? '' : ` over the range of ${routed.control}: with it at ${String(value)}`
        fail(
          `${at}.length`,
          `Expected a tail of 0 or more${where}, the route takes ${used.toFixed(3)} m of the rope's ${String(rope.length)}`,
        )
      }
    }
  })
}
