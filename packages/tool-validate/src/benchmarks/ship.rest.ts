// The H-boat loaded whole by the world and left alone (ADR 0016): hull, rig and load floated together on flat water in
// still air with her jib bent on. She floats where her class model floats her certificate condition, stays put while
// her sails hang, the hull carries everything aboard, and her crew on a rail heels her as far as her measured righting
// arm says. Read through the harness alone: the load report, the state through readShipBody and the derived buffer.

import { composeRig, type RigDefinition, type ShipDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { abs, cos, max, PI, sin, sqrt } from '@luovi/core/math'
import { balticWater, hboatReference, ships } from '@luovi/data'
import { readShipBody, type WorldShip } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'

const DEGREE = PI / 180
const hboat: ShipDefinition = ships.hboat
const SAIL_SETS = ['jib']
const TUNING = 'northMedium'
/** s she is left alone for. */
const REST = 30
/** s at the end of the rest over which her flotation and the rig's pull are read. */
const SETTLED = 10
/** s from the crew's move to the start of the mean heel, and the mean's length: about four roll periods each. */
const CREW_SETTLE = 20
const CREW_MEAN = 20

const { certificate, sailing, weighed, rightingArms } = hboatReference

/** The class model's sea water. Nothing moves through it at rest, so its viscosity does not count. */
const seaWater = (density: number) => ({
  density: { value: density, src: `${certificate.src}: the class model's sea water` },
  kinematicViscosity: balticWater.kinematicViscosity,
})

/** Flat water, still air, the H-boat in a load condition at the origin heading east. */
const atRest = (loadCondition: string, density: number) => ({
  version: 2,
  seed: 1,
  environment: { wind: { vector10m: [0, 0] }, depth: 60, water: seaWater(density) },
  ships: [{ definition: hboat.id, loadCondition, tuning: TUNING, sailSets: SAIL_SETS, pose: { x: 0, y: 0, yaw: 0 } }],
})

const TICKS = (seconds: number): number => seconds * TICKS_PER_SECOND

/** The world's one ship. */
const onlyShip = (harness: Harness): WorldShip => {
  const ship = harness.ships[0]
  if (ship === undefined) throw new Error('the scenario loaded no ship')
  return ship
}

/** m, the water surface's body z at x 0 for a hull at rest on flat water: where body z meets world z 0. */
const waterlineAtOrigin = (harness: Harness, ship: WorldShip): number => {
  const body = readShipBody(harness.state, ship)
  return -body.origin[2] / (body.rotation[8] ?? 1)
}

/** N, the rig's pull on the hull down the world's z: its body-frame force in the derived buffer, turned to the world. */
const rigWeightOnHull = (harness: Harness, ship: WorldShip): number => {
  const { rotation } = readShipBody(harness.state, ship)
  const at = ship.regions.derived.rigLoads.offset
  const d = harness.derived
  return -(
    (rotation[6] ?? 0) * (d[at] ?? 0) +
    (rotation[7] ?? 0) * (d[at + 1] ?? 0) +
    (rotation[8] ?? 0) * (d[at + 2] ?? 0)
  )
}

/**
 * kg: everything aboard as the definition counts it, independent of how the world splits it: the load condition's mass
 * items, and every part of the composed rig, its spars, free nodes and free edges and each sail's cloth over its cut, the
 * girth and roach of each station joined by straight lines, times its height (the mean of its two edges from corner to
 * corner as the rig stands at rest, read from the derived buffer's rig nodes).
 */
const aboard = (harness: Harness, ship: WorldShip, rig: RigDefinition, loadCondition: string): number => {
  const items = (hboat.loadConditions[loadCondition]?.items ?? []).reduce(
    (sum, id) => sum + (hboat.massItems.find((item) => item.id === id)?.mass ?? 0),
    0,
  )
  const nodes = ship.regions.derived.rigNodes.offset
  const span = (from: string, to: string): number => {
    const a = nodes + 3 * rig.nodes.findIndex((node) => node.id === from)
    const b = nodes + 3 * rig.nodes.findIndex((node) => node.id === to)
    const d = harness.derived
    const dx = (d[a] ?? 0) - (d[b] ?? 0)
    const dy = (d[a + 1] ?? 0) - (d[b + 1] ?? 0)
    const dz = (d[a + 2] ?? 0) - (d[b + 2] ?? 0)
    return sqrt(dx * dx + dy * dy + dz * dz)
  }
  const spars = rig.spars.reduce((sum, spar) => sum + spar.mass, 0)
  const free = rig.nodes.reduce((sum, node) => sum + (node.kind === 'free' ? node.mass : 0), 0)
  const sails = rig.sails.reduce((sum, sail) => {
    const edges = [sail.edgeA, sail.edgeB].reduce(
      (total, edge) => total + (edge.attach === 'free' ? edge.linearMass * edge.length : 0),
      0,
    )
    const cut = [...sail.girths].sort((p, q) => p.at - q.at)
    let girthOverHeight = 0
    for (let i = 1; i < cut.length; i += 1) {
      const low = cut[i - 1]
      const high = cut[i]
      if (low !== undefined && high !== undefined) {
        girthOverHeight += (high.at - low.at) * 0.5 * (low.length + low.roach + high.length + high.roach)
      }
    }
    const { a0, a1, b0, b1 } = sail.corners
    const height = 0.5 * (span(a0, a1) + span(b0, b1))
    return sum + edges + sail.cloth.arealMass.value * girthOverHeight * height
  }, 0)
  return items + spars + free + sails
}

/**
 * m, the sailing load's righting arm at a heel (rad) from the class model's: the weighed boat's curve
 * (hboatReference.rightingArms), linear between its 5 degree points, moved by the two loads' metacentric heights in
 * sin(heel). That carries the sailing load's higher centre of gravity and its fuller waterplane exactly at small heels
 * and leaves the curve's shape the weighed boat's.
 */
const sailingArm = (heel: number): number => {
  const degrees = abs(heel) / DEGREE
  const curve = rightingArms.curve
  const upper = curve.findIndex((point) => point.heelDegrees >= degrees)
  const high = curve[max(1, upper)]
  const low = curve[max(1, upper) - 1]
  if (high === undefined || low === undefined) throw new Error(`no righting arm at ${String(degrees)} degrees`)
  const arm = low.arm + ((high.arm - low.arm) * (degrees - low.heelDegrees)) / (high.heelDegrees - low.heelDegrees)
  return arm + (sailing.metacentricHeight - weighed.metacentricHeight) * sin(abs(heel))
}

/**
 * rad: the heel at which a weight `crew` (kg) moved `arm` (m) across a boat of `displacement` (kg) is balanced by her
 * righting arm, the crew's lever shortening with the cosine of the heel. Bisection on a curve that rises past it.
 */
const heelFor = (crew: number, arm: number, displacement: number): number => {
  let low = 0
  let high = 40 * DEGREE
  for (let i = 0; i < 60; i += 1) {
    const mid = 0.5 * (low + high)
    if (displacement * sailingArm(mid) < crew * arm * cos(mid)) low = mid
    else high = mid
  }
  return 0.5 * (low + high)
}

const crew = hboat.controls.find((control) => control.kind === 'mass')
if (crew === undefined) throw new Error('the H-boat has no crew control')
const crewItem = hboat.massItems.find((item) => item.id === crew.item)
if (crewItem === undefined) throw new Error('the H-boat has no crew item')

/** The heel (rad, to starboard) she holds over CREW_MEAN once the crew has been at `value` for CREW_SETTLE. */
const heelWithCrewAt = (harness: Harness, ship: WorldShip, value: number): number => {
  harness.applyInput({ kind: 'control', ship: ship.instance, control: crew.id, target: value })
  harness.step(TICKS(CREW_SETTLE))
  let sum = 0
  const ticks = TICKS(CREW_MEAN)
  for (let i = 0; i < ticks; i += 1) {
    harness.step(1)
    sum += readShipBody(harness.state, ship).roll
  }
  return sum / ticks
}

const measure = (harness: Harness): Measurement => {
  // The certificate condition with her sails bent on, left alone.
  harness.load(atRest(certificate.loadCondition, certificate.waterDensity))
  const ship = onlyShip(harness)
  const rig = composeRig(hboat.rig, SAIL_SETS, hboat.tunings[TUNING])
  const everything = aboard(harness, ship, rig, certificate.loadCondition)
  const start = readShipBody(harness.state, ship)
  const gravity = harness.environment.constants.gravity
  let drift = 0
  let heel = 0
  let trim = 0
  let sinkage = 0
  let rigWeight = 0
  let waterline = 0
  let pitch = 0
  const settledFrom = TICKS(REST - SETTLED)
  for (let tick = 1; tick <= TICKS(REST); tick += 1) {
    harness.step(1)
    const body = readShipBody(harness.state, ship)
    drift = max(
      drift,
      sqrt(
        (body.centreOfGravity[0] - start.centreOfGravity[0]) * (body.centreOfGravity[0] - start.centreOfGravity[0]) +
          (body.centreOfGravity[1] - start.centreOfGravity[1]) * (body.centreOfGravity[1] - start.centreOfGravity[1]),
      ),
    )
    heel = max(heel, abs(body.roll - start.roll))
    trim = max(trim, abs(body.pitch - start.pitch))
    sinkage = max(sinkage, abs(body.centreOfGravity[2] - start.centreOfGravity[2]))
    if (tick > settledFrom) {
      rigWeight += rigWeightOnHull(harness, ship)
      waterline += waterlineAtOrigin(harness, ship)
      pitch += body.pitch
    }
  }
  const settled = TICKS(SETTLED)
  const carried = ship.report.mass.mass + rigWeight / settled / gravity

  // The sailing load, her crew aboard, moved to each rail in turn.
  harness.load(atRest(sailing.loadCondition, sailing.waterDensity))
  const sailingShip = onlyShip(harness)
  const displacement = sailingShip.report.mass.mass + sailingShip.report.rig.mass
  const railArm = abs(crew.to[1] - crew.from[1]) / 2
  const expected = heelFor(crewItem.mass, railArm, displacement)
  // The crew control runs from the port rail (0) to the starboard rail (1); to port she heels to port, negative.
  const port = heelWithCrewAt(harness, sailingShip, crew.min)
  const starboard = heelWithCrewAt(harness, sailingShip, crew.max)

  return {
    values: {
      waterlineAtOrigin: waterline / settled,
      trim: pitch / settled / DEGREE,
      drift,
      heel: heel / DEGREE,
      trimChange: trim / DEGREE,
      sinkage,
      aboard: carried - everything,
      crewToStarboard: starboard / expected,
      crewToPort: -port / expected,
    },
    logs: {
      'flotation.waterlineAtOrigin.classModel': certificate.waterlineAtOrigin,
      'flotation.trimDegrees.classModel': certificate.trimDegrees,
      'flotation.restWaterline.hullLaw': ship.report.waterline.z,
      'flotation.restTrimDegrees.hullLaw': ship.report.waterline.trim / DEGREE,
      'mass.rigid': ship.report.mass.mass,
      'mass.rigCarried': ship.report.rig.mass,
      'mass.rigWeightOnHull': rigWeight / settled / gravity,
      'rest.settledSinkage': ship.report.waterline.z - waterline / settled,
      'rest.settledTrimDegrees': (pitch / settled - ship.report.waterline.trim) / DEGREE,
      'mass.everythingAboard': everything,
      'mass.classModelCertificate': certificate.mass,
      'crew.expectedHeelDegrees': expected / DEGREE,
      'crew.portHeelDegrees': port / DEGREE,
      'crew.starboardHeelDegrees': starboard / DEGREE,
      'crew.displacement': displacement,
      'crew.lever': railArm,
      definitionHash: ship.report.definitionHash,
    },
  }
}

const gates: readonly Gate[] = [
  // Her flotation over the last 10 s of the rest against the class model's certificate condition, 47 mm below the
  // construction waterline at station 5 and 0.66 degrees bow up (hboatReference.certificate). The known differences:
  // the bake's flotation of the same lines lies 0.07 degrees further bow up than the class model's at the sailing load
  // (its loft, not its sums), the hull law's rest another 0.03 degrees and 0.7 mm (ADR 0016, Limits), and this load
  // carries the 9.6 kg of sails and sheets the class model's certificate weight leaves out, 1.3 mm at 7.3 kg/mm. So
  // 3 mm and 0.15 degrees.
  {
    id: 'waterlineAtOrigin',
    unit: 'm',
    kind: 'band',
    min: certificate.waterlineAtOrigin - 0.003,
    max: certificate.waterlineAtOrigin + 0.003,
  },
  {
    id: 'trim',
    unit: 'deg',
    kind: 'band',
    min: certificate.trimDegrees - 0.15,
    max: certificate.trimDegrees + 0.15,
  },
  // Each the largest change from her start over the 30 s, bounded by what nobody aboard would see: a centimetre of
  // drift, five hundredths of a degree of heel, a tenth of a degree of trim (7 mm at her ends) and 5 mm of sinkage. She
  // starts at the hull law's rest of her rigid body and the rig's 15 kg settle her by their share, 2.2 mm and 0.02
  // degrees bow down (logged as rest.settled*), with a swing as she takes them up and the boom and cloth drop onto their
  // sheets from where the definition draws them.
  { id: 'drift', unit: 'm', kind: 'band', min: 0, max: 0.01 },
  { id: 'heel', unit: 'deg', kind: 'band', min: 0, max: 0.05 },
  { id: 'trimChange', unit: 'deg', kind: 'band', min: 0, max: 0.1 },
  { id: 'sinkage', unit: 'm', kind: 'band', min: 0, max: 0.005 },
  // kg: the rig's weight on the hull over the last 10 s of the rest, over g, and the rigid body's mass, less everything
  // aboard as the definition counts it; exact to 10 g, where the sails settling on their sheets leave the rig's pull.
  { id: 'aboard', unit: 'kg', kind: 'band', min: -0.01, max: 0.01 },
  // The heel her crew on a rail gives over the heel her class model's righting arm gives for that moment. The class
  // arm is the weighed boat's moved to the sailing load, the hull law holds the weighed arm to 12 percent (hull.sections)
  // and the cabin trunk is not modelled; so 15 percent.
  { id: 'crewToStarboard', unit: '1', kind: 'relative', target: 1, tolerance: 0.15 },
  { id: 'crewToPort', unit: '1', kind: 'relative', target: 1, tolerance: 0.15 },
]

export const benchmark: Benchmark = {
  id: 'ship.rest',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
