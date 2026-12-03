import * as v from 'valibot'
import { CitedValueSchema } from '../cited.ts'
import { InertiaTensorSchema, LoadConditionSchema } from './mass.ts'
import { parseContract } from './parse.ts'
import { RigBlockSchema, TuningSchema } from './rig.ts'
import { Vec3Schema } from './scenario.ts'
import { HullControlSchema, HullStationSchema, SourceSchema } from './ship.ts'

// The authored source of one ship (ADR 0009, ADR 0016): what its drawings, rules, certificates and guides print, typed
// in packages/data/src/ships/<id>/authored/ and read by tool-bake alone. Unversioned: the bake and the authored data
// move together in one commit. Every number is printed, measured off a drawing, or flagged an estimate in its src.
// Lengths are metres in the drawing's body frame (x forward, y port, z up) except inside a table of offsets, which keeps
// the unit it was printed in.

const id = v.pipe(v.string(), v.nonEmpty())
const text = v.pipe(v.string(), v.nonEmpty())
const finite = v.pipe(v.number(), v.finite())
const PositiveCitedSchema = v.pipe(
  CitedValueSchema,
  v.check((cited) => cited.value > 0, 'Expected a value greater than 0'),
)

/** [x, z] on the centreplane, m. */
const ProfilePointSchema = v.strictTuple([finite, finite])
/** A point of the body plan: half-breadth y and height z, in the table's unit. */
const BodyPlanPointSchema = v.strictObject({ y: finite, z: finite })
/** A printed cell; null where the table leaves it blank. */
const cell = v.nullable(finite)

/** A hull given as its sections: lines already lofted, or a body drawn section by section. */
const AuthoredStationsSchema = v.strictObject({
  kind: v.literal('stations'),
  src: text,
  /** Bow first, as the hull block holds them. */
  stations: v.pipe(v.array(HullStationSchema), v.minLength(2)),
})

/** One printed row of a table of offsets: everything the table gives at one station, cell by cell. */
const OffsetRowSchema = v.strictObject({
  station: finite,
  /** Half-breadth at the deck. */
  deck: finite,
  /** Half-breadths at the table's waterlines, in their order. */
  waterlines: v.array(cell),
  /** Distances along the table's diagonals from their origins, in their order. */
  diagonals: v.array(cell),
  /** Heights at the table's buttocks, in their order. */
  buttocks: v.array(cell),
  /** Height of the sheer, at the side. */
  sheer: finite,
  /** Height of the deck on the centreline. */
  centrelineDeck: cell,
  /** Height of the keel line: one value, or two stacked values where the printed cell holds an upper and a lower one. */
  keel: v.union([v.strictTuple([finite]), v.strictTuple([finite, finite])]),
  /** Half-breadths printed in brackets, by waterline id: off the faired body, kept apart from the row's own. */
  bracketed: v.optional(v.record(id, finite)),
})

/**
 * A hull given as the table of offsets a lines plan prints, typed as printed: rows of cells in the printed unit, the
 * waterlines, buttocks and diagonals they are read on, and the ends the table does not reach. x of a station is
 * (station - origin) times the spacing; heights are from the drawing's datum waterline.
 */
const OffsetsTableSchema = v.pipe(
  v.strictObject({
    kind: v.literal('offsets'),
    /** The source id and where in it the table is. */
    src: text,
    /** The unit every cell and every waterline, buttock, diagonal and spacing is printed in. */
    unit: v.picklist(['mm', 'm']),
    stations: v.strictObject({
      spacing: v.pipe(v.number(), v.finite(), v.gtValue(0)),
      /** The station at body x 0. */
      origin: finite,
    }),
    waterlines: v.array(v.strictObject({ id, z: finite })),
    buttocks: v.array(v.strictObject({ id, y: finite })),
    /** Straight lines across the body plan from `from` on the centreline outward to `to`. */
    diagonals: v.array(v.strictObject({ id, from: BodyPlanPointSchema, to: BodyPlanPointSchema, src: text })),
    rows: v.pipe(v.array(OffsetRowSchema), v.minLength(2)),
    /** The stem on the centreplane, forefoot to head, where the table's last station stops short of it; m. */
    stem: v.optional(v.strictObject({ profile: v.pipe(v.array(ProfilePointSchema), v.minLength(2)), src: text })),
    /** A transom plane square to the centreplane through these points on it, cutting the stations abaft it; m. */
    transom: v.optional(v.strictObject({ bottom: ProfilePointSchema, top: ProfilePointSchema, src: text })),
    /**
     * The loft's settings for a lines plan its defaults do not suit (another scale, a long overhang); each left out
     * takes tool-bake's default, which loft.ts gives with its reason, and the provenance records what was used.
     */
    loft: v.optional(
      v.strictObject({
        /** Stations of the hull block, evenly from the stem head to the transom. */
        stations: v.optional(v.pipe(v.number(), v.integer(), v.minValue(2))),
        /** Points of every station's half outline, evenly by girth. */
        pointsPerSection: v.optional(v.pipe(v.number(), v.integer(), v.minValue(2))),
        /** Sections the stem profile adds ahead of the last printed row, the last at the stem head. */
        stemSections: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
        /** m: cells of different columns closer than this name one point of a section: about the drawing's line width. */
        mergeDistance: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0))),
      }),
    ),
  }),
  v.forward(
    v.check(
      (table) =>
        table.rows.every(
          (row) =>
            row.waterlines.length === table.waterlines.length &&
            row.diagonals.length === table.diagonals.length &&
            row.buttocks.length === table.buttocks.length &&
            Object.keys(row.bracketed ?? {}).every((key) => table.waterlines.some((line) => line.id === key)),
        ),
      'Expected every row to hold one cell per waterline, diagonal and buttock, and brackets on waterlines',
    ),
    ['rows'],
  ),
)

/**
 * A blade as its plan draws it: the outline in profile from the forward end of its root, round the tip, to the after
 * end of its root, and the thickness the plan prints.
 */
const AuthoredBladeSchema = v.strictObject({
  id,
  src: text,
  planform: v.pipe(v.array(ProfilePointSchema), v.minLength(3)),
  /** m, the greatest half thickness printed. */
  halfThickness: PositiveCitedSchema,
  /** m, the radius of the lower edge where the plan prints one. */
  edgeRadius: v.optional(PositiveCitedSchema),
  /** Present on a blade that turns: it turns about a hinge at body x `from`, whole at `whole`, m. */
  hinge: v.optional(v.strictObject({ from: finite, whole: finite })),
})

const AuthoredHullSchema = v.strictObject({
  form: v.variant('kind', [AuthoredStationsSchema, OffsetsTableSchema]),
  blades: v.array(AuthoredBladeSchema),
  /** m, body z of the deck the sails' mirror plane lies in. */
  deckHeight: CitedValueSchema,
  /**
   * The load whose upright flotation is the ship's design flotation, where the bake computes the wave drag table: a
   * load condition of this ship with the sail sets bent on, whose rig mass floats with it, in water of `density`
   * (kg/m^3).
   */
  designLoad: v.strictObject({
    loadCondition: id,
    sailSets: v.optional(v.array(id), []),
    density: PositiveCitedSchema,
  }),
})

/**
 * A mass item as its source gives it: a body with its mass, centre and inertia about that centre, which comes either
 * as radii of gyration about the body axes through it or as the whole tensor.
 */
const AuthoredBodySchema = v.strictObject({
  id,
  /** kg. */
  mass: v.pipe(v.number(), v.finite(), v.gtValue(0)),
  /** m. */
  centre: Vec3Schema,
  inertia: v.variant('kind', [
    /** m, about x (roll), y (pitch) and z (yaw). */
    v.strictObject({ kind: v.literal('radii'), radii: Vec3Schema }),
    v.strictObject({ kind: v.literal('tensor'), tensor: InertiaTensorSchema }),
  ]),
  src: text,
})

/** m, a body-frame offset from a point of the rig, for a fitting beside a spar's axis. */
const OffsetSchema = v.optional(Vec3Schema)

/**
 * A point a rod passes through: body coordinates, m, or a point of the base rig where it stands at rest, so that it
 * follows the rig as the rig is authored: a node by id, or a point a fraction of a spar's length from its heel to its
 * tip. A rod is in every load condition and a sail set is not always bent on, so the point is the base rig's.
 */
const RodPointSchema = v.union([
  Vec3Schema,
  v.strictObject({ node: id, offset: OffsetSchema }),
  v.strictObject({ spar: id, at: v.pipe(v.number(), v.minValue(0), v.maxValue(1)), offset: OffsetSchema }),
])

/**
 * A wire, a strut or a stock: uniform rods along a path, each piece between two points a rod of no thickness, whose
 * mass, centre and inertia tool-bake computes. The mass is per metre of the path (`linearMass`, kg/m) or the whole
 * rod's (`mass`, kg) spread evenly along it.
 */
const AuthoredRodSchema = v.pipe(
  v.strictObject({
    id,
    kind: v.literal('rod'),
    path: v.pipe(v.array(RodPointSchema), v.minLength(2)),
    linearMass: v.optional(v.pipe(v.number(), v.finite(), v.gtValue(0))),
    mass: v.optional(v.pipe(v.number(), v.finite(), v.gtValue(0))),
    src: text,
  }),
  v.check((rod) => (rod.linearMass === undefined) !== (rod.mass === undefined), 'Expected a linearMass or a mass'),
)

/**
 * Lead whose mass tool-bake solves: the ballast items that name one load condition together bring it to `target.mass`
 * (kg), as a class rule's corrector weights bring a weighed boat to its minimum, split between them in proportion to
 * their shares. What is weighed is the load condition's other mass items and every spar of the base rig, the sails off,
 * as a class weighs a boat with her mast and boom. Its inertia is radii of gyration, so it follows the solved mass.
 */
const AuthoredBallastSchema = v.strictObject({
  id,
  kind: v.literal('ballast'),
  /** m. */
  centre: Vec3Schema,
  /** m, about x (roll), y (pitch) and z (yaw). */
  radii: Vec3Schema,
  target: v.strictObject({ loadCondition: id, mass: PositiveCitedSchema }),
  /** This item's part of the lead, against the shares of the other ballast items that name the same load condition. */
  share: v.pipe(v.number(), v.finite(), v.gtValue(0)),
  src: text,
})

/**
 * A tank model's whole load, as a model is ballasted to float on its design waterline: whatever mass the hull (canoe
 * body and blades, as the hull law counts them) displaces floating level at `waterline` (body z, m) in water of
 * `density` (kg/m^3), centred on the centreplane over the centre of buoyancy there at body z `height` (m). tool-bake
 * solves the mass and the fore-and-aft centre from the stations. Its inertia is radii of gyration, so it follows the
 * solved mass. The item floats the hull there alone: a load condition that carries more floats deeper.
 */
const AuthoredAfloatSchema = v.strictObject({
  id,
  kind: v.literal('afloat'),
  waterline: finite,
  density: PositiveCitedSchema,
  height: finite,
  /** m, about x (roll), y (pitch) and z (yaw). */
  radii: Vec3Schema,
  src: text,
})

const AuthoredMassItemSchema = v.union([
  AuthoredBodySchema,
  AuthoredRodSchema,
  AuthoredBallastSchema,
  AuthoredAfloatSchema,
])

/** A printed figure the lofted ship must reproduce, and by how much it may miss, in the figure's unit. */
const PrintedCheckSchema = v.strictObject({
  printed: CitedValueSchema,
  tolerance: v.pipe(v.number(), v.finite(), v.minValue(0)),
})

/** The figures the bake checks the loft against (GLOSSARY: Bake check); a ship checks what its sources print. */
const PrintedChecksSchema = v.strictObject({
  /** m. */
  lengthOverall: v.optional(PrintedCheckSchema),
  /** m, the greatest beam. */
  beam: v.optional(PrintedCheckSchema),
  /** kg, floating level at `waterline` (body z, m) in water of `density` (kg/m^3), appendages included. */
  displacement: v.optional(
    v.strictObject({
      ...PrintedCheckSchema.entries,
      waterline: finite,
      density: PositiveCitedSchema,
    }),
  ),
  /** What a table of particulars or a class prints of the hull floating level at `waterline` (body z, m). */
  afloat: v.optional(
    v.strictObject({
      waterline: finite,
      /** m, the canoe body's, between the ends of its waterline. */
      waterlineLength: v.optional(PrintedCheckSchema),
      /** m, the canoe body's greatest breadth at the waterline. */
      waterlineBeam: v.optional(PrintedCheckSchema),
      /** m, the deepest point below the waterline, blades included. */
      draft: v.optional(PrintedCheckSchema),
      /** m, the canoe body's deepest point below the waterline. */
      canoeDraft: v.optional(PrintedCheckSchema),
      /** m^3, the canoe body's volume below the waterline. */
      canoeVolume: v.optional(PrintedCheckSchema),
    }),
  ),
})

/** One ship's authored source; tool-bake turns it into one ship definition. */
export const AuthoredShipSchema = v.strictObject({
  sources: v.array(SourceSchema),
  hull: AuthoredHullSchema,
  /**
   * In the rig contract's own vocabulary: the authored rig is the baked one. A hull with no rig, a towed model, leaves it
   * out and has an empty base and no sail sets.
   */
  rig: v.optional(RigBlockSchema, () => ({
    base: { nodes: [], spars: [], lines: [], sails: [], controls: [] },
    sailSets: {},
  })),
  massItems: v.array(AuthoredMassItemSchema),
  loadConditions: v.record(id, LoadConditionSchema),
  /**
   * In the contract's own vocabulary: fixed line lengths and control rests. A tuning guide's gauge readings have no
   * line to set until the rig carries shrouds (ADR 0015, Open).
   */
  tunings: v.record(id, TuningSchema),
  controls: v.array(HullControlSchema),
  checks: PrintedChecksSchema,
})

/** What an authored module exports, with every defaulted field optional. */
export type AuthoredShip = v.InferInput<typeof AuthoredShipSchema>
/** An authored ship as the bake reads it, defaults filled. */
export type ParsedAuthoredShip = v.InferOutput<typeof AuthoredShipSchema>

/** Validates an authored ship and fills its defaults; throws ContractError naming the field that broke it. */
export const parseAuthoredShip = (input: unknown): ParsedAuthoredShip =>
  parseContract(AuthoredShipSchema, 'authored', input)
