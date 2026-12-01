// Every ship in data, loaded alone by the world in her design load and left alone on flat water in still air, so that
// a new boat is checked by more than her bake (ADR 0016): she floats where the bake floated her, she stays put, and the
// bake's checks of her loft against printed figures hold. No ship is named here; each gate's id starts with the ship's.

import { type ShipDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { abs, max, PI, sqrt } from '@luovi/core/math'
import { balticWater, ships } from '@luovi/data'
import { readShipBody, type WorldShip } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { type DesignLoad, designLoadOf } from './design-load.ts'
import { defaultConstants } from './hull-rigs.ts'

const DEGREE = PI / 180
const fleet: readonly ShipDefinition[] = Object.values(ships)
/** s she is left alone for. */
const REST = 20
/** s at the end of the rest over which her flotation is read. */
const SETTLED = 5
/** m: deep enough under every keel that nothing at rest reads the bottom. */
const DEPTH = 60

/**
 * Flat water of the design load's density, still air, the ship alone at the origin heading east with the sail sets of
 * her design load. A tuning sets the lengths the rig's lines hang at, which at rest in still air move nothing the gates
 * read, so the first of hers is taken, and a ship with none names none.
 */
const atDesignLoad = (ship: ShipDefinition, design: DesignLoad) => {
  const [tuning] = Object.keys(ship.tunings)
  return {
    version: 2,
    seed: 1,
    environment: {
      wind: { vector10m: [0, 0] },
      depth: DEPTH,
      water: {
        density: { value: design.density, src: `${ship.id}'s design density, as her bake recorded it` },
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
  const design = designLoadOf(ship, defaultConstants(harness))
  harness.load(atDesignLoad(ship, design))
  const loaded = harness.ships[0]
  if (loaded === undefined) throw new Error('the scenario loaded no ship')
  const { flotation } = ship.hull.waveDrag
  const start = readShipBody(harness.state, loaded)
  let drift = 0
  let heel = 0
  let trim = 0
  let sinkage = 0
  let waterline = 0
  let pitch = 0
  const ticks = REST * TICKS_PER_SECOND
  const settled = SETTLED * TICKS_PER_SECOND
  for (let tick = 1; tick <= ticks; tick += 1) {
    harness.step(1)
    const body = readShipBody(harness.state, loaded)
    const east = body.centreOfGravity[0] - start.centreOfGravity[0]
    const north = body.centreOfGravity[1] - start.centreOfGravity[1]
    drift = max(drift, sqrt(east * east + north * north))
    heel = max(heel, abs(body.roll - start.roll))
    trim = max(trim, abs(body.pitch - start.pitch))
    sinkage = max(sinkage, abs(body.centreOfGravity[2] - start.centreOfGravity[2]))
    if (tick > ticks - settled) {
      waterline += waterlineAtOrigin(harness, loaded)
      pitch += body.pitch
    }
  }
  const { report } = loaded
  const checks = report.checks.map((check) => abs(check.lofted - check.printed.value) / check.tolerance)
  Object.assign(measurement.values, {
    [`${id}.waterlineAtOrigin`]: waterline / settled - flotation.z,
    [`${id}.trim`]: (pitch / settled - flotation.trim) / DEGREE,
    [`${id}.drift`]: drift,
    [`${id}.heel`]: heel / DEGREE,
    [`${id}.trimChange`]: trim / DEGREE,
    [`${id}.sinkage`]: sinkage,
    [`${id}.checks`]: max(0, ...checks),
  })
  Object.assign(measurement.logs, {
    [`${id}.loadCondition`]: design.loadCondition,
    [`${id}.sailSets`]: design.sailSets.join(' and '),
    [`${id}.mass.rigid`]: report.mass.mass,
    [`${id}.mass.rigCarried`]: report.rig.mass,
    [`${id}.checkCount`]: checks.length,
    // Where the world starts her: the rest of her rigid body alone, before the rig's weight settles her.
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
  // Her flotation over the last 5 s against the one the bake solved for her wave drag table. The bake's hydrostatics and
  // the hull law's buoyancy are two solves of one balance, the law's lever placing each section's buoyancy at its
  // station rather than at its immersed centroid (ADR 0016, Limits): on the H-boat 0.7 mm and 0.03 degrees apart. So
  // 1.5 mm and 0.05 degrees.
  { id: `${id}.waterlineAtOrigin`, unit: 'm', kind: 'band', min: -0.0015, max: 0.0015 },
  { id: `${id}.trim`, unit: 'deg', kind: 'band', min: -0.05, max: 0.05 },
  // Each the largest change from her start over the 20 s, bounded by what nobody aboard would see: a centimetre of
  // drift, five hundredths of a degree of heel or of trim and 5 mm of sinkage. A ship whose rig carries weight starts at
  // the rest of her rigid body and settles by the rig's share (ADR 0016, Limits): the H-boat's 15 kg, 2.8 mm and 0.01
  // degrees from her start, are most of what she moves.
  { id: `${id}.drift`, unit: 'm', kind: 'band', min: 0, max: 0.01 },
  { id: `${id}.heel`, unit: 'deg', kind: 'band', min: 0, max: 0.05 },
  { id: `${id}.trimChange`, unit: 'deg', kind: 'band', min: 0, max: 0.05 },
  { id: `${id}.sinkage`, unit: 'm', kind: 'band', min: 0, max: 0.005 },
  // The largest of her bake's checks, each its lofted figure's miss of the printed one over the tolerance it carries;
  // zero for a ship whose source prints nothing to check (the count is logged).
  { id: `${id}.checks`, unit: '1', kind: 'band', min: 0, max: 1 },
]

export const benchmark: Benchmark = {
  id: 'ship.fleet',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates: fleet.flatMap((ship) => shipGates(ship.id)),
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
