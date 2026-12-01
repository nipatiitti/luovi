// Released at rest at the design attitude, the H-boat finds her own sinkage, trim and heel from buoyancy against her
// mass (ADR 0014: no righting coefficient, no prescribed rise) and stays there.

import { abs, max } from '@luovi/core/math'
import { BODY, createHull, createHullState } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, freeRun } from './hull-rigs.ts'
import { hboat } from './hulls/lines.ts'

/** s: released, then watched from SETTLED to RUN, past the heave and pitch decay (periods about 1.5 s). */
const RUN = 30
const SETTLED = 10

const measure = (harness: Harness): Measurement => {
  const boat = hboat()
  // The design attitude is the sailing waterline in the class model's sea water, so that is the water it is released in.
  const sea = flatWater({ ...defaultConstants(harness), waterDensity: boat.reference.seaWaterDensity })
  const hull = createHull(boat.sailing)
  const design = boat.sailing.centreOfGravity[1]
  const state = createHullState(hull)
  let sinkage = 0
  let trim = 0
  let heel = 0
  let drift = 0
  freeRun(hull, state, {
    environment: sea,
    seconds: RUN,
    each: (t, s) => {
      if (t < SETTLED) return
      sinkage = max(sinkage, abs((s[BODY.z] ?? 0) - design))
      trim = max(trim, abs(s[BODY.pitch] ?? 0))
      heel = max(heel, abs(s[BODY.roll] ?? 0))
      drift = max(drift, abs(s[BODY.u] ?? 0), abs(s[BODY.v] ?? 0))
    },
  })
  return {
    values: { sinkage, trim: trim / DEGREE, heel: heel / DEGREE },
    logs: {
      finalSinkage: (state[BODY.z] ?? 0) - design,
      finalTrimDegreesBowDown: (state[BODY.pitch] ?? 0) / DEGREE,
      finalHeelDegrees: (state[BODY.roll] ?? 0) / DEGREE,
      largestDriftSpeed: drift,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'hull.equilibrium',
  step: 2,
  tier: 'full',
  scenario: null,
  // Each the largest departure from the design attitude between 10 and 30 s after release. The class model's sailing
  // waterline is a hydrostatic balance of the same lines and mass (the fixture's note), so the only honest differences
  // are the lofting between stations and the table's interpolation: 0.03 m is about 2 percent of the displaced volume
  // over the waterplane, 1 degree of trim moves the ends by 0.06 m, and a symmetric hull has no reason to heel.
  gates: [
    { id: 'sinkage', unit: 'm', kind: 'band', min: 0, max: 0.03 },
    { id: 'trim', unit: 'deg', kind: 'band', min: 0, max: 1 },
    { id: 'heel', unit: 'deg', kind: 'band', min: 0, max: 0.5 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
