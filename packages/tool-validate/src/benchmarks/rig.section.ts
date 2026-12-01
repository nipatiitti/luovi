// The sail flow against what theory and the wind tunnel give for the plainest sail there is (ADR 0015): a rectangle
// of cloth between two posts. The targets are not the model's own numbers: thin-aerofoil theory and Helmbold's formula
// for the lift slope, less what a measured flat plate has let go by 4 degrees, Marchaj's measured maximum lift for a
// 10% cambered section and Hoerner's plate. The blind spot: the section constants are fitted to Milgram's sections of
// 12% to 18% camber, and no gate here holds the law to a section it was not fitted to but Marchaj's.

import { PI, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { AIR_DENSITY, run, startRig } from './rigs/run.ts'
import { wingRig } from './rigs/wing.ts'

const DEGREE = PI / 180
const WIND = 10
const CHORD = 2
/** A span this long leaves the middle of the wing in two-dimensional flow. */
const LONG = 200
/** Cloth 2.63% longer than the chord bellies to 10% of it: an arc's length is 1 + 8/3 of the camber squared. */
const CAMBERED = CHORD * (1 + (8 / 3) * 0.1 * 0.1)
const SECONDS = 10

/** Lift and drag coefficients of the wing with its chord turned `degrees` to the wind. */
const polar = (degrees: number, span: number, girth: number): { lift: number; drag: number } => {
  const bench = startRig(wingRig(degrees * DEGREE, span, CHORD, girth), 8, 0)
  const load = run(bench, [-WIND, 0, 0], SECONDS)
  const scale = 0.5 * AIR_DENSITY * WIND * WIND * span * CHORD
  // The cloth trails toward +y, so its lift is toward -y.
  return { lift: -load.force[1] / scale, drag: -load.force[0] / scale }
}

const gates: readonly Gate[] = [
  // Against thin-aerofoil theory, C_L = 2 pi sin(alpha): a thin plate with a sharp edge has begun to let go at 4
  // degrees and carries 0.91 of it (Boutet, Dimitriadis and Amandolese 2020, J. Fluids Struct. 93, 102852, table 7).
  { id: 'lift-slope-2d', unit: '1', kind: 'relative', target: 0.92, tolerance: 0.05 },
  // Against Helmbold 1942, dC_L/dalpha = 2 pi AR / (2 + sqrt(AR^2 + 4)): the downwash leaves the plate at a smaller
  // angle to its own flow, so it has let go a little less than in two dimensions.
  { id: 'lift-slope-ar6', unit: '1', kind: 'relative', target: 0.94, tolerance: 0.05 },
  // Marchaj, Aero-Hydrodynamics of Sailing: 1.75 for a 10% cambered sail section; the fit sits about a tenth under,
  // as it does under Milgram's deeper sections past 12 degrees (see sailAero.ts).
  { id: 'max-lift-10-percent', unit: '1', kind: 'band', min: 1.5, max: 1.9 },
  // Hoerner 1965, Fluid-Dynamic Drag, chapter 3: 1.17 to 1.2 for a plate square to the flow.
  { id: 'drag-square-on', unit: '1', kind: 'relative', target: 1.2, tolerance: 0.05 },
  // Cloth has no front: the wind on the other face gives the mirrored force.
  { id: 'other-face', unit: '1', kind: 'band', min: -1e-9, max: 1e-9 },
]

const measure = (): Measurement => {
  const small = 4
  const flat2d = polar(small, LONG, CHORD)
  // The wing stands on the plane no air crosses, half of a wing twice as long: 3 chords high is aspect ratio 6.
  const flat6 = polar(small, 3 * CHORD, CHORD)
  const helmbold = (2 * PI * 6) / (2 + sqrt(6 * 6 + 4))
  let best = 0
  let bestAt = 0
  const details: Record<string, number | string>[] = []
  for (const degrees of [8, 10, 12, 14, 16, 20, 30]) {
    const point = polar(degrees, LONG, CAMBERED)
    details.push({ incidence: degrees, lift: point.lift, drag: point.drag })
    if (point.lift > best) {
      best = point.lift
      bestAt = degrees
    }
  }
  const square = polar(90, LONG, CAMBERED)
  const front = polar(10, LONG, CAMBERED)
  const back = polar(-10, LONG, CAMBERED)
  return {
    values: {
      'lift-slope-2d': flat2d.lift / (2 * PI * sin(small * DEGREE)),
      'lift-slope-ar6': flat6.lift / (helmbold * small * DEGREE),
      'max-lift-10-percent': best,
      'drag-square-on': square.drag,
      'other-face': front.lift + back.lift,
    },
    logs: { 'max-lift-at-degrees': bestAt, 'flat-ar6-drag': flat6.drag },
    details,
  }
}

export const benchmark: Benchmark = {
  id: 'rig.section',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async () => measure(),
}
