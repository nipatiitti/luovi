// The section tables and the buoyancy they carry (ADR 0014): the added mass solve on the two shapes with a closed form,
// and the H-boat's displaced volume and righting arms against her class model's own hydrostatics.

import { PI } from '@luovi/core/math'
import { createHull, type HullLines, prepareSections, READOUT, SECTION, SECTION_STRIDE } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, freeFloating, holdAt, towedAt } from './hull-rigs.ts'
import { hboat, weighedHBoat } from './hulls/lines.ts'
import { circle, plate } from './hulls/shapes.ts'

/** The upright section of a prism's first station at its datum waterline, per unit density. */
const sectionAtWaterline = (lines: HullLines): Float64Array => {
  const tables = prepareSections(lines)
  const n = tables.stationCount
  const out = new Float64Array(n * SECTION_STRIDE)
  tables.sample(new Float64Array(n), new Float64Array(n), out)
  return out
}

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}

  const depth = 1
  const radius = 1
  const plateSection = sectionAtWaterline(plate(depth))
  const circleSection = sectionAtWaterline(circle(radius))
  values.plateSway = (plateSection[SECTION.swayMass] ?? 0) / ((PI / 2) * depth * depth)
  values.circleSway = (circleSection[SECTION.swayMass] ?? 0) / ((PI / 2) * radius * radius)
  values.circleHeave = (circleSection[SECTION.heaveMass] ?? 0) / ((PI / 2) * radius * radius)
  logs.circleArea = circleSection[SECTION.area] ?? 0
  logs.circleAreaExact = (PI / 2) * radius * radius
  logs.plateSwayMassZ = plateSection[SECTION.swayMassZ] ?? 0

  const boat = hboat()
  // The class model's hydrostatics are in its sea water; the comparison takes that density.
  const sea = flatWater({ ...defaultConstants(harness), waterDensity: boat.reference.seaWaterDensity })
  const gravity = sea.constants.gravity
  const sailing = createHull(boat.sailing)
  const atDesign = holdAt(sailing, sea, towedAt(0, 0, 0, boat.sailing.centreOfGravity[1]))
  values.displacedVolume = (atDesign[READOUT.buoyancy] ?? 0) / (boat.reference.seaWaterDensity * gravity)
  logs.sailingMassVolume = boat.sailing.mass / boat.reference.seaWaterDensity

  const weighed = createHull(weighedHBoat(boat))
  const weight = boat.weighed.mass * gravity
  for (const { heelDegrees, gz } of boat.reference.weighedGz) {
    const floating = freeFloating(weighed, sea, heelDegrees * DEGREE).readout
    // Heeled to starboard, the righting moment turns the boat to port: a negative roll moment.
    const arm = -(floating[READOUT.rollMoment] ?? 0) / weight
    if (GZ_HEELS.includes(heelDegrees)) values[`gz${String(heelDegrees)}`] = arm
    else logs[`gz${String(heelDegrees)}`] = arm
    logs[`gz${String(heelDegrees)}.classModel`] = gz
  }
  return { values, logs }
}

/** The heels the righting arm is gated at; the larger ones are logged, where the cabin trunk the lines lack is wet. */
const GZ_HEELS: readonly number[] = [10, 20, 30]

/** The class model's own hydrostatics, read from the fixture so the gates and the boat cannot drift apart. */
const CLASS_MODEL = hboat().reference

/** The weighed boat's righting arm from her class model at a heel in degrees, m. */
const classModelGz = (heelDegrees: number): number =>
  CLASS_MODEL.weighedGz.find((entry) => entry.heelDegrees === heelDegrees)?.gz ?? Number.NaN

const addedMassGate = (id: string): Gate => ({ id, unit: '1', kind: 'relative', target: 1, tolerance: 0.03 })

export const benchmark: Benchmark = {
  id: 'hull.sections',
  step: 2,
  tier: 'quick',
  // Each check builds its own water.
  scenario: null,
  gates: [
    // Over (pi/2) T^2 for a plate of draft T and (pi/2) R^2 for a half-immersed circle, the rigid-wall sway and the
    // constant-pressure heave added masses of the 2D double body (Newman 1977, Marine Hydrodynamics, 4.13; Lewis 1929).
    // The 3 percent is the panel solve's own error on a smooth shape.
    addedMassGate('plateSway'),
    addedMassGate('circleSway'),
    addedMassGate('circleHeave'),
    // The class model's displaced volume at the sailing waterline in sea water, appendages included (the fixture's
    // reference.displacementVolume, from the class table of offsets); 2 percent covers the lofting between stations.
    { id: 'displacedVolume', unit: 'm^3', kind: 'relative', target: CLASS_MODEL.displacementVolume, tolerance: 0.02 },
    // The weighed boat's righting arm at free trim in sea water (the class model, reference.weighedBoat.gz). The class
    // model counts the cabin trunk watertight and these lines end at the deck edge, so 12 percent is left for the
    // trunk and the deck edge's immersion at 30 degrees.
    ...GZ_HEELS.map((heel): Gate => ({
      id: `gz${String(heel)}`,
      unit: 'm',
      kind: 'relative',
      target: classModelGz(heel),
      tolerance: 0.12,
    })),
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
