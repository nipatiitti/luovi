import * as v from 'valibot'
import {
  checkSources,
  children,
  ColourSchema,
  CoordinateSchema,
  fail,
  finite,
  fraction,
  isList,
  isRecord,
  name,
  type Named,
  OutlinePointSchema,
  Point2Schema,
  Point3Schema,
  positive,
  radius,
  SourcesSchema,
  text,
  under,
  unit,
  ViewSchema,
} from './dressing-fields.ts'
import { FittingsSchema, PadsSchema, SparSectionsSchema, WiresSchema } from './dressing-fittings.ts'
import { nodeFault } from './dressing-rig.ts'
import { checkRigging, PurchasesSchema, RopesSchema } from './dressing-ropes.ts'
import { ownEntry, parseContract } from './parse.ts'
import { Vec3Schema } from './scenario.ts'
import type { ShipDefinition } from './ship.ts'

// Dressing contract version 1: the look of one ship above her hull shell, which only a renderer reads. Deck, cabin,
// cockpit and trim are parts made by a closed set of operations (loft, sweep, extrude, revolve, opening) and painted in
// named finishes; a region repaints part of a surface. Her hardware stands on pads on those surfaces and on her rig
// (dressing-fittings.ts), and her ropes are led through its ports (dressing-ropes.ts). A dressing is authored as data under
// packages/data/src/ships/<id>/dressing/, expanded to triangles at load by render-ship and never baked. Nothing in it
// reaches the simulation: no mass, no force and no state comes from a part.
//
// Body frame of the ship's drawing: x forward, y to port, z up, metres and radians. A part is written once, to port
// where it has a side, and `mirror` draws it again reflected in the centreplane.
//
// Every figure is sourced: each part and each finish carries `src`, a map from a dotted field path to where its
// numbers come from, and '*' covers what no nearer key does. An estimate starts "Estimate:", as in the authored ship.
// What only the authored ship holds (a centreline deck height, a mass item's rod path) is read by the dressing source
// inside the data package and arrives here as numbers; what the ship definition holds (the sheer, a rig node, a
// control) is named and resolved at load.

/** Bumped on a breaking change, with a migration for the dressings already authored. */
export const DRESSING_VERSION = 1

/** [x, z] on the centreplane, m. */
const ProfilePointSchema = v.strictTuple([finite, finite])

/**
 * A closed outline on a surface: drawn here, or another part's outline (an extrude's, an opening's or a region's, with
 * its view), or the footprint of a loft on a surface it lands on. `offset` moves every point out along the outline's
 * own normal, m, in when negative.
 *
 * A footprint is the plan area a loft's foot lines on that surface enclose: between its two feet where both edges land
 * there, between its one foot and that foot's mirror image where the loft is mirrored, closed straight across at the
 * ends of the lines. It is seen from above.
 */
const OutlineSchema = v.union([
  v.strictObject({ from: ViewSchema, points: v.pipe(v.array(OutlinePointSchema), v.minLength(3)) }),
  v.strictObject({ outlineOf: name, offset: v.optional(finite, 0) }),
  v.strictObject({ footprintOf: name, on: name, offset: v.optional(finite, 0) }),
])

/** A point that lies on another surface at half-breadth `y`, seen from above, and takes its height from it. */
const LandingSchema = v.strictObject({
  y: CoordinateSchema,
  landsOn: name,
  /** m, the radius of the hollow the loft runs into the surface with. */
  fillet: positive,
})

/**
 * A point of a strip, [y, z] at the section's x.
 *
 * A bare pair: the strip passes through it smoothly, or ends there.
 * `between`: a point passed through, given as the share of the way from the strip's start to its end, y and z apart,
 * so a camber is written once for sections of any breadth. Never a strip's start or end.
 * `on`: the point of a hull curve at this x. Between two sections that both put the point on the curve the edge
 * follows the curve, so a deck's edge is the hull's sheer all the way.
 * `landsOn`: between two sections that both land the point on the same surface it stays on the surface.
 * A point on a curve or one that lands is the first or the last point of the whole section.
 */
const StripPointSchema = v.union(
  [
    Point2Schema,
    v.strictObject({ between: v.strictTuple([finite, finite]) }),
    v.strictObject({ on: v.picklist(['hull.sheer', 'hull.deckCentreline']) }),
    LandingSchema,
  ],
  'Expected a point [y, z], { between }, { on } or { y, landsOn, fillet }',
)

/**
 * One section of a loft: each strip as its own run of points. A strip starts where the one before it ended, so it
 * lists only what follows, its end last; the first strip lists its start too. A strip of one point runs straight from
 * the corner before it. The points inside a strip are a smooth curve and carry no radius.
 */
const SectionSchema = v.strictObject({
  /** A name a face may be bounded by, unique in the loft. */
  id: v.optional(name),
  /** m, body x. Sections run aft to forward, x never falling; two at one x make a face square to x. */
  x: finite,
  /**
   * The loft does not pass smoothly through this section: its slope breaks here and neither the curve nor the normals
   * carry across. The break is rounded to this radius, m; 0 is a hard edge. Both sections of a pair at one x carry it.
   */
  crease: v.optional(radius),
  /** m, this section's own corner radii in place of the loft's, all of them. */
  corners: v.optional(v.array(radius)),
  strips: v.record(name, v.pipe(v.array(StripPointSchema), v.minLength(1))),
})

/**
 * The section of a vanishing end, which gives only its foot. Every strip closes onto the line on the surface from the
 * centreplane to the foot: the strip that starts or ends on the centreplane runs along that line and the others have
 * no length. Only on a mirrored loft whose outline runs between the centreplane and a foot that lands.
 */
const VanishingSectionSchema = v.strictObject({ id: v.optional(name), x: finite, foot: LandingSchema })

/**
 * How a loft or a sweep ends: left `open` where another part closes it, or closed by a flat cap whose edge is rounded
 * to `capped`, m. A loft may also end `vanishing`, its end section without height and written as its foot alone, or
 * `trimmed`: cut along a line drawn [x, z] on the centreplane and carried square across the ship, as a leaning
 * bulkhead cuts a trunk. The loft keeps what lies on its own side of the line and is left open there. z rises along
 * the line, which runs on straight up and down beyond its ends, and the end section lies at the line or beyond it.
 */
const SolidEndSchema = v.union([v.literal('open'), v.strictObject({ capped: positive })])
const LoftEndSchema = v.union([
  v.picklist(['open', 'vanishing']),
  v.strictObject({ capped: positive }),
  v.strictObject({ trimmed: v.pipe(v.array(ProfilePointSchema), v.minLength(2)) }),
])

/** A line through `point` along `direction`, body frame. */
const AxisSchema = v.strictObject({ point: Point3Schema, direction: Vec3Schema })

/**
 * The part turns with a pivot control, right-handed about the axis by the control's value, rad: a tiller about its
 * stock. The axis is the part's own and need not be the blade's hinge.
 */
const TurnsWithSchema = v.strictObject({ control: text, about: AxisSchema })

/** The part stands moved by `at` of `travel`, m, fixed at load: a sliding hatch part open. */
const SlideSchema = v.strictObject({ travel: Vec3Schema, at: fraction })

const partFields = {
  /** Unique among the dressing's part and face names. */
  id: name,
  /** Drawn as written and again reflected in the centreplane; the part's names cover both. */
  mirror: v.optional(v.boolean(), false),
  src: SourcesSchema,
}

/** What every part with a surface of its own carries. */
const solidFields = {
  ...partFields,
  finish: name,
  /** The direction a finish's grain or pattern runs, body frame, laid into the surface; fore and aft when absent. */
  lay: v.optional(Vec3Schema),
  turnsWith: v.optional(TurnsWithSchema),
  slide: v.optional(SlideSchema),
}

/**
 * A surface through sections along x: deck, cabin trunk, coaming, well, seat, tiller. Its id names the whole surface.
 *
 * Across, the outline of every section is the loft's strips end to end, and the joint of two strips is a corner. Drawn
 * with y to the right and z up, the outside is on the left of the outline as it runs: a cabin half goes from the crown
 * out over the roof to the shoulder and down the side to the foot. An outline that starts or ends on the centreplane of
 * a mirrored loft crosses it level, so the halves meet without a ridge.
 *
 * Along x the loft passes smoothly through its sections, by a cubic that never overshoots one, strip by strip: every
 * strip is taken at the same shares of its own length in every section, so a strip of five points lies beside one of
 * three and corner always joins corner.
 */
const LoftSchema = v.strictObject({
  ...solidFields,
  op: v.literal('loft'),
  /** The strips across the loft, in the outline's order. */
  strips: v.pipe(v.array(name), v.minLength(1)),
  /** m, the rounding of each corner between two strips, in order; 0 is a hard edge. A section may give its own. */
  corners: v.optional(v.array(radius), []),
  /**
   * Names others may call part of the loft by: one strip, from the section `from` to the section `to`, or from and to
   * the loft's ends where absent. What stands on a face or cuts it reaches the whole loft, so a window drawn on a side
   * is not clipped where the side ends at the shoulder; the name says where it is meant.
   */
  faces: v.optional(v.record(name, v.strictObject({ strip: name, from: v.optional(name), to: v.optional(name) })), {}),
  /** m, how deep a through opening shows the shell to be, inward from the surface. A single skin when absent. */
  thickness: v.optional(positive),
  ends: v.strictObject({ aft: LoftEndSchema, forward: LoftEndSchema }),
  sections: v.pipe(
    v.array(
      v.union(
        [SectionSchema, VanishingSectionSchema],
        'Expected a section { x, strips }, or { x, foot } at a vanishing end',
      ),
    ),
    v.minLength(2),
  ),
})

/**
 * A named curve.
 *
 * `hull.sheer`: the top of the hull's side to port, straight from station to station as the hull is drawn.
 * `hull.deckCentreline`, `hull.stem`, `hull.transom`: the dressing's own hull figures, on the centreplane.
 * `footOf`: the foot line of a loft on a surface it lands on.
 * `outlineOf`: another part's outline where it lies on its surface, a closed curve.
 * `endOf`: the edge of a loft's first or last section.
 */
const CurveSchema = v.union([
  v.picklist(['hull.sheer', 'hull.deckCentreline', 'hull.stem', 'hull.transom']),
  v.strictObject({ footOf: name, on: name }),
  v.strictObject({ outlineOf: name }),
  v.strictObject({ endOf: name, end: v.picklist(['aft', 'forward']) }),
])

/** A point of a sweep's path: passed through smoothly, or a bend rounded to `radius`. */
const PathPointSchema = v.union([Point3Schema, v.strictObject({ at: Point3Schema, radius })])

/**
 * A closed profile carried along a path: toe rail, handrail, runner, beam, strap. The profile is drawn [u, v] about
 * the path, v along `up` made square to the path and u to the right looking along the path from its start. Its id
 * names the whole surface.
 */
const SweepSchema = v.strictObject({
  ...solidFields,
  op: v.literal('sweep'),
  profile: v.union([
    /** A rectangle [across, up] centred on the path, its corners rounded; a rod when the radius is half its side. */
    v.strictObject({ rect: v.strictTuple([positive, positive]), radius: positive }),
    v.strictObject({ points: v.pipe(v.array(OutlinePointSchema), v.minLength(3)) }),
  ]),
  path: v.union([
    v.strictObject({ points: v.pipe(v.array(PathPointSchema), v.minLength(2)) }),
    /** A named curve between body x `from` and `to`, its whole length when absent, left out across each gap [x, x]. */
    v.strictObject({
      along: CurveSchema,
      from: v.optional(finite),
      to: v.optional(finite),
      gaps: v.optional(v.array(v.strictTuple([finite, finite])), []),
    }),
  ]),
  up: v.optional(Vec3Schema, [0, 0, 1]),
  /** The profile's size at the path's end as a share of its size at the start, changing evenly along it. */
  endScale: v.optional(positive, 1),
  /** Absent on a closed path, which has no ends. */
  ends: v.optional(v.strictObject({ start: SolidEndSchema, end: SolidEndSchema })),
})

/**
 * An outline raised off a surface or a plane toward the eye it is seen from: lid, hatch, pane, plinth, bulkhead. Its
 * sides run along the view's axis. Its id names its top.
 */
const ExtrudeSchema = v.strictObject({
  ...solidFields,
  op: v.literal('extrude'),
  /** A surface, or the plane square to the view's axis at this coordinate, m. */
  on: v.union([name, v.strictObject({ plane: CoordinateSchema })]),
  outline: OutlineSchema,
  /** m along the view's axis: the top follows the surface this far off it. This or `top`. */
  thickness: v.optional(positive),
  /** A flat top at this coordinate along the view's axis, m. This or `thickness`. */
  top: v.optional(CoordinateSchema),
  /** m, the rounding of the top's edge. */
  edgeRadius: positive,
  /** m, the radius of the hollow its sides run into the surface with; a plain joint when absent. */
  fillet: v.optional(positive),
  /** rad, how far the sides lean in toward the top. */
  draft: v.optional(finite, 0),
})

/**
 * A profile turned full circle about an axis: collar, tube, joint. The profile is drawn [radius, distance along the
 * axis]; with the radius to the right and the axis up, the outside is on its left. Its id names the whole surface.
 */
const RevolveSchema = v.strictObject({
  ...solidFields,
  op: v.literal('revolve'),
  axis: AxisSchema,
  profile: v.pipe(v.array(OutlinePointSchema), v.minLength(2)),
})

/**
 * A hole cut in a surface along an outline. `through` shows what is behind and the shell's thickness; a recess stops
 * at a floor `recess` m in along the view's axis, painted `floor`, and the opening's id names that floor. The mouth is
 * rounded to `rim`, m, and a recess's wall meets its floor square. A footprint cut has no rim: the loft that lands
 * there covers the edge.
 */
const OpeningSchema = v.strictObject({
  ...partFields,
  op: v.literal('opening'),
  on: name,
  outline: OutlineSchema,
  rim: v.optional(positive),
  cut: v.union([v.literal('through'), v.strictObject({ recess: positive, floor: name })]),
})

/** Part of a surface painted in another finish, with no geometry of its own: a non-skid field, a painted mark. */
const RegionSchema = v.strictObject({
  ...partFields,
  op: v.literal('region'),
  on: name,
  outline: OutlineSchema,
  finish: name,
  lay: v.optional(Vec3Schema),
})

const PartSchema = v.variant('op', [LoftSchema, SweepSchema, ExtrudeSchema, RevolveSchema, OpeningSchema, RegionSchema])

/** What a surface is painted in. */
const FinishSchema = v.strictObject({
  /** Linear albedo: red, green, blue. */
  colour: ColourSchema,
  /** From 0, a mirror, to 1, matt. */
  roughness: unit,
  /** A metal reflects in its own colour. */
  metal: v.optional(v.boolean(), false),
  /** Moulded non-skid: diamonds `pitch` apart and `height` proud, m, in rows along the part's `lay`. */
  pattern: v.optional(v.strictObject({ kind: v.literal('diamond'), pitch: positive, height: positive })),
  /** Wood: a second colour in planks or laminations `width` wide, m, running along the part's `lay`. */
  grain: v.optional(v.strictObject({ colour: ColourSchema, width: positive })),
  /** A pane: the tint of the light it passes and the share of it. */
  transmission: v.optional(v.strictObject({ tint: ColourSchema, share: unit })),
  src: SourcesSchema,
})

const ProfileCurveSchema = v.strictObject({
  /** Straight from point to point. */
  points: v.pipe(v.array(ProfilePointSchema), v.minLength(2)),
  src: text,
})

/**
 * Figures of the hull that the ship definition does not keep, read from the authored ship by the dressing source and
 * carried here as numbers. A part names them as the curves `hull.deckCentreline`, `hull.stem` and `hull.transom`.
 */
const HullFiguresSchema = v.strictObject({
  /** The height of the deck on the centreline, x rising. A section that puts a point on it lies between its ends. */
  deckCentreline: v.optional(
    v.pipe(
      ProfileCurveSchema,
      v.forward(
        v.check(
          (curve) => curve.points.every(([x], i) => i === 0 || x > (curve.points[i - 1]?.[0] ?? x)),
          'Expected x rising',
        ),
        ['points'],
      ),
    ),
  ),
  /** The stem, forefoot to head. */
  stem: v.optional(ProfileCurveSchema),
  /**
   * The transom's plane, square to the centreplane through these two points. The hull's flat cap abaft `top` is the
   * transom's face and is still drawn; forward of it a dressing's own deck replaces the cap. Without a transom the
   * whole cap goes.
   */
  transom: v.optional(v.strictObject({ bottom: ProfilePointSchema, top: ProfilePointSchema, src: text })),
})

/** The shape of a dressing; parseDressing adds the rules that cross fields and the references. */
const DressingSchema = v.strictObject({
  version: v.literal(DRESSING_VERSION),
  hull: v.optional(HullFiguresSchema, {}),
  finishes: v.record(name, FinishSchema),
  /** In any order: a part may name one written after it. */
  structure: v.array(PartSchema),
  /** The purchase of each running line a rope's parts are counted against, as the rig quotes it. */
  purchases: v.optional(PurchasesSchema, {}),
  /** The sections of the spars that are not drawn round. */
  spars: v.optional(SparSectionsSchema, []),
  /** Places on the structure's surfaces for fittings to stand on. */
  pads: v.optional(PadsSchema, []),
  fittings: v.optional(FittingsSchema, []),
  wires: v.optional(WiresSchema, []),
  ropes: v.optional(RopesSchema, []),
})

/** What a dressing source exports, with every defaulted field optional. */
export type DressingInput = v.InferInput<typeof DressingSchema>
/** A dressing as the renderer reads it, defaults filled and every reference resolving. */
export type Dressing = v.InferOutput<typeof DressingSchema>
export type DressingFinish = v.InferOutput<typeof FinishSchema>
export type DressingPart = v.InferOutput<typeof PartSchema>
export {
  type DressingFitting,
  type DressingPad,
  type DressingPort,
  dressingPorts,
  type DressingWire,
} from './dressing-fittings.ts'
export { nodeAtRest, nodeBody, rigParts, sparBody } from './dressing-rig.ts'
export type { DressingRope } from './dressing-ropes.ts'
type Loft = v.InferOutput<typeof LoftSchema>
type Outline = v.InferOutput<typeof OutlineSchema>
type Curve = v.InferOutput<typeof CurveSchema>
type StripPoint = v.InferOutput<typeof StripPointSchema>

const lands = (point: StripPoint | undefined): point is Extract<StripPoint, { landsOn: string }> =>
  point !== undefined && !isList(point) && 'landsOn' in point

/** A point of a loft's section with the path of its field and its section's x. */
interface PlacedPoint {
  readonly point: StripPoint
  readonly path: string
  readonly x: number
}

/** The points of one section in the outline's order: strip after strip as the loft orders them, or the one foot. */
const outlineOf = (loft: Loft, section: Loft['sections'][number], here: string): readonly PlacedPoint[] => {
  if ('foot' in section) return [{ point: section.foot, path: `${here}.foot`, x: section.x }]
  return loft.strips.flatMap((strip) =>
    (ownEntry(section.strips, strip) ?? []).map((point, k) => ({
      point,
      path: `${here}.strips.${strip}.${String(k)}`,
      x: section.x,
    })),
  )
}

const pointsOf = (loft: Loft, at: string): readonly PlacedPoint[] =>
  loft.sections.flatMap((section, i) => outlineOf(loft, section, `${at}.sections.${String(i)}`))

/** On the centreplane as written: a point at y 0, or one on the deck's centreline. */
const onCentreplane = (point: StripPoint | undefined): boolean =>
  point !== undefined && (isList(point) ? point[0] === 0 : 'on' in point && point.on === 'hull.deckCentreline')

/** The rules of a loft that the shape of its fields cannot hold. */
const checkLoft = (loft: Loft, at: string): void => {
  const corners = loft.strips.length - 1
  const last = loft.sections.length - 1
  const ids = loft.sections.map((section) => section.id)
  loft.strips.forEach((strip, i) => {
    if (loft.strips.indexOf(strip) < i)
      fail(`${at}.strips.${String(i)}`, `Expected each strip once, got ${strip} again`)
  })
  if (loft.corners.length !== corners) {
    fail(`${at}.corners`, `Expected a radius for each of the ${String(corners)} corners between strips`)
  }

  loft.sections.forEach((section, i) => {
    const here = `${at}.sections.${String(i)}`
    const before = loft.sections[i - 1]
    if (section.id !== undefined && ids.indexOf(section.id) < i) {
      fail(`${here}.id`, `Expected a section id once in a loft, got ${section.id} again`)
    }
    if (before !== undefined && section.x < before.x) {
      fail(`${here}.x`, 'Expected sections aft to forward, x never falling')
    }
    if (before?.x === section.x) {
      if (loft.sections[i - 2]?.x === section.x) fail(`${here}.x`, 'Expected at most two sections at one x')
      if (!('crease' in before && before.crease !== undefined && 'crease' in section && section.crease !== undefined)) {
        fail(`${here}.x`, 'Expected a crease on both sections at one x')
      }
    }

    const end = i === 0 ? 'aft' : i === last ? 'forward' : undefined
    if (end !== undefined && 'foot' in section !== (loft.ends[end] === 'vanishing')) {
      fail(`${at}.ends.${end}`, 'Expected a vanishing end exactly where the end section is only a foot')
    }
    const ending = end === undefined ? undefined : loft.ends[end]
    if (end !== undefined && typeof ending === 'object' && 'trimmed' in ending) {
      const line = ending.trimmed
      const where = `${at}.ends.${end}.trimmed`
      if (line.some(([, z], k) => k > 0 && z <= (line[k - 1]?.[1] ?? z)))
        fail(where, 'Expected z rising along the line')
      const reached = line.every(([x]) => (end === 'aft' ? section.x <= x : section.x >= x))
      if (!reached) fail(where, `Expected the ${end} section at the line or beyond it, so that there is surface to cut`)
    }
    if ('foot' in section) {
      const neighbour = loft.sections[i === 0 ? 1 : i - 1]
      const outline = neighbour === undefined || 'foot' in neighbour ? [] : outlineOf(loft, neighbour, '')
      const [first, final] = [outline[0]?.point, outline[outline.length - 1]?.point]
      if (end === undefined) fail(`${here}.foot`, 'Expected a section that is only a foot at an end of the loft')
      if (!loft.mirror || !((onCentreplane(first) && lands(final)) || (lands(first) && onCentreplane(final)))) {
        fail(
          `${here}.foot`,
          'Expected a vanishing end on a mirrored loft whose outline runs between the centreplane and a foot that lands',
        )
      }
      return
    }

    if (section.corners !== undefined && section.corners.length !== corners) {
      fail(`${here}.corners`, `Expected a radius for each of the ${String(corners)} corners between strips`)
    }
    const stray = Object.keys(section.strips).find((strip) => !loft.strips.includes(strip))
    if (stray !== undefined) fail(`${here}.strips.${stray}`, `Expected a strip of this loft, got ${stray}`)
    loft.strips.forEach((strip, s) => {
      const points = ownEntry(section.strips, strip)
      if (points === undefined) return fail(`${here}.strips`, `Expected the strip ${strip}`)
      if (s === 0 && points.length < 2) {
        fail(`${here}.strips.${strip}`, 'Expected the first strip to give its start and its end')
      }
      points.forEach((point, k) => {
        if (isList(point)) return
        const where = `${here}.strips.${strip}.${String(k)}`
        const starts = s === 0 && k === 0
        const ends = k === points.length - 1
        if ('between' in point && (starts || ends)) {
          fail(where, "Expected a point between a strip's start and its end, which are places of their own")
        }
        if (!('between' in point) && !starts && !(ends && s === corners)) {
          fail(where, 'Expected a point on a hull curve or one that lands only first or last in the section')
        }
      })
    })
  })

  for (const [face, { strip, from, to }] of Object.entries(loft.faces)) {
    const where = `${at}.faces.${face}`
    if (!loft.strips.includes(strip)) fail(`${where}.strip`, `Expected a strip of this loft, got ${strip}`)
    const index = (id: string | undefined, key: string, open: number): number => {
      const found = id === undefined ? open : ids.indexOf(id)
      return found < 0 ? fail(`${where}.${key}`, `Expected the id of a section of this loft, got ${String(id)}`) : found
    }
    if (index(from, 'from', 0) >= index(to, 'to', last)) {
      fail(where, 'Expected a face from one section to a section forward of it')
    }
  }
}

/** The rules of the other operations that the shape of their fields cannot hold. */
const checkPart = (part: DressingPart, at: string): void => {
  if (part.op === 'loft') checkLoft(part, at)
  if (part.op === 'extrude' && (part.thickness === undefined) === (part.top === undefined)) {
    fail(`${at}.thickness`, 'Expected a thickness or a top')
  }
  if (part.op === 'opening' && (part.rim === undefined) !== 'footprintOf' in part.outline) {
    fail(`${at}.rim`, 'Expected a rim on every opening but a footprint, which has none')
  }
  if (part.op === 'sweep') {
    const closed = 'along' in part.path && typeof part.path.along !== 'string' && 'outlineOf' in part.path.along
    if (closed !== (part.ends === undefined)) fail(`${at}.ends`, 'Expected ends on every path but a closed one')
    if ('along' in part.path) {
      part.path.gaps.forEach(([from, to], i) => {
        if (from >= to) fail(`${at}.path.gaps.${String(i)}`, 'Expected a gap from a lesser x to a greater')
      })
    }
  }
  if (part.op === 'revolve') {
    part.profile.forEach((point, i) => {
      const reach = isList(point) ? point[0] : point.at[0]
      if (typeof reach === 'number' && reach < 0) fail(`${at}.profile.${String(i)}`, 'Expected a radius of 0 or more')
    })
  }
}

interface References {
  readonly finishes: Named[]
  /** A surface the part stands on, lands on or cuts. */
  readonly surfaces: Named[]
  /** A part whose outline is taken. */
  readonly outlines: Named[]
  /** A loft and the surface its foot line or footprint is on. */
  readonly feet: (Named & { readonly on: string })[]
  /** A loft whose end edge is taken. */
  readonly lofts: Named[]
  readonly hullCurves: Named[]
}

const referencesOf = (part: DressingPart, at: string): References => {
  const found: References = { finishes: [], surfaces: [], outlines: [], feet: [], lofts: [], hullCurves: [] }
  const outline = (shape: Outline, path: string): void => {
    if ('outlineOf' in shape) found.outlines.push({ path: `${path}.outlineOf`, name: shape.outlineOf })
    if ('footprintOf' in shape) {
      found.feet.push({ path: `${path}.footprintOf`, name: shape.footprintOf, on: shape.on })
      found.surfaces.push({ path: `${path}.on`, name: shape.on })
    }
  }
  const curve = (line: Curve, path: string): void => {
    if (typeof line === 'string') found.hullCurves.push({ path, name: line })
    else if ('footOf' in line) {
      found.feet.push({ path: `${path}.footOf`, name: line.footOf, on: line.on })
      found.surfaces.push({ path: `${path}.on`, name: line.on })
    } else if ('outlineOf' in line) found.outlines.push({ path: `${path}.outlineOf`, name: line.outlineOf })
    else found.lofts.push({ path: `${path}.endOf`, name: line.endOf })
  }

  if (part.op !== 'opening') found.finishes.push({ path: `${at}.finish`, name: part.finish })
  if (part.op === 'opening' && part.cut !== 'through') {
    found.finishes.push({ path: `${at}.cut.floor`, name: part.cut.floor })
  }
  if (part.op === 'loft') {
    for (const { point, path } of pointsOf(part, at)) {
      if (isList(point)) continue
      if ('on' in point) found.hullCurves.push({ path: `${path}.on`, name: point.on })
      if ('landsOn' in point) found.surfaces.push({ path: `${path}.landsOn`, name: point.landsOn })
    }
  }
  if (part.op === 'extrude' || part.op === 'opening' || part.op === 'region') {
    if (typeof part.on === 'string') found.surfaces.push({ path: `${at}.on`, name: part.on })
    outline(part.outline, `${at}.outline`)
  }
  if (part.op === 'sweep' && 'along' in part.path) curve(part.path.along, `${at}.path.along`)
  return found
}

/** The rig nodes named anywhere under a value, each with the path of the coordinate that names it. */
const nodesOf = (value: unknown, path: string): readonly Named[] =>
  isRecord(value) && typeof value.node === 'string' && typeof value.axis === 'string'
    ? [{ path: `${path}.node`, name: value.node }]
    : children(value).flatMap(([key, child]) => nodesOf(child, under(path, key)))

/**
 * Checks that the dressing is one whole and fits its ship: names unique, every finish, surface, part, hull curve, rig
 * node and control that a part names there to be found, a footprint taken of a loft that lands on that surface, and
 * no ring of parts that each need another built first; then its pads, fittings, wires and ropes against the
 * structure and the rig (checkRigging). Throws ContractError at the first field that breaks it.
 */
const checkReferences = (dressing: Dressing, ship: ShipDefinition): void => {
  const parts = dressing.structure
  /** The part each surface name belongs to: a part's id, or a face of a loft. */
  const owners = new Map<string, number>()
  parts.forEach((part, i) => {
    const at = `structure.${String(i)}`
    const claim = (surface: string, path: string): void => {
      const earlier = owners.get(surface)
      if (earlier !== undefined)
        fail(path, `Expected a unique name, got ${surface}, which structure.${String(earlier)} has`)
      owners.set(surface, i)
    }
    claim(part.id, `${at}.id`)
    if (part.op === 'loft') for (const face of Object.keys(part.faces)) claim(face, `${at}.faces.${face}`)
  })

  /** The part behind a surface name, which a region and a through opening do not have. */
  const surface = ({ path, name: surfaceName }: Named): number => {
    const owner = owners.get(surfaceName)
    const part = owner === undefined ? undefined : parts[owner]
    if (owner === undefined || part === undefined)
      return fail(path, `Expected a surface of this dressing, got ${surfaceName}`)
    if (part.op === 'region' || (part.op === 'opening' && part.cut === 'through')) {
      return fail(path, `Expected a surface, got the ${part.op} ${surfaceName}, which has none`)
    }
    return owner
  }
  const partNamed = ({ path, name: partName }: Named, wanted: readonly DressingPart['op'][], what: string): number => {
    const index = parts.findIndex((part) => part.id === partName)
    const part = parts[index]
    if (part === undefined || !wanted.includes(part.op)) return fail(path, `Expected ${what}, got ${partName}`)
    return index
  }

  /** Body x of the ends of each curve a section may put a point on. */
  const spans = new Map<string, readonly [number, number]>()
  const sheer = ship.hull.stations.map((station) => station.x)
  spans.set('hull.sheer', [Math.min(...sheer), Math.max(...sheer)])
  const crown = dressing.hull.deckCentreline?.points.map(([x]) => x)
  if (crown !== undefined) spans.set('hull.deckCentreline', [Math.min(...crown), Math.max(...crown)])
  /** The sheer is every hull's; the other curves are the hull figures this dressing carries. */
  const hullCurves = new Set([
    'hull.sheer',
    ...Object.entries(dressing.hull).flatMap(([key, figure]) => (figure === undefined ? [] : [`hull.${key}`])),
  ])
  /** The parts each part needs built before it. */
  const needs = parts.map((part, i): readonly number[] => {
    const at = `structure.${String(i)}`
    const found = referencesOf(part, at)
    for (const finish of found.finishes) {
      if (!Object.hasOwn(dressing.finishes, finish.name))
        fail(finish.path, `Expected a finish of this dressing, got ${finish.name}`)
    }
    for (const curve of found.hullCurves) {
      if (!hullCurves.has(curve.name)) fail(curve.path, `Expected ${curve.name} among the dressing's hull figures`)
    }
    if (part.op === 'loft') {
      for (const { point, path, x } of pointsOf(part, at)) {
        if (isList(point) || !('on' in point)) continue
        const [from, to] = spans.get(point.on) ?? [x, x]
        if (x < from || x > to) {
          fail(path, `Expected a section within the ends of ${point.on}, ${String(from)} to ${String(to)}`)
        }
      }
    }
    for (const node of nodesOf(part, at)) {
      const fault = nodeFault(ship, node.name)
      if (fault !== undefined) fail(node.path, fault)
    }
    if (part.op !== 'opening' && part.op !== 'region' && part.turnsWith !== undefined) {
      const { control } = part.turnsWith
      if (!ship.controls.some((candidate) => candidate.id === control && candidate.kind === 'pivot')) {
        fail(`${at}.turnsWith.control`, `Expected a pivot control of this ship, got ${control}`)
      }
    }
    const feet = found.feet.map((foot) => {
      const index = partNamed(foot, ['loft'], 'a loft')
      const loft = parts[index]
      const on = surface({ path: foot.path, name: foot.on })
      const landsThere =
        loft?.op === 'loft' && pointsOf(loft, '').some(({ point }) => lands(point) && owners.get(point.landsOn) === on)
      if (!landsThere) fail(foot.path, `Expected a loft that lands on ${foot.on}, got ${foot.name}`)
      return index
    })
    return [
      ...found.surfaces.map(surface),
      ...found.outlines.map((outline) =>
        partNamed(outline, ['extrude', 'opening', 'region'], 'a part with an outline'),
      ),
      ...found.lofts.map((loft) => partNamed(loft, ['loft'], 'a loft')),
      ...feet,
    ]
  })

  // A part that lands on, stands on or borrows from another is built after it, so a ring could never be built.
  const state = parts.map((): 'new' | 'open' | 'done' => 'new')
  const visit = (i: number, trail: readonly string[]): void => {
    const id = parts[i]?.id ?? ''
    if (state[i] === 'done') return
    if (state[i] === 'open')
      fail(
        `structure.${String(i)}`,
        `Expected no ring of parts that need each other, got ${[...trail, id].join(' needs ')}`,
      )
    state[i] = 'open'
    for (const needed of needs[i] ?? []) visit(needed, [...trail, id])
    state[i] = 'done'
  }
  parts.forEach((_, i) => {
    visit(i, [])
  })

  const holder = (id: string): string | undefined => {
    const owner = owners.get(id)
    return owner === undefined ? undefined : `structure.${String(owner)}`
  }
  checkRigging(dressing, { holder, surface }, ship)
}

/**
 * Validates a dressing against the ship it dresses and fills its defaults; throws ContractError naming the field that
 * broke it. Run once at load, and by the dressing check for every authored dressing.
 */
export const parseDressing = (input: unknown, ship: ShipDefinition): Dressing => {
  const dressing = parseContract(DressingSchema, 'dressing', input)
  const written = isRecord(input) ? input : {}
  children(written.finishes).forEach(([id, finish]) => {
    checkSources(finish, `finishes.${id}`)
  })
  dressing.structure.forEach((part, i) => {
    const at = `structure.${String(i)}`
    checkSources(children(written.structure)[i]?.[1], at)
    checkPart(part, at)
  })
  for (const list of ['spars', 'pads', 'fittings', 'wires', 'ropes'] as const) {
    children(written[list]).forEach(([i, record]) => {
      checkSources(record, `${list}.${i}`)
    })
  }
  checkReferences(dressing, ship)
  return dressing
}
