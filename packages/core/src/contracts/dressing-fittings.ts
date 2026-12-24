import * as v from 'valibot'
import {
  finite,
  fraction,
  name,
  Point2Schema,
  Point3Schema,
  port,
  positive,
  radius,
  SourcesSchema,
  text,
  ViewSchema,
} from './dressing-fields.ts'
import { type Vec3, Vec3Schema } from './scenario.ts'

// The hardware of a dressing: pads, fittings and wires. A fitting is one of a closed set of parametric kinds. The kind
// says which ports it has and where they lie, so the kinds are the contract's and not data: the reference check, the
// mesh a renderer builds and the route a rope takes all read the same ports from the same figures (dressingPorts). A
// maker's part is a set of figures for a kind, which is data: a ship spreads it into its fittings.
//
// A fitting's own frame is right-handed, metres: the origin at its mount point, +x forward, +y to port and +z up out
// of what it stands on. Every port is given in that frame and moves with the fitting. The mount places the frame and
// turns it (MountSchema). `mirror` draws the fitting again reflected in the centreplane, its frame and ports with it,
// and leaves the turn of a winch as it is, since both winches of a pair turn the same way.

const direction = v.pipe(
  Vec3Schema,
  v.check(([x, y, z]) => x * x + y * y + z * z > 0, 'Expected a direction, not [0, 0, 0]'),
)
const pair = v.strictTuple([finite, finite])
const count = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(8))
/** rad, a turn of the frame about its own +z, positive from forward toward port. */
const heading = v.optional(finite, 0)
/** m, from the mount's point to the origin, along the frame's own axes. */
const offset = v.optional(Vec3Schema, [0, 0, 0])

/**
 * A side of a spar, named by the body axis it faces with the rig at rest: `fore` +x, `aft` -x, `port` +y, `starboard`
 * -y, `top` +z, `bottom` -z. The axis is made square to the spar, so a mast has no top and a boom no fore.
 */
export const FaceSchema = v.picklist(['fore', 'aft', 'port', 'starboard', 'top', 'bottom'])

/**
 * The section a spar is drawn with where it is not round: an oval `widths[0]` m through the named face and
 * `widths[1]` m square to that and to the spar, the face laid square to the spar with the rig at rest as a spar mount
 * lays its own. A mast 116 mm fore and aft and 80 mm athwartships is `face: 'fore', widths: [0.116, 0.08]`, and a
 * fitting on its side stands on the drawn surface at a `standOff` of 0.04. A spar with no entry is drawn round, of
 * the rig's diameter, from its heel to its tip. The look only: the rig's own figures for the spar are the simulation's and are not read here.
 */
export const SparSectionSchema = v.strictObject({
  /** A spar of the base rig or of a sail set; at most one entry a spar. */
  spar: text,
  face: FaceSchema,
  widths: v.strictTuple([positive, positive]),
  /**
   * m, how far short of its heel and of its tip the drawn spar stops, closed at each: a boom drawn from the after
   * side of its gooseneck and not from the mast's axis, where its heel node is, is `[0.075, 0]`. The spar's line and
   * all that stands on it are untouched; only the tube is shorter.
   */
  ends: v.optional(v.strictTuple([radius, radius]), [0, 0]),
  src: SourcesSchema,
})

export const SparSectionsSchema = v.array(SparSectionSchema)

/** A place of a pad, seen from its view: two coordinates, or a rig node's own two. */
const PadPointSchema = v.union([Point2Schema, v.strictObject({ node: text })], 'Expected a point [a, b] or { node }')

/**
 * A place on a surface for a fitting to stand on. The view gives two coordinates as an outline's does; the surface
 * gives the third and the normal, so a pad cannot leave its surface. `at` is a point; `along` is a line, for a track.
 *
 * The pad's frame: +z the surface's normal, on the side the pad is seen from; +x the bow's direction laid into the
 * surface. A line's frame stands at its middle with +y along it from its first point to its second, and +x square to
 * that in the surface, so a track lies along its pad's +y.
 */
const PadSchema = v.strictObject({
  /** Unique among the dressing's names. */
  id: name,
  /** There again reflected in the centreplane; the name covers both. */
  mirror: v.optional(v.boolean(), false),
  on: name,
  from: ViewSchema,
  at: v.optional(PadPointSchema),
  along: v.optional(v.strictTuple([PadPointSchema, PadPointSchema])),
  src: SourcesSchema,
})

/**
 * How a fitting is held, which places its frame and turns it.
 *
 * `pad`: the pad's frame.
 * `spar`: the origin `standOff` m out from the spar's axis through the named face, at the share `at` of the spar or
 * at a node on it. +x runs from heel to tip and +z out of the face. The spar carries the frame rigidly, swing and bend
 * alike, as it carries a rig node's offset.
 * `node`: the origin at a rig node, the frame the body's own; the node's body carries it.
 * `point`: the origin at a point of the hull, +z along `up` and +x the bow's direction made square to it.
 * `track`: on the top of a track fitting, in the track's frame, at `at` m along its +y from its middle, or riding at
 * the point of the track nearest a rig node. The node stands for the car's pin; the track gives the height.
 * `hang`: on a pin of another fitting, turning to its ropes. +z points from the load to the pin, the load being the
 * sum of the directions of the rope parts that leave it. +y, the sheaves' axis, is the parent's +y made square to
 * that; with `turnsTo` it is the +y of the named fitting instead, so a block under a boom lines its sheaves up with
 * the block below it, however the boom stands. `swivel` turns a single sheave into the plane of its two parts. With
 * its ropes slack it takes its `rest`: hanging by gravity, or standing along the parent's +z.
 * `float`: on the end of a rope of fixed length, as a hanging block with nothing to hang on; the rope's length places
 * it.
 * `sail`: on a sail's edge A or B at a share of the way from its foot corner to its head corner, moving with the cloth.
 * +z is the cloth's face that is to port with the sail on the centreline and +x the bow's direction laid into the
 * cloth; `offset` moves the origin along those, so an eye in a luff that slides in a mast stands abaft the mast.
 *
 * `heading` turns the frame about its own +z last; `offset` then moves the origin along the turned axes.
 */
const MountSchema = v.union(
  [
    v.strictObject({ pad: name, heading, offset }),
    v.strictObject({
      spar: text,
      at: v.optional(fraction),
      node: v.optional(text),
      face: FaceSchema,
      standOff: v.optional(radius, 0),
      heading,
      offset,
    }),
    v.strictObject({ node: text, heading, offset }),
    v.strictObject({ point: Point3Schema, up: v.optional(direction, [0, 0, 1]), heading, offset }),
    v.strictObject({ track: name, at: v.optional(finite), node: v.optional(text) }),
    v.strictObject({
      hang: port,
      rest: v.picklist(['hang', 'stand']),
      turnsTo: v.optional(name),
      swivel: v.optional(v.boolean(), false),
    }),
    v.strictObject({ float: name }),
    v.strictObject({ sail: text, edge: v.picklist(['a', 'b']), at: fraction, offset }),
  ],
  'Expected a mount: { pad }, { spar, face }, { node }, { point }, { track }, { hang, rest }, { float } or { sail, edge, at }',
)

const fittingFields = {
  /** Unique among the dressing's names. */
  id: name,
  mirror: v.optional(v.boolean(), false),
  /** The sail set it is rigged with: drawn when that set is bent on. Always there when absent. */
  sailSet: v.optional(text),
  mount: MountSchema,
  finish: name,
  /** The finish of its pins, shackles and rivets where they are of another material than its body. */
  metal: v.optional(name),
  /** m, the rounding of its edges. */
  edgeRadius: v.optional(radius),
  src: SourcesSchema,
}

/** A cam cleat carried by a block: the jaw at `at`, the rope hauled through it along `direction`. */
const CamSchema = v.strictObject({
  at: Vec3Schema,
  direction,
  /** m, the least and the greatest rope the cams hold. */
  rope: v.strictTuple([positive, positive]),
  /** m, the cleat's own size: along the rope, across it, high. */
  body: v.optional(v.strictTuple([positive, positive, positive])),
  /** m, the jaw over the cleat's foot. */
  jawHeight: v.optional(positive),
  arm: v.optional(v.strictObject({ width: positive, thickness: positive })),
})

/**
 * A block. `open` hangs from its head pin at the origin, its sheaves `headToSheave` down its -z, side by side along
 * +y; with a `head` it has the port `eye` there. `upright` stands on its base, the sheaves `headToSheave` up its +z. `cheek` lies on its base, its sheaves at
 * `sheaveAt` and stacked along +z, which is their axis. Sheaves lie `pitch` apart, the first to +y (to +z on a cheek).
 */
const BlockSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('block'),
  body: v.picklist(['open', 'upright', 'cheek']),
  sheaves: count,
  /** m, over the sheave's rim. */
  sheaveDiameter: positive,
  /** m, from the sheave's axis to the bottom of its groove. */
  grooveRadius: positive,
  pitch: v.optional(positive),
  headToSheave: v.optional(positive),
  /** m, the maker's length from the head to the far end. */
  length: v.optional(positive),
  sheaveAt: v.optional(Vec3Schema),
  /** m, a cheek's base along x and y, its corners' rounding and its thickness. */
  base: v.optional(v.strictObject({ size: v.strictTuple([positive, positive]), corner: radius, thickness: positive })),
  height: v.optional(positive),
  /** A ring for a rope's dead end: its centre, the ring's inner radius and its rod's radius, m. */
  becket: v.optional(v.strictObject({ at: Vec3Schema, inner: positive, rod: positive })),
  cam: v.optional(CamSchema),
  ratchet: v.optional(v.boolean(), false),
  /** m, the cheeks: a disc round each sheave with a hub, and the neck up to the head. */
  cheek: v.optional(v.strictObject({ radius: positive, thickness: positive, hubRadius: positive, neck: radius })),
  /** m, the shackle or swivel post at the head: its pin's diameter, its bow's and its width. */
  head: v.optional(v.strictObject({ pin: positive, bow: positive, width: positive })),
})

/** Sheaves let into a spar or a deck: `pitch` apart along their axis, centred on `sheaveAt`. */
const SheaveBoxSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('sheaveBox'),
  sheaves: count,
  sheaveDiameter: positive,
  grooveRadius: positive,
  pitch: v.optional(positive),
  sheaveAt: v.optional(Vec3Schema, [0, 0, 0]),
  axis: v.optional(direction, [0, 1, 0]),
  slotLength: positive,
  slotWidth: positive,
  plate: v.optional(v.strictObject({ size: v.strictTuple([positive, positive]), thickness: positive })),
})

/** A cam cleat on its own base: the jaw `jawHeight` over the origin, the rope hauled through along `direction`. */
const CamCleatSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('camCleat'),
  /** m, across the rope, the two cams side by side. */
  length: positive,
  /** m, along the rope. */
  width: positive,
  height: positive,
  jawHeight: positive,
  rope: v.strictTuple([positive, positive]),
  direction: v.optional(direction, [1, 0, 0]),
  fairlead: v.optional(v.picklist(['none', 'wire']), 'none'),
  /** Where a hank of tail hangs from it. */
  hang: v.optional(Vec3Schema),
})

const HornCleatSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('hornCleat'),
  length: positive,
  height: positive,
  hornRadius: positive,
  base: v.strictTuple([positive, positive]),
})

/**
 * A winch: its drum's axis is +z from the origin at its base. A rope lands `entryHeight` up and climbs a diameter a
 * turn, never past `drumTop`. `turn` is the way the drum turns seen from above, and a mirrored winch keeps it.
 */
const WinchSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('winch'),
  baseDiameter: positive,
  drumRadius: positive,
  height: positive,
  entryHeight: positive,
  drumTop: positive,
  turn: v.picklist(['clockwise', 'anticlockwise']),
})

/** A ring on a base: `width` and `height` inside, its centre half its height over the origin, its plane square to `normal`. */
const EyeSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('eye'),
  rodRadius: positive,
  width: positive,
  height: positive,
  base: v.picklist(['none', 'plate', 'bolt']),
  normal: v.optional(direction, [0, 1, 0]),
})

/** A ring a rope passes through and bends on: a deck bush, an exit, a fairlead. Its centre is half its height up unless `at` says. */
const BullseyeSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('bullseye'),
  /** m, the hole's diameter. */
  bore: positive,
  outerDiameter: positive,
  height: positive,
  lipRadius: positive,
  /** m, the gap of an open fairlead; 0 is a closed ring. */
  opening: v.optional(radius, 0),
  axis: v.optional(direction, [0, 0, 1]),
  at: v.optional(Vec3Schema),
})

/** A plate with hooks standing `reach` out of it along +z, `pitch` apart along x, the first aft. */
const HookPlateSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('hookPlate'),
  length: positive,
  width: positive,
  thickness: positive,
  hooks: count,
  pitch: v.optional(positive),
  reach: positive,
  hang: v.optional(Vec3Schema),
})

/** A track: `length` along its own +y, centred on the origin, its top `height` up. What rides it mounts on it by name. */
const TrackSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('track'),
  width: positive,
  height: positive,
  length: positive,
  holePitch: positive,
  /** m, from the track's end to its first hole. */
  firstHole: v.optional(radius),
  hole: v.optional(v.strictObject({ radius: positive, depth: positive })),
  /** m, the waist of the section: its width, and the heights it runs between with its rounding. */
  waist: v.optional(v.strictObject({ width: positive, from: positive, to: positive, radius })),
})

/**
 * A car on a track: `length` along the track and `width` across it, the origin on the track's top. Its pin stands
 * `pinHeight` up. End sheaves lie `at` m either way along the track with their axes up: `sheavePort` to +y,
 * `sheaveStarboard` to -y.
 */
const CarSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('car'),
  length: positive,
  width: positive,
  height: positive,
  pinHeight: positive,
  /** m, how much of the height stands over the track's top; the rest hangs down both sides of it. */
  overTrack: v.optional(positive),
  endSheaves: v.optional(
    v.strictObject({ grooveRadius: positive, diameter: positive, thickness: positive, at: positive, height: finite }),
  ),
  toggle: v.optional(v.strictObject({ width: positive, length: positive, pin: positive })),
  ears: v.optional(v.strictObject({ width: positive, thickness: positive })),
})

const FlatPointSchema = v.union(
  [pair, v.strictObject({ at: pair, radius })],
  'Expected a point [x, y] or a corner { at, radius }',
)

/**
 * A plate drawn flat, [x, y] in its own frame with its outer face at z 0, and folded. A bend's line runs across the
 * plate along the axis `across` at the value `at` of the other; the part beyond it turns by `angle`, rad, toward -z,
 * round `radius`. A hole is a pin others hang on by its name, as long as no bend lies between it and the origin.
 */
const PlateSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('plate'),
  outline: v.pipe(v.array(FlatPointSchema), v.minLength(3)),
  thickness: positive,
  bends: v.optional(v.array(v.strictObject({ across: v.picklist(['x', 'y']), at: finite, angle: finite, radius })), []),
  holes: v.optional(v.record(name, v.strictObject({ at: pair, radius: positive })), {}),
  /** The heads of the rivets or bolts that hold it, m. */
  fixings: v.optional(v.strictObject({ radius: positive, height: positive, at: v.array(pair) })),
})

/** A tube from the origin to `to`, of an oval section with these two axes, m: a spreader, a pole end. */
const TubeSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('tube'),
  section: v.strictTuple([positive, positive]),
  to: direction,
  /** m, the length of its end cap. */
  tip: v.optional(radius),
})

const LampSchema = v.strictObject({
  ...fittingFields,
  kind: v.literal('lamp'),
  length: positive,
  width: positive,
  height: positive,
  /** The finish of its lens, one of the dressing's: a lens is a surface as any other, and no colour of its own. */
  lens: name,
})

const FittingSchema = v.variant('kind', [
  BlockSchema,
  SheaveBoxSchema,
  CamCleatSchema,
  HornCleatSchema,
  WinchSchema,
  EyeSchema,
  BullseyeSchema,
  HookPlateSchema,
  TrackSchema,
  CarSchema,
  PlateSchema,
  TubeSchema,
  LampSchema,
])

/**
 * A point of a wire's path: a point of the hull, a rig node, a point on a spar, which follows the spar as it bends,
 * or a sail's whole edge, which the wire lies in from the edge's foot corner to its head corner. A wire that is
 * always there may name the edge of a sail of any set: it lies in that edge while the set is bent on and runs straight
 * past the point when it is not, as a forestay does with and without its jib.
 */
const WirePointSchema = v.union(
  [
    Point3Schema,
    v.strictObject({ node: text, offset }),
    v.strictObject({ spar: text, at: fraction, offset }),
    v.strictObject({ sail: text, edge: v.picklist(['a', 'b']) }),
  ],
  'Expected a point [x, y, z], { node }, { spar, at } or { sail, edge }',
)

const TerminalSchema = v.strictObject({
  kind: v.picklist(['tee', 'swagedEye', 'turnbuckle']),
  /** m, along the wire's last leg, taken out of the wire. */
  length: v.optional(positive),
  diameter: v.optional(positive),
})

/**
 * Standing rigging: straight from point to point, with no purchase, no belay and no slack to coil. With a `length`
 * the wire is that long from its first point toward its last and ends short of it, where a rope may start on its end.
 */
const WireSchema = v.strictObject({
  /** Unique among the dressing's names. */
  id: name,
  mirror: v.optional(v.boolean(), false),
  sailSet: v.optional(text),
  /** m. */
  diameter: positive,
  finish: name,
  path: v.pipe(v.array(WirePointSchema), v.minLength(2)),
  /**
   * The simulated lines this wire is the look of: the rig's own plain drawing of each is left out while the wire is
   * rigged, as it is for a line a rope is led for. A forestay through a jib's luff stands for the line from the jib's
   * head to the hounds. A wire with no `sailSet` may name the lines of any set.
   */
  lines: v.optional(v.array(text), []),
  length: v.optional(positive),
  ends: v.optional(v.strictObject({ start: v.optional(TerminalSchema), end: v.optional(TerminalSchema) }), {}),
  src: SourcesSchema,
})

export const PadsSchema = v.array(PadSchema)
export const FittingsSchema = v.array(FittingSchema)
export const WiresSchema = v.array(WireSchema)

export type DressingSparSection = v.InferOutput<typeof SparSectionSchema>
export type DressingPad = v.InferOutput<typeof PadSchema>
export type DressingFitting = v.InferOutput<typeof FittingSchema>
export type DressingWire = v.InferOutput<typeof WireSchema>

/** The rim of a winch's base: where its skirt, a quarter round up to the drum at the entry's height, starts. */
const winchRim = (
  baseDiameter: number,
  drumRadius: number,
  entryHeight: number,
): { radius: number; height: number } => {
  const radius = Math.max(baseDiameter / 2, drumRadius)
  return { radius, height: entryHeight - Math.min(radius - drumRadius, entryHeight) }
}

/**
 * Where a rope or another fitting meets a fitting, in the fitting's own frame, m, every direction of unit length.
 *
 * `sheave`: `radius` is to the bottom of the groove; a rope's centreline runs half its diameter outside it, in the
 * plane through `centre` square to `axis`. A route's sense is right-handed about `axis`.
 * `drum`: a helix about `axis` from `centre` at the base, starting `entry` up and never past `top`.
 * `jaw`: the rope passes `point` along `direction` and is held there; `rope` is the least and greatest diameter held.
 * `eye`: a dead end on the inside of a ring of inner radius `inner` and rod radius `rod`, in the plane square to `normal`.
 * `bullseye`: the rope passes through a hole of radius `bore` and bends on a lip of radius `lip`.
 * `hook`: as an eye, open toward `direction`. `hang`: a hank of tail hangs from the point.
 * `pin`: what a hanging fitting is held by.
 */
export type DressingPort =
  | { readonly kind: 'sheave'; readonly centre: Vec3; readonly axis: Vec3; readonly radius: number }
  | {
      readonly kind: 'drum'
      readonly centre: Vec3
      readonly axis: Vec3
      readonly radius: number
      readonly entry: number
      readonly top: number
      readonly turn: 'clockwise' | 'anticlockwise'
      /**
       * The edge of the base a rope led down off the drum goes out over: its radius from the axis and its height
       * along it. The base is as broad as written and never narrower than the drum, and its skirt rises to the drum
       * at `entry` as a quarter round, as large as the base's spread and the entry's height allow.
       */
      readonly rim: { readonly radius: number; readonly height: number }
    }
  | { readonly kind: 'jaw'; readonly point: Vec3; readonly direction: Vec3; readonly rope: readonly [number, number] }
  | { readonly kind: 'eye'; readonly centre: Vec3; readonly normal: Vec3; readonly inner: number; readonly rod: number }
  | {
      readonly kind: 'bullseye'
      readonly centre: Vec3
      readonly axis: Vec3
      readonly bore: number
      readonly lip: number
    }
  | { readonly kind: 'hook'; readonly point: Vec3; readonly direction: Vec3 }
  | { readonly kind: 'hang'; readonly point: Vec3 }
  | { readonly kind: 'pin'; readonly point: Vec3 }

type Entry = readonly [string, DressingPort]

const entry = (key: string, found: DressingPort): Entry => [key, found]
const LETTERS = 'ABCDEFGH'
/** `sheave` for the only one, `sheaveA`, `sheaveB` and on for several. */
const lettered = (stem: string, of: number, i: number): string => (of === 1 ? stem : `${stem}${LETTERS.charAt(i)}`)
const each = (of: number): readonly number[] => Array.from({ length: of }, (_, i) => i)
/** Where the i-th of several lies along their line, `pitch` apart and centred, the first on the positive side. */
const spaced = (of: number, pitch: number, i: number): number => ((of - 1) / 2 - i) * pitch
const unitOf = ([x, y, z]: Vec3): Vec3 => {
  const length = Math.sqrt(x * x + y * y + z * z)
  return [x / length, y / length, z / length]
}
const hangOf = (point: Vec3 | undefined): readonly Entry[] =>
  point === undefined ? [] : [['hang', { kind: 'hang', point }]]

const blockPorts = (block: Extract<DressingFitting, { kind: 'block' }>): readonly Entry[] => {
  const { sheaves, pitch = 0, grooveRadius, becket, cam, head } = block
  const lying = block.body === 'cheek'
  const [x, y, z] = block.sheaveAt ?? [0, 0, 0]
  const drop = (block.body === 'upright' ? 1 : -1) * (block.headToSheave ?? 0)
  return [
    ...each(sheaves).map((i): Entry => {
      const centre: Vec3 = lying ? [x, y, z + spaced(sheaves, pitch, i)] : [0, spaced(sheaves, pitch, i), drop]
      return [
        lettered('sheave', sheaves, i),
        { kind: 'sheave', centre, axis: lying ? [0, 0, 1] : [0, 1, 0], radius: grooveRadius },
      ]
    }),
    // A rope is made fast to a hanging block by the shackle at its head, which is how a strop carries a floating block.
    ...(head === undefined || block.body !== 'open'
      ? []
      : [
          entry('eye', { kind: 'eye', centre: [0, 0, 0], normal: [0, 1, 0], inner: head.width / 2, rod: head.bow / 2 }),
        ]),
    ...(becket === undefined
      ? []
      : [
          entry('becket', {
            kind: 'eye',
            centre: becket.at,
            normal: lying ? [0, 0, 1] : [0, 1, 0],
            inner: becket.inner,
            rod: becket.rod,
          }),
        ]),
    ...(cam === undefined
      ? []
      : [entry('jaw', { kind: 'jaw', point: cam.at, direction: unitOf(cam.direction), rope: cam.rope })]),
  ]
}

/** A hole is on the plate's flat base when no bend's line lies between it and the origin. */
const onBase = (plate: Extract<DressingFitting, { kind: 'plate' }>, [x, y]: readonly [number, number]): boolean =>
  plate.bends.every(({ across, at }) => {
    const reach = across === 'x' ? y : x
    return Math.min(0, reach) > at || at > Math.max(0, reach)
  })

const portEntries = (fitting: DressingFitting): readonly Entry[] => {
  switch (fitting.kind) {
    case 'block':
      return blockPorts(fitting)
    case 'sheaveBox': {
      const { sheaves, pitch = 0, sheaveAt, grooveRadius } = fitting
      const axis = unitOf(fitting.axis)
      return each(sheaves).map((i): Entry => {
        const along = spaced(sheaves, pitch, i)
        const centre: Vec3 = [
          sheaveAt[0] + axis[0] * along,
          sheaveAt[1] + axis[1] * along,
          sheaveAt[2] + axis[2] * along,
        ]
        return [lettered('sheave', sheaves, i), { kind: 'sheave', centre, axis, radius: grooveRadius }]
      })
    }
    case 'camCleat':
      return [
        [
          'jaw',
          { kind: 'jaw', point: [0, 0, fitting.jawHeight], direction: unitOf(fitting.direction), rope: fitting.rope },
        ],
        ...hangOf(fitting.hang),
      ]
    case 'winch':
      return [
        [
          'drum',
          {
            kind: 'drum',
            centre: [0, 0, 0],
            axis: [0, 0, 1],
            radius: fitting.drumRadius,
            entry: fitting.entryHeight,
            top: fitting.drumTop,
            turn: fitting.turn,
            rim: winchRim(fitting.baseDiameter, fitting.drumRadius, fitting.entryHeight),
          },
        ],
      ]
    case 'eye':
      return [
        [
          'eye',
          {
            kind: 'eye',
            centre: [0, 0, fitting.height / 2],
            normal: unitOf(fitting.normal),
            inner: Math.min(fitting.width, fitting.height) / 2,
            rod: fitting.rodRadius,
          },
        ],
      ]
    case 'bullseye':
      return [
        [
          'bullseye',
          {
            kind: 'bullseye',
            centre: fitting.at ?? [0, 0, fitting.height / 2],
            axis: unitOf(fitting.axis),
            bore: fitting.bore / 2,
            lip: fitting.lipRadius,
          },
        ],
      ]
    case 'hookPlate': {
      const { hooks, pitch = 0, reach } = fitting
      return [
        ...each(hooks).map((i): Entry => [
          lettered('hook', hooks, i),
          { kind: 'hook', point: [-spaced(hooks, pitch, i), 0, reach], direction: [0, 0, 1] },
        ]),
        ...hangOf(fitting.hang),
      ]
    }
    case 'car': {
      const { endSheaves: ends, pinHeight } = fitting
      const sheave = (side: 1 | -1): DressingPort => ({
        kind: 'sheave',
        centre: [0, side * (ends?.at ?? 0), ends?.height ?? 0],
        axis: [0, 0, 1],
        radius: ends?.grooveRadius ?? 0,
      })
      return [
        ['pin', { kind: 'pin', point: [0, 0, pinHeight] }],
        ...(ends === undefined ? [] : [entry('sheavePort', sheave(1)), entry('sheaveStarboard', sheave(-1))]),
      ]
    }
    case 'plate':
      return Object.entries(fitting.holes).flatMap(([hole, { at }]): Entry[] =>
        onBase(fitting, at) ? [[hole, { kind: 'pin', point: [at[0], at[1], 0] }]] : [],
      )
    case 'hornCleat':
    case 'track':
    case 'tube':
    case 'lamp':
      return []
  }
}

/**
 * A fitting's ports by name, in its own frame: the one place the kinds' figures become geometry, read alike by the
 * reference check, by the mesh a renderer builds and by the route a rope takes.
 */
export const dressingPorts = (fitting: DressingFitting): Readonly<Record<string, DressingPort>> =>
  Object.fromEntries(portEntries(fitting))
