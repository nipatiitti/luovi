// The section tables and the buoyancy they carry (ADR 0014): the added mass solve on the two shapes with a closed form,
// and the H-boat's displaced volume and righting arms against her class model's own hydrostatics.

import { type HullBlock, resolveLoad } from '@luovi/core'
import { PI } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { attitudeOf, prepareSections, READOUT, SECTION, SECTION_STRIDE } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, freeFloating, holdAt, shipHull, towedAt } from './hull-rigs.ts'
import { circle, plate } from './hulls/shapes.ts'

/** The upright section of a prism's first station at its waterline, body z 0, per unit density. */
const sectionAtWaterline = (block: HullBlock): Float64Array => {
  const tables = prepareSections(block)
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
  const plateSection = sectionAtWaterline(plate(depth).block)
  const circleSection = sectionAtWaterline(circle(radius).block)
  values.plateSway = (plateSection[SECTION.swayMass] ?? 0) / ((PI / 2) * depth * depth)
  values.circleSway = (circleSection[SECTION.swayMass] ?? 0) / ((PI / 2) * radius * radius)
  values.circleHeave = (circleSection[SECTION.heaveMass] ?? 0) / ((PI / 2) * radius * radius)
  logs.circleArea = circleSection[SECTION.area] ?? 0
  logs.circleAreaExact = (PI / 2) * radius * radius
  logs.plateSwayMassZ = plateSection[SECTION.swayMassZ] ?? 0

  // Held at the class model's sailing flotation in its sea water: the volume the law's tables displace there.
  const { sailing, rightingArms } = hboatReference
  const sea = flatWater({ ...defaultConstants(harness), waterDensity: sailing.waterDensity })
  const gravity = sea.constants.gravity
  const sailingHull = shipHull(ships.hboat, sailing.loadCondition)
  const atClassFlotation = attitudeOf(sailingHull, { z: sailing.waterlineAtOrigin, trim: sailing.trimDegrees * DEGREE })
  const atDesign = holdAt(sailingHull, sea, towedAt(0, 0, 0, atClassFlotation.height, atClassFlotation.pitch))
  values.displacedVolume = (atDesign[READOUT.buoyancy] ?? 0) / (sailing.waterDensity * gravity)
  logs.sailingLoadMass = resolveLoad(ships.hboat, sailing.loadCondition).mass
  logs['sailingLoadMass.classModel'] = sailing.mass

  // The weighed boat floating free at each heel in the class model's sea water.
  const water = flatWater({ ...sea.constants, waterDensity: rightingArms.waterDensity })
  const weighed = shipHull(ships.hboat, rightingArms.loadCondition)
  const weighedMass = resolveLoad(ships.hboat, rightingArms.loadCondition).mass
  const weight = weighedMass * gravity
  logs.weighedLoadMass = weighedMass
  for (const { heelDegrees, arm: classArm } of rightingArms.curve.filter((point) =>
    LOGGED_HEELS.has(point.heelDegrees),
  )) {
    const floating = freeFloating(weighed, water, heelDegrees * DEGREE).readout
    // Heeled to starboard, the righting moment turns the boat to port: a negative roll moment.
    const arm = -(floating[READOUT.rollMoment] ?? 0) / weight
    if (GZ_HEELS.includes(heelDegrees)) values[`gz${String(heelDegrees)}`] = arm
    else logs[`gz${String(heelDegrees)}`] = arm
    logs[`gz${String(heelDegrees)}.classModel`] = classArm
  }
  return { values, logs }
}

/** The heels the righting arm is gated at; the larger ones are logged, where the cabin trunk the lines lack is wet. */
const GZ_HEELS: readonly number[] = [10, 20, 30]
/** Every heel the righting arm is computed at. */
const LOGGED_HEELS: ReadonlySet<number> = new Set([10, 20, 30, 45, 60, 90])

/** The weighed boat's righting arm from her class model at a heel in degrees, m. */
const classModelGz = (heelDegrees: number): number =>
  hboatReference.rightingArms.curve.find((point) => point.heelDegrees === heelDegrees)?.arm ?? Number.NaN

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
    // The class model's displaced volume at its sailing flotation in sea water, appendages included (hboatReference,
    // from the class table of offsets); 2 percent covers the lofting between stations.
    {
      id: 'displacedVolume',
      unit: 'm^3',
      kind: 'relative',
      target: hboatReference.sailing.displacementVolume,
      tolerance: 0.02,
    },
    // The weighed boat's righting arm at free trim in sea water (the class model, hboatReference.rightingArms). The
    // class model counts the cabin trunk watertight and these lines end at the deck edge, so 12 percent is left for the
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
