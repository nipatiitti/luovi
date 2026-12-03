// Every ship in data, loaded alone by the world in her design load and left alone on flat water in still air, so that
// a new boat is checked by more than her bake (ADR 0016): she stays put. Where she floats and the bake's checks of her
// loft against printed figures are the bake's own, held by `pnpm bake:check`, and are logged here, not gated again. No
// ship is named here; each gate's id starts with the ship's.

import { type ShipDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { abs, max, PI, sqrt } from '@luovi/core/math'
import { balticWater, ships } from '@luovi/data'
import { readShipBody, type WorldShip } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'

const DEGREE = PI / 180
const fleet: readonly ShipDefinition[] = Object.values(ships)
/** s she is left alone for. */
const REST = 20
/** m: deep enough under every keel that nothing at rest reads the bottom. */
const DEPTH = 60

/**
 * Flat water of the design load's density, still air, the ship alone at the origin heading east in the load condition
 * and with the sail sets her hull block names for her design load. A tuning sets the lengths the rig's lines hang at,
 * which at rest in still air move nothing the gates read, so the first of hers is taken, and a ship with none names none.
 */
const atDesignLoad = (ship: ShipDefinition) => {
  const design = ship.hull.designLoad
  const [tuning] = Object.keys(ship.tunings)
  return {
    version: 2,
    seed: 1,
    environment: {
      wind: { vector10m: [0, 0] },
      depth: DEPTH,
      water: {
        density: design.density,
        kinematicViscosity: balticWater.kinematicViscosity,
      },
    },
    ships: [
      {
        definition: ship.id,
        loadCondition: design.loadCondition,
        ...(tuning === undefined ? {} : { tuning }),
        sailSets: design.sailSets,
        pose: { x: 0, y: 0, yaw: 0 },
      },
    ],
  }
}

/** m, the water surface's body z at x 0 for a hull on flat water: where body z meets world z 0. */
const waterlineAtOrigin = (harness: Harness, ship: WorldShip): number => {
  const body = readShipBody(harness.state, ship)
  return -body.origin[2] / (body.rotation[8] ?? 1)
}

const measureShip = (harness: Harness, ship: ShipDefinition, measurement: Measurement): void => {
  const { id } = ship
  const design = ship.hull.designLoad
  harness.load(atDesignLoad(ship))
  const loaded = harness.ships[0]
  if (loaded === undefined) throw new Error('the scenario loaded no ship')
  const { flotation } = ship.hull.waveDrag
  const start = readShipBody(harness.state, loaded)
  let drift = 0
  let heel = 0
  let trim = 0
  let sinkage = 0
  const ticks = REST * TICKS_PER_SECOND
  for (let tick = 1; tick <= ticks; tick += 1) {
    harness.step(1)
    const body = readShipBody(harness.state, loaded)
    const east = body.centreOfGravity[0] - start.centreOfGravity[0]
    const north = body.centreOfGravity[1] - start.centreOfGravity[1]
    drift = max(drift, sqrt(east * east + north * north))
    heel = max(heel, abs(body.roll - start.roll))
    trim = max(trim, abs(body.pitch - start.pitch))
    sinkage = max(sinkage, abs(body.centreOfGravity[2] - start.centreOfGravity[2]))
  }
  const { report } = loaded
  const end = readShipBody(harness.state, loaded)
  Object.assign(measurement.values, {
    [`${id}.drift`]: drift,
    [`${id}.heel`]: heel / DEGREE,
    [`${id}.trimChange`]: trim / DEGREE,
    [`${id}.sinkage`]: sinkage,
  })
  Object.assign(measurement.logs, {
    [`${id}.loadCondition`]: design.loadCondition,
    [`${id}.sailSets`]: design.sailSets.join(' and '),
    [`${id}.mass.rigid`]: report.mass.mass,
    [`${id}.mass.rigCarried`]: report.rig.mass,
    [`${id}.checkCount`]: report.checks.length,
    // Her flotation after the rest against the one the bake solved for her wave drag table.
    [`${id}.end.waterlineAtOrigin`]: waterlineAtOrigin(harness, loaded) - flotation.z,
    [`${id}.end.trimDegrees`]: (end.pitch - flotation.trim) / DEGREE,
    // Where the world starts her: her rest with the rig's carried weight on her, before the rig settles.
    [`${id}.start.waterlineAtOrigin`]: report.waterline.z - flotation.z,
    [`${id}.start.trimDegrees`]: (report.waterline.trim - flotation.trim) / DEGREE,
  })
}

const measure = (harness: Harness): Measurement => {
  const measurement: Measurement = { values: {}, logs: {} }
  // One ship that cannot load or float fails her own gates, with the reason logged, and the others still run.
  for (const ship of fleet) {
    try {
      measureShip(harness, ship, measurement)
    } catch (error) {
      measurement.logs[`${ship.id}.error`] = error instanceof Error ? error.message : String(error)
    }
  }
  return measurement
}

const shipGates = (id: string): Gate[] => [
  // Each the largest change from her start over the 20 s, bounded by what nobody aboard would see: a centimetre of
  // drift, five hundredths of a degree of heel or of trim and 5 mm of sinkage. She starts at rest with her rig's weight
  // on her, so only the rig's settle from its drawn pose moves her: the H-boat swings 0.03 degrees in trim and 0.15 mm
  // as her boom and cloth drop onto their sheets.
  { id: `${id}.drift`, unit: 'm', kind: 'band', min: 0, max: 0.01 },
  { id: `${id}.heel`, unit: 'deg', kind: 'band', min: 0, max: 0.05 },
  { id: `${id}.trimChange`, unit: 'deg', kind: 'band', min: 0, max: 0.05 },
  { id: `${id}.sinkage`, unit: 'm', kind: 'band', min: 0, max: 0.005 },
]

export const benchmark: Benchmark = {
  id: 'ship.fleet',
  step: 3,
  tier: 'full',
  scenario: null,
  gates: fleet.flatMap((ship) => shipGates(ship.id)),
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
