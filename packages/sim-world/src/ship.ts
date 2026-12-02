import {
  canonicalHash,
  composeRig,
  ContractError,
  type EffectiveScenario,
  type EnvironmentQuery,
  type MassProperties,
  parseShip,
  type Provenance,
  resolveLoad,
  type ShipControl,
  type ShipDefinition,
  type ShipInstance,
  type ShipRegions,
  TICKS_PER_SECOND,
  type Vec3,
} from '@luovi/core'
import { max, min } from '@luovi/core/math'
import { ships } from '@luovi/data'
import {
  createHull,
  createHullState,
  type PreparedHull,
  READOUT_LENGTH,
  type RestAttitude,
  restAttitude,
  stepHull,
  type Waterline,
  waterlineOf,
} from '@luovi/sim-hull'
import {
  buildRig,
  createRigStepper,
  type RigMotion,
  type RigStepper,
  rigWeight,
  type RigWeight,
  type WindSampler,
} from '@luovi/sim-rig'
import { startVelocities, weightMoment, wrenchOf, writeMotion, writePose } from './frames.ts'

// One ship of a scenario (ADR 0016): her definition from data, her load condition's rigid body floated by the hull law,
// the rig of her sail sets stepped on the hull's motion, and her controls slewed toward their targets. The world places
// her regions in its buffers; everything she remembers from one tick to the next is in her state regions.

const TICK = 1 / TICKS_PER_SECOND

/** Words of the derived rig loads: the force and then the moment, body frame, about the body origin. */
const RIG_LOADS_LENGTH = 6

/**
 * What the world computed about a ship once at load (GLOSSARY: Load report). Benchmarks and tools read it; nothing feeds
 * back from it. Body frame of the drawing, SI.
 */
export interface LoadReport {
  /** FNV-1a 32 over the definition's canonical text (ADR 0009). */
  readonly definitionHash: number
  /** The load condition's rigid body: what the hull law turns. */
  readonly mass: MassProperties
  /** The weight the rig carries for the sail sets bent on, which loads the hull through the rig's force (ADR 0015). */
  readonly rig: RigWeight
  /**
   * Where the hull law floats the rigid body at rest in the scenario's still water with the rig's carried weight on
   * it: the centre of gravity's height above the water, heel and trim. A ship started here has nothing to settle.
   */
  readonly rest: RestAttitude
  /** The rest attitude's waterline: its body z at x 0 and its trim, rad, bow down. */
  readonly waterline: Waterline
  /** The bake's checks of the lofted hull against printed figures, and the figures it computed. */
  readonly checks: Provenance['checks']
  readonly figures: Provenance['figures']
}

/** One ship as a world exposes her: who she is, her controls, her place in the buffers and her load report. */
export interface WorldShip {
  /** The scenario's instance id. */
  readonly instance: string
  readonly definitionId: string
  /** The very object data exports, for a renderer's geometry. */
  readonly definition: ShipDefinition
  /** In controlIds order: the definition's, then the composed rig's with the tuning's rests. */
  readonly controls: readonly ShipControl[]
  readonly regions: ShipRegions
  readonly report: LoadReport
}

// Preparing a hull's section tables costs seconds and a benchmark loads many worlds, so a definition is validated, hashed
// and prepared once per process. Keyed by the definition object itself, which data exports once. A prepared hull's
// workspace holds nothing between steps, so worlds stepped one after another share it.
const validated = new WeakMap<ShipDefinition, number>()
const preparedHulls = new WeakMap<ShipDefinition, Map<string, PreparedHull>>()

/** Validates a definition once and returns its hash. */
const definitionHash = (definition: ShipDefinition): number => {
  const known = validated.get(definition)
  if (known !== undefined) return known
  parseShip(definition)
  const hash = canonicalHash(definition)
  validated.set(definition, hash)
  return hash
}

const preparedHull = (definition: ShipDefinition, loadCondition: string, load: MassProperties): PreparedHull => {
  const byLoad = preparedHulls.get(definition) ?? new Map<string, PreparedHull>()
  preparedHulls.set(definition, byLoad)
  const known = byLoad.get(loadCondition)
  if (known !== undefined) return known
  const hull = createHull(definition.hull, load)
  byLoad.set(loadCondition, hull)
  return hull
}

const definitions: Readonly<Record<string, ShipDefinition>> = ships

/** A mass control that moves an item of the ship's load: its index among the controls and what it moves. */
interface MovedMass {
  readonly index: number
  /** N. */
  readonly weight: number
  /** m, body frame: the item's place at value 0, and its travel to value 1. */
  readonly from: Vec3
  readonly travel: Vec3
  /** m, body frame: the item's own centre, where the load condition holds it. */
  readonly centre: Vec3
}

/** A ship of the scenario, resolved and prepared, before her place in the buffers is known. */
export interface ShipSetup {
  readonly instance: string
  readonly definition: ShipDefinition
  readonly controls: readonly ShipControl[]
  /** Controls of the definition, which come before the rig's. */
  readonly hullControlCount: number
  readonly hull: PreparedHull
  readonly stepper: RigStepper
  readonly report: LoadReport
  /** Where each control starts, target and current alike. */
  readonly startControls: Float64Array
  readonly scenarioShip: ShipInstance
  /** The rig's solver steps per tick, the scenario's. */
  readonly substeps: number
}

/** The pieces of a region list that a ship's lengths decide, in the order the layout places them. */
export interface ShipLengths {
  readonly controls: number
  readonly hull: number
  readonly rig: number
  readonly hullReadout: number
  readonly rigLoads: number
  readonly lineTensions: number
  readonly rigNodes: number
  readonly strips: number
  readonly spars: number
  readonly sections: number
}

/**
 * Points each spar's line is published with, heel to tip: a mast held at its hounds bows one way below them and the
 * other above, and at eight pieces that bow reads as a curve beside the luff the sail hangs on it.
 */
const SPAR_POINTS = 9

export const lengthsOf = (ship: ShipSetup): ShipLengths => ({
  controls: ship.controls.length,
  hull: ship.hull.stateLength,
  rig: ship.stepper.rig.stateLength,
  hullReadout: READOUT_LENGTH,
  rigLoads: RIG_LOADS_LENGTH,
  lineTensions: ship.stepper.rig.lineIds.length,
  rigNodes: 3 * ship.stepper.rig.nodeIds.length,
  strips: 12 * ship.stepper.rig.stripCount,
  spars: 3 * SPAR_POINTS * ship.stepper.rig.sparHeel.length,
  sections: 3 * ship.stepper.rig.stripCount,
})

/**
 * Resolves the i-th ship instance of a scenario against data and prepares her. Throws ContractError naming the
 * scenario's field for an unknown definition, load condition, tuning, sail set or control, and the definition's field
 * for a definition the contract refuses.
 */
export const setUpShip = (
  scenario: EffectiveScenario,
  index: number,
  constants: EnvironmentQuery['constants'],
): ShipSetup => {
  const at = `ships.${String(index)}`
  const scenarioShip = scenario.ships[index]
  if (scenarioShip === undefined) throw new ContractError('scenario', at, 'Expected a ship instance')
  const fail = (field: string, reason: string): never => {
    throw new ContractError('scenario', `${at}.${field}`, reason)
  }
  const definition = Object.hasOwn(definitions, scenarioShip.definition)
    ? definitions[scenarioShip.definition]
    : undefined
  if (definition === undefined) {
    return fail('definition', `Expected a ship of data, got ${scenarioShip.definition}`)
  }
  const hash = definitionHash(definition)
  if (!Object.hasOwn(definition.loadConditions, scenarioShip.loadCondition)) {
    fail('loadCondition', `Expected a load condition of ${definition.id}, got ${scenarioShip.loadCondition}`)
  }
  const tuningId = scenarioShip.tuning
  const tuning =
    tuningId !== undefined && Object.hasOwn(definition.tunings, tuningId) ? definition.tunings[tuningId] : undefined
  if (tuningId !== undefined && tuning === undefined) {
    fail('tuning', `Expected a tuning of ${definition.id}, got ${tuningId}`)
  }
  scenarioShip.sailSets.forEach((set, k) => {
    if (!Object.hasOwn(definition.rig.sailSets, set)) {
      fail(`sailSets.${String(k)}`, `Expected a sail set of ${definition.id}, got ${set}`)
    }
    if (scenarioShip.sailSets.indexOf(set) < k) fail(`sailSets.${String(k)}`, `Expected each sail set once, got ${set}`)
  })
  const pivots = definition.controls.filter((control) => control.kind === 'pivot')
  // The hull law turns every hinged blade by one angle, so a second helm would be a control that moves nothing.
  if (pivots.length > 1) {
    fail(
      'definition',
      `Expected a ship with at most one pivot control, got ${String(pivots.length)} on ${definition.id}`,
    )
  }

  const load = resolveLoad(definition, scenarioShip.loadCondition)
  const hull = preparedHull(definition, scenarioShip.loadCondition, load)
  const rigDefinition = composeRig(definition.rig, scenarioShip.sailSets, tuning)
  const rig = buildRig(rigDefinition, {
    rows: scenario.settings.sailStrips,
    airDensity: constants.airDensity,
    gravity: constants.gravity,
    mirrorHeight: definition.hull.deckHeight,
  })
  const controls: readonly ShipControl[] = [...definition.controls, ...rigDefinition.controls]
  const startControls = Float64Array.from(controls, (control) => control.rest)
  for (const [id, value] of Object.entries(scenarioShip.controls ?? {})) {
    const k = controls.findIndex((control) => control.id === id)
    const control = controls[k]
    if (control === undefined) return fail(`controls.${id}`, `Expected a control of ${definition.id}, got ${id}`)
    if (!(control.min <= value && value <= control.max)) {
      fail(`controls.${id}`, `Expected ${String(control.min)} to ${String(control.max)}, got ${String(value)}`)
    }
    startControls[k] = value
  }

  const carried = rigWeight(rig)
  const rest = restAttitude(hull, constants, { outside: carried })
  return {
    instance: scenarioShip.instance ?? definition.id,
    definition,
    controls,
    hullControlCount: definition.controls.length,
    hull,
    stepper: createRigStepper(rig),
    report: {
      definitionHash: hash,
      mass: load,
      rig: carried,
      rest,
      waterline: waterlineOf(hull, rest),
      checks: definition.provenance.checks,
      figures: definition.provenance.figures,
    },
    startControls,
    scenarioShip,
    substeps: scenario.settings.rigSubsteps,
  }
}

/** A ship bound to her regions of one world's buffers: what the world calls at load and every tick. */
export interface ShipRunner {
  /** Writes her start into her state regions: the rest attitude at the instance's pose, the rig at rest on it. */
  start(environment: EnvironmentQuery): void
  /** One tick from `tick` (ADR 0016, Tick); then fills her derived regions. */
  step(environment: EnvironmentQuery, tick: number, wind: WindSampler): void
  /**
   * Fills the derived regions that are read from state alone: the rig's node positions, strip corners, spar lines and
   * strip sections.
   */
  shape(): void
}

const region = (buffer: Float64Array, place: { readonly offset: number; readonly length: number }): Float64Array =>
  buffer.subarray(place.offset, place.offset + place.length)

export const runShip = (
  ship: ShipSetup,
  regions: ShipRegions,
  state: Float64Array,
  derived: Float64Array,
): ShipRunner => {
  const { hull, stepper, controls, report, hullControlCount, scenarioShip, substeps } = ship
  const centre = report.mass.centre
  const target = region(state, regions.controlTarget)
  const current = region(state, regions.controlCurrent)
  const rigControls = current.subarray(hullControlCount)
  const hullState = region(state, regions.hull)
  const rigState = region(state, regions.rig)
  const readout = region(derived, regions.derived.hull)
  const loads = region(derived, regions.derived.rigLoads)
  const rigLoads = { force: loads.subarray(0, 3), moment: loads.subarray(3, 6) }
  const tensions = region(derived, regions.derived.lineTensions)
  const nodes = region(derived, regions.derived.rigNodes)
  const strips = region(derived, regions.derived.strips)
  const sparLines = region(derived, regions.derived.spars)
  const sections = region(derived, regions.derived.sections)
  const rates = Float64Array.from(controls, (control) => control.rate.value)
  const motion: RigMotion = {
    position: new Float64Array(3),
    rotation: new Float64Array(9),
    velocity: new Float64Array(3),
    angularVelocity: new Float64Array(3),
  }
  const helm = controls.findIndex((control) => control.kind === 'pivot')
  // A mass control whose item the load condition does not carry has nothing aboard to move.
  const carried = new Set(ship.definition.loadConditions[scenarioShip.loadCondition]?.items ?? [])
  const gravity = stepper.rig.gravity
  const moved: readonly MovedMass[] = controls.flatMap((control, index) => {
    if (control.kind !== 'mass' || !carried.has(control.item)) return []
    const item = ship.definition.massItems.find((candidate) => candidate.id === control.item)
    if (item === undefined) return []
    const { from, to } = control
    return [
      {
        index,
        weight: item.mass * gravity,
        from,
        travel: [to[0] - from[0], to[1] - from[1], to[2] - from[2]],
        centre: item.centre,
      },
    ]
  })

  /** N m, levelled axes about the centre of gravity: every carried mass control's weight moved off its item's centre. */
  const massMoment = (): Vec3 => {
    const sum: [number, number, number] = [0, 0, 0]
    for (const mass of moved) {
      const at = current[mass.index] ?? 0
      const displacement: Vec3 = [
        mass.from[0] + at * mass.travel[0] - mass.centre[0],
        mass.from[1] + at * mass.travel[1] - mass.centre[1],
        mass.from[2] + at * mass.travel[2] - mass.centre[2],
      ]
      const moment = weightMoment(hullState, mass.weight, displacement)
      sum[0] += moment[0]
      sum[1] += moment[1]
      sum[2] += moment[2]
    }
    return sum
  }

  const shape = (): void => {
    writePose(hullState, centre, motion)
    stepper.readShape(rigState, rigControls, motion, nodes, strips)
    stepper.readSpars(rigState, rigControls, motion, sparLines)
    stepper.readSections(rigState, rigControls, motion, sections)
  }

  const start = (environment: EnvironmentQuery): void => {
    target.set(ship.startControls)
    current.set(ship.startControls)
    const { rest } = report
    const { pose, attitude, velocity } = scenarioShip
    const roll = attitude?.heel ?? rest.roll
    const pitch = attitude?.trim ?? rest.pitch
    const moving = startVelocities(roll, pitch, velocity?.linear ?? [0, 0, 0], velocity?.angular ?? [0, 0, 0])
    const start = createHullState(
      hull,
      {
        position: [pose.x, pose.y, attitude?.z ?? rest.height],
        roll,
        pitch,
        yaw: pose.yaw,
        velocity: moving.velocity,
        rates: moving.rates,
        rudder: helm < 0 ? 0 : (current[helm] ?? 0),
      },
      { environment, tick: 0 },
    )
    hullState.set(start)
    writeMotion(hullState, centre, motion)
    stepper.writeRestState(rigState, motion)
    shape()
  }

  const step = (environment: EnvironmentQuery, tick: number, wind: WindSampler): void => {
    const rudderFrom = helm < 0 ? 0 : (current[helm] ?? 0)
    for (let c = 0; c < current.length; c += 1) {
      const from = current[c] ?? 0
      const reach = (rates[c] ?? 0) * TICK
      current[c] = from + min(reach, max(-reach, (target[c] ?? 0) - from))
    }
    const rudderTo = helm < 0 ? 0 : (current[helm] ?? 0)
    writeMotion(hullState, centre, motion)
    stepper.step(rigState, rigControls, motion, wind, TICK, substeps, rigLoads)
    const wrench = wrenchOf(hullState, centre, rigLoads.force, rigLoads.moment, massMoment())
    stepHull(hull, hullState, { controls: { rudderFrom, rudderTo }, wrench, environment, tick, dt: TICK }, readout)
    tensions.set(stepper.lineTension)
    shape()
  }

  return { start, step, shape }
}
