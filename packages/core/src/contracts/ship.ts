import * as v from 'valibot'
import { CitedValueSchema } from '../cited.ts'
import { ContractError } from './error.ts'
import { fixedSpars, LoadConditionSchema, MassItemSchema, type MassProperties, rodMass, sumMasses } from './mass.ts'
import { ownEntry, parseContract } from './parse.ts'
import { composeRig, controlFields, RigBlockSchema, type RigControl, TuningSchema, withinRange } from './rig.ts'
import { Vec3Schema } from './scenario.ts'

// Ship definition contract version 2 (ADR 0016): the one object tool-bake writes per ship and everything reads. sim-hull
// reads the hull block, sim-rig the rig composed from the rig block, sim-world the whole, render-ship the same object for
// the picture. Every empirical number is cited or flagged an estimate. Geometry stays in the drawing's body frame (x
// forward, y port, z up, the origin where the drawing puts it); a load condition's flotation is solved at load, never
// baked into the lines. Version 1 was never written, so there is no migration.

/** Bumped on a breaking change, with a migration for the definitions already baked. */
export const SHIP_VERSION = 2

const id = v.pipe(v.string(), v.nonEmpty())
const text = v.pipe(v.string(), v.nonEmpty())
const finite = v.pipe(v.number(), v.finite())
const positive = v.pipe(v.number(), v.finite(), v.gtValue(0))

/** [x, z] on the centreplane, m. */
const ProfilePointSchema = v.strictTuple([finite, finite])

/**
 * One transverse section of the canoe body: the half outline from the keel on the centreplane up to the top of the
 * side, as [y outboard (>= 0), z], m. The section is closed across the top and mirrored in the centreplane.
 */
export const HullStationSchema = v.strictObject({
  /** m, body x. */
  x: finite,
  outline: v.pipe(v.array(v.strictTuple([v.pipe(v.number(), v.finite(), v.minValue(0)), finite])), v.minLength(2)),
})

/** A thin body on the centreplane below the canoe body: a fin keel, a long keel, a skeg, a rudder blade. */
const BladeSchema = v.strictObject({
  id,
  /** The lower edge from the forward end to the after end, [x, z] with x falling, m. */
  lowerEdge: v.pipe(v.array(ProfilePointSchema), v.minLength(2)),
  /** m, the greatest half thickness; the foil's thickness form along the chord is the hull law's, not the ship's. */
  halfThickness: positive,
  /** m, the radius of the lower edge; the half thickness at the station when absent. */
  edgeRadius: v.optional(positive),
  /** Present on a blade that turns: it turns about a hinge at body x `from`, whole at `whole`, m. */
  hinge: v.optional(v.strictObject({ from: finite, whole: finite })),
})

/**
 * Upright wave-making drag by the slice method (ADR 0014), computed by the bake from the canoe body's stations cut at
 * the design flotation: where the hull block's design load, the weight its rig carries included, floats upright at rest
 * as the hull law's rest attitude floats it.
 * Drag over the weight of the design load's rigid mass (its load condition as resolveLoad sums it, without the rig's
 * carried weight), against the Froude number on `length`: the hull law's drag is this ratio times its own load's rigid
 * weight, which at the design load is the method's drag exactly. The hull law reads it by straight lines between the
 * Froude numbers, which the bake spaces so that this reading stays close to the method between them.
 */
const WaveDragTableSchema = v.pipe(
  v.strictObject({
    /** m, the canoe body's waterline length at the design flotation, which the Froude numbers are formed on. */
    length: positive,
    /**
     * The design flotation: the water surface stands at body z `z` + x tan(`trim`), so `z` (m) is its height at body
     * x 0 and `trim` (rad) is positive bow down.
     */
    flotation: v.strictObject({ z: finite, trim: finite }),
    /** Rising Froude numbers, speed / sqrt(g length). */
    froude: v.pipe(v.array(positive), v.minLength(2)),
    dragOverWeight: v.array(v.pipe(v.number(), v.finite(), v.minValue(0))),
    src: text,
  }),
  v.forward(
    v.check(
      (table) => table.dragOverWeight.length === table.froude.length,
      'Expected one drag value per Froude number',
    ),
    ['dragOverWeight'],
  ),
  v.forward(
    v.check(
      (table) => table.froude.every((value, i) => i === 0 || value > (table.froude[i - 1] ?? value)),
      'Expected rising Froude numbers',
    ),
    ['froude'],
  ),
)

/** What the hull law reads: the canoe body's stations, the blades below it, its wave drag and the deck. */
const HullBlockSchema = v.strictObject({
  /** Bow first (x falling), spanning the whole hull, overhangs included. */
  stations: v.pipe(
    v.array(HullStationSchema),
    v.minLength(2),
    v.check(
      (stations) => stations.every((station, i) => i === 0 || station.x < (stations[i - 1]?.x ?? station.x)),
      'Expected stations bow first, x falling',
    ),
  ),
  blades: v.array(BladeSchema),
  /**
   * The load the design flotation floats (GLOSSARY: Design flotation), whose waterline the wave drag table records: a
   * load condition of this ship, the sail sets bent on, whose rig's carried weight floats with it, and the water's
   * density, kg/m^3.
   */
  designLoad: v.strictObject({
    loadCondition: id,
    sailSets: v.array(id),
    density: v.pipe(
      CitedValueSchema,
      v.check((cited) => cited.value > 0, 'Expected a density greater than 0'),
    ),
  }),
  waveDrag: WaveDragTableSchema,
  /** m, body z of the plane the air does not cross under the sails: sim-rig's mirror height (ADR 0015). */
  deckHeight: finite,
})

/**
 * The helm: a blade's angle about its hinge, rad, positive with its trailing edge to port; the rate is rad/s. The blade
 * must have a hinge.
 */
const PivotControlSchema = v.strictObject({ ...controlFields, kind: v.literal('pivot'), blade: id })

/**
 * A mass item moving between two positions, such as the crew between the rails: the value is the fraction of the way
 * from `from` to `to`, and the item's own centre is where the rest value puts it. The hull feels the moment of its
 * weight about the load condition's fixed centre of gravity; its inertia stays where the load condition put it.
 */
const MassControlSchema = v.strictObject({
  ...controlFields,
  kind: v.literal('mass'),
  item: id,
  /** m, body frame. */
  from: Vec3Schema,
  to: Vec3Schema,
})

/** A control of the hull and its load; the rig's line and slide controls are declared in the rig part they set. */
export const HullControlSchema = v.pipe(
  v.variant('kind', [PivotControlSchema, MassControlSchema]),
  v.forward(
    v.check((control) => withinRange(control), 'Expected min <= rest <= max, and a mass control within 0 to 1'),
    ['rest'],
  ),
)

/** A drawing, rule, certificate or guide the authored data was read from. */
export const SourceSchema = v.strictObject({
  id,
  title: text,
  url: v.optional(text),
  /** Hex digest of the file read, so a later reader can tell it is the same. */
  sha256: v.optional(text),
})

/** How a definition was made (GLOSSARY: Provenance record): enough to re-bake it and to see what it was checked against. */
const ProvenanceSchema = v.strictObject({
  /** The bake tool's version. */
  tool: text,
  /** FNV-1a 32 over the canonical serialisation of the authored input. */
  sourceHash: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(0xffffffff)),
  sources: v.array(SourceSchema),
  /** The loft's rules: how stations were made from the authored form, and the numbers that set its resolution. */
  loft: v.strictObject({ method: text, parameters: v.record(id, finite) }),
  /** Each bake check: the lofted figure against the printed one it must reproduce within the tolerance, SI. */
  checks: v.array(
    v.strictObject({ id, printed: CitedValueSchema, tolerance: v.pipe(finite, v.minValue(0)), lofted: finite }),
  ),
  /** Figures the bake computed for benchmarks to log, such as the lofted wetted area, SI. */
  figures: v.record(id, finite),
})

/** The shape of a definition; parseShip adds the checks that cross blocks. */
export const ShipDefinitionSchema = v.strictObject({
  version: v.literal(SHIP_VERSION),
  /** The directory the ship is authored in, and the id a scenario names it by. */
  id,
  hull: HullBlockSchema,
  rig: RigBlockSchema,
  massItems: v.array(MassItemSchema),
  loadConditions: v.record(id, LoadConditionSchema),
  tunings: v.record(id, TuningSchema),
  controls: v.array(HullControlSchema),
  provenance: ProvenanceSchema,
})

export type HullStation = v.InferOutput<typeof HullStationSchema>
export type Blade = v.InferOutput<typeof BladeSchema>
export type WaveDragTable = v.InferOutput<typeof WaveDragTableSchema>
export type HullBlock = v.InferOutput<typeof HullBlockSchema>
export type HullControl = v.InferOutput<typeof HullControlSchema>
/** Every control a ship declares, by kind: the helm and the crew in the definition, lines and slides in its rig. */
export type ShipControl = HullControl | RigControl
export type Source = v.InferOutput<typeof SourceSchema>
export type Provenance = v.InferOutput<typeof ProvenanceSchema>
export type ShipDefinition = v.InferOutput<typeof ShipDefinitionSchema>

/** m, how far a mass control's rest may sit from its item's centre: a rounding error, not a moment at rest. */
const REST_PLACEMENT = 0.001

/** The checks that cross blocks, each naming the field at fault. */
const checkShip = (ship: ShipDefinition): void => {
  const fail = (path: string, reason: string): never => {
    throw new ContractError('ship', path, reason)
  }
  const unique = (list: readonly { readonly id: string }[], path: string): void => {
    list.forEach((item, i) => {
      if (list.findIndex((other) => other.id === item.id) < i) {
        fail(`${path}.${String(i)}.id`, `Expected a unique id, got ${item.id} again`)
      }
    })
  }
  unique(ship.hull.blades, 'hull.blades')
  unique(ship.massItems, 'massItems')
  const items = new Map(ship.massItems.map((item) => [item.id, item]))

  for (const [name, condition] of Object.entries(ship.loadConditions)) {
    condition.items.forEach((item, i) => {
      const at = `loadConditions.${name}.items.${String(i)}`
      if (!items.has(item)) fail(at, `Expected a mass item of this ship, got ${item}`)
      if (condition.items.indexOf(item) < i) fail(at, `Expected each mass item once, got ${item} again`)
    })
  }

  // One control id means one thing across the whole ship, whichever sail sets are bent on.
  const parts = [
    { path: 'rig.base', part: ship.rig.base },
    ...Object.entries(ship.rig.sailSets).map(([name, part]) => ({ path: `rig.sailSets.${name}`, part })),
  ]
  const declared = [
    ...ship.controls.map((control, i) => ({ id: control.id, path: `controls.${String(i)}` })),
    ...parts.flatMap(({ path, part }) =>
      part.controls.map((control, i) => ({ id: control.id, path: `${path}.controls.${String(i)}` })),
    ),
  ]
  declared.forEach(({ id: name, path }, i) => {
    const earlier = declared.find((other, k) => k < i && other.id === name)
    if (earlier !== undefined)
      fail(`${path}.id`, `Expected a unique control id, got ${name}, which ${earlier.path} has`)
  })
  // The hull law turns every hinged blade by one angle, so a second helm would be a control that moves nothing.
  const pivots = ship.controls.flatMap((control, i) => (control.kind === 'pivot' ? [i] : []))
  if (pivots.length > 1) {
    fail(
      `controls.${String(pivots[1])}`,
      `Expected at most one pivot control, since the hull law turns every hinged blade by one angle, got ${String(pivots.length)}`,
    )
  }
  ship.controls.forEach((control, i) => {
    const at = `controls.${String(i)}`
    if (control.kind === 'pivot') {
      const blade = ship.hull.blades.find((candidate) => candidate.id === control.blade)
      if (blade?.hinge === undefined)
        fail(`${at}.blade`, `Expected a blade of this hull with a hinge, got ${control.blade}`)
    } else {
      const item = items.get(control.item)
      if (item === undefined) return fail(`${at}.item`, `Expected a mass item of this ship, got ${control.item}`)
      const off = [0, 1, 2].some((k) => {
        const from = control.from[k] ?? 0
        const rest = from + control.rest * ((control.to[k] ?? 0) - from)
        return !(rest - REST_PLACEMENT <= (item.centre[k] ?? 0) && (item.centre[k] ?? 0) <= rest + REST_PLACEMENT)
      })
      if (off) fail(`${at}.rest`, `Expected the rest to place ${control.item} at its centre`)
    }
  })

  const { designLoad } = ship.hull
  if (!Object.hasOwn(ship.loadConditions, designLoad.loadCondition)) {
    fail('hull.designLoad.loadCondition', `Expected a load condition of this ship, got ${designLoad.loadCondition}`)
  }
  designLoad.sailSets.forEach((set, i) => {
    const at = `hull.designLoad.sailSets.${String(i)}`
    if (!Object.hasOwn(ship.rig.sailSets, set)) fail(at, `Expected a sail set of this ship, got ${set}`)
    if (designLoad.sailSets.indexOf(set) < i) fail(at, `Expected each sail set once, got ${set} again`)
  })

  // Each sail set composes with the base alone, so any choice of them does, and a part fixed to the hull is in the base,
  // whose mass every load condition carries.
  const baseFixed = new Set(fixedSpars(composeRig(ship.rig, [])).map((spar) => spar.id))
  for (const [name, part] of Object.entries(ship.rig.sailSets)) {
    const fixed = fixedSpars(composeRig(ship.rig, [name])).filter((spar) => !baseFixed.has(spar.id))
    for (const spar of fixed) {
      const at = `rig.sailSets.${name}.spars.${String(part.spars.findIndex((candidate) => candidate.id === spar.id))}`
      fail(at, `Expected a spar that moves: ${spar.id} is fixed to the hull and belongs in the base rig`)
    }
  }

  for (const [name, tuning] of Object.entries(ship.tunings)) {
    for (const line of Object.keys(tuning.lines)) {
      const found = parts.flatMap(({ part }) => part.lines).find((candidate) => candidate.id === line)
      if (found === undefined || !('fixed' in found.length)) {
        fail(`tunings.${name}.lines.${line}`, `Expected a line of fixed length in this rig, got ${line}`)
      }
    }
    for (const [control, rest] of Object.entries(tuning.controls)) {
      const found = parts.flatMap(({ part }) => part.controls).find((candidate) => candidate.id === control)
      if (found === undefined) fail(`tunings.${name}.controls.${control}`, `Expected a rig control, got ${control}`)
      else if (!withinRange({ ...found, rest: rest.value })) {
        fail(
          `tunings.${name}.controls.${control}`,
          `Expected a rest within the control's range, got ${String(rest.value)}`,
        )
      }
    }
  }
}

/** Validates a ship definition and fills its defaults; throws ContractError naming the field that broke it. */
export const parseShip = (input: unknown): ShipDefinition => {
  const ship = parseContract(ShipDefinitionSchema, 'ship', input)
  checkShip(ship)
  return ship
}

/**
 * The rigid body of a load condition: its mass items and the base rig's spars fixed to the hull, less what a bending
 * spar's tip keeps in the rig, summed about their common centre of gravity. Throws ContractError for a load condition the ship does not have.
 */
export const resolveLoad = (
  definition: Pick<ShipDefinition, 'id' | 'loadConditions' | 'massItems' | 'rig'>,
  loadConditionId: string,
): MassProperties => {
  const condition = ownEntry(definition.loadConditions, loadConditionId)
  if (condition === undefined) {
    throw new ContractError(
      'ship',
      'loadConditions',
      `Expected a load condition of ${definition.id}, got ${loadConditionId}`,
    )
  }
  const carried = condition.items.map((name, i) => {
    const item = definition.massItems.find((candidate) => candidate.id === name)
    if (item === undefined) {
      throw new ContractError(
        'ship',
        `loadConditions.${loadConditionId}.items.${String(i)}`,
        `Expected a mass item, got ${name}`,
      )
    }
    return item
  })
  const spars = fixedSpars(composeRig(definition.rig, []))
    .filter((spar) => spar.mass > 0)
    .map(rodMass)
  return sumMasses([...carried, ...spars])
}
