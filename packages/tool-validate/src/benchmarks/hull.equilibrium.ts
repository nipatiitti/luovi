// Released at rest at her class model's sailing flotation, the H-boat finds her own sinkage, trim and heel from
// buoyancy against her mass (ADR 0014: no righting coefficient, no prescribed rise) and stays there. The rest attitude
// the law solves for her design load, the rig's carried weight with it, reproduces the flotation the bake solved for her
// wave drag table.

import { type MassProperties, resolveLoad } from '@luovi/core'
import { abs, max } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { attitudeOf, BODY, createHull, createHullState, restAttitude, waterlineOf } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { designLoadOf } from './design-load.ts'
import { DEGREE, defaultConstants, flatWater, freeRun, shipHull, startAt } from './hull-rigs.ts'

/** s: released, then watched from SETTLED to RUN, past the heave and pitch decay (periods about 1.5 s). */
const RUN = 30
const SETTLED = 10

const measure = (harness: Harness): Measurement => {
  const { sailing } = hboatReference
  // The class model's flotation is in its sea water, so that is the water she is released in.
  const sea = flatWater({ ...defaultConstants(harness), waterDensity: sailing.waterDensity })
  const hull = shipHull(ships.hboat, sailing.loadCondition)
  const design = attitudeOf(hull, { z: sailing.waterlineAtOrigin, trim: sailing.trimDegrees * DEGREE })
  const state = createHullState(hull, startAt(design))
  let sinkage = 0
  let trim = 0
  let heel = 0
  let drift = 0
  freeRun(hull, state, {
    environment: sea,
    seconds: RUN,
    each: (t, s) => {
      if (t < SETTLED) return
      sinkage = max(sinkage, abs((s[BODY.z] ?? 0) - design.height))
      trim = max(trim, abs((s[BODY.pitch] ?? 0) - design.pitch))
      heel = max(heel, abs(s[BODY.roll] ?? 0))
      drift = max(drift, abs(s[BODY.u] ?? 0), abs(s[BODY.v] ?? 0))
    },
  })
  const rest = restAttitude(hull, sea.constants)
  const restLine = waterlineOf(hull, rest)

  // The design load floated as the bake floated it: the rigid body and the rig's carried weight about their common
  // centre, in the design water. The rest solve reads the load's mass and centre and not its inertia, so the rigid
  // body's inertia stands in for the whole.
  const designLoad = designLoadOf(ships.hboat, sea.constants)
  const total = designLoad.load.mass + designLoad.rig.mass
  const centre = (k: 0 | 1 | 2): number =>
    (designLoad.load.mass * designLoad.load.centre[k] + designLoad.rig.mass * designLoad.rig.centre[k]) / total
  const afloat: MassProperties = { ...designLoad.load, mass: total, centre: [centre(0), centre(1), centre(2)] }
  const designHull = createHull(ships.hboat.hull, afloat)
  const designWater = { ...sea.constants, waterDensity: designLoad.density }
  const designLine = waterlineOf(designHull, restAttitude(designHull, designWater))
  const { z: designZ, trim: designTrim } = ships.hboat.hull.waveDrag.flotation
  return {
    values: {
      sinkage,
      trim: trim / DEGREE,
      heel: heel / DEGREE,
      'designFlotation.z': designLine.z - designZ,
      'designFlotation.trim': (designLine.trim - designTrim) / DEGREE,
    },
    logs: {
      finalSinkage: (state[BODY.z] ?? 0) - design.height,
      finalTrimDegreesBowDown: ((state[BODY.pitch] ?? 0) - design.pitch) / DEGREE,
      finalHeelDegrees: (state[BODY.roll] ?? 0) / DEGREE,
      largestDriftSpeed: drift,
      // The solved rest attitude against where the release settled: the solve and the step agree on equilibrium.
      'rest.heightOverSettled': rest.height - (state[BODY.z] ?? 0),
      'rest.trimDegreesOverSettled': (rest.pitch - (state[BODY.pitch] ?? 0)) / DEGREE,
      'rest.waterlineAtOrigin': restLine.z,
      'rest.trimDegrees': restLine.trim / DEGREE,
      'rest.waterlineAtOrigin.classModel': sailing.waterlineAtOrigin,
      'rest.trimDegrees.classModel': sailing.trimDegrees,
      'designFlotation.loadCondition': designLoad.loadCondition,
      'designFlotation.sailSets': designLoad.sailSets.join(' and '),
      'designFlotation.waterlineAtOrigin': designZ,
      'designFlotation.trimDegrees': designTrim / DEGREE,
      loadMass: resolveLoad(ships.hboat, sailing.loadCondition).mass,
      'loadMass.classModel': sailing.mass,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'hull.equilibrium',
  step: 2,
  tier: 'full',
  scenario: null,
  // Each the largest departure from the class model's sailing flotation between 10 and 30 s after release. The class
  // model's flotation is a hydrostatic balance of the same lines and nearly the same load: its 1776.7 kg carry the
  // sails, boom and pole, which this ship's rig carries and the sailing load condition does not (14 kg, about 2 mm of
  // sinkage). So the honest differences are that, the lofting between stations and the table's interpolation: 0.03 m is
  // about 2 percent of the displaced volume over the waterplane, 1 degree of trim moves the ends by 0.06 m, and a
  // symmetric hull has no reason to heel.
  gates: [
    { id: 'sinkage', unit: 'm', kind: 'band', min: 0, max: 0.03 },
    { id: 'trim', unit: 'deg', kind: 'band', min: 0, max: 1 },
    { id: 'heel', unit: 'deg', kind: 'band', min: 0, max: 0.5 },
    // The law's rest of her design load, the rig's weight with it, less the bake's design flotation: the waterline's
    // height at station 5 and its trim. The bake integrates its stations and the law places each section's buoyancy at
    // its station rather than at its immersed centroid, two solves of one balance that a sweeper measured 0.69 mm and
    // 0.031 degrees apart (ADR 0016, Limits). So 1.5 mm and 0.05 degrees.
    { id: 'designFlotation.z', unit: 'm', kind: 'band', min: -0.0015, max: 0.0015 },
    { id: 'designFlotation.trim', unit: 'deg', kind: 'band', min: -0.05, max: 0.05 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
