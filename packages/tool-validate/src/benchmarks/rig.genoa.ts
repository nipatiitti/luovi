// A mainsail and an overlapping genoa against the sail dynamometer boat Fujin, who carried that sail plan (Masuyama et
// al. 2009, J. Mar. Sci. Technol. 14, 137-160, tables 3 to 5). Under main and 130% jib at 31 degrees apparent she
// measured lift coefficients from 1.22 to 1.59 and drag coefficients from 0.25 to 0.38 over her trims, and left
// sheeted for that wind in one at 37.9 degrees, 1.58 and 0.45. The fixture is the H-boat with a genoa of the same
// overlap, not Fujin: the gates hold the coefficients, which are what carries over between boats, and not her forces.
// The trends are those of Viola, Bot and Riotte 2013 (Int. J. Heat Fluid Flow 39, 90-101, figure 14): from the trim of
// most drive, sheeting the headsail harder loses drive.

import { cos, PI, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { GENOA_SAIL_AREA, hboatGenoaRig } from './rigs/hboatGenoa.ts'
import { AIR_DENSITY, run, setControl, startRig } from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 8
const SETTLE = 20

interface Coefficients {
  readonly lift: number
  readonly drag: number
  readonly drive: number
}

/** Coefficients with the wind `degrees` off the starboard bow, mainsheet and genoa sheet in m. */
const sail = (degrees: number, mainsheet: number, genoaSheet: number): Coefficients => {
  const bench = startRig(hboatGenoaRig, 8, 0.75)
  setControl(bench, 'mainsheet', mainsheet)
  setControl(bench, 'jibSheetPort', genoaSheet)
  const wind = [-WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0] as const
  const load = run(bench, wind, SETTLE)
  const pressure = 0.5 * AIR_DENSITY * WIND * WIND * GENOA_SAIL_AREA
  const drag = (load.force[0] * wind[0] + load.force[1] * wind[1]) / WIND
  const size2 = load.force[0] * load.force[0] + load.force[1] * load.force[1]
  return { lift: sqrt(size2 - drag * drag) / pressure, drag: drag / pressure, drive: load.force[0] / pressure }
}

const gates: readonly Gate[] = [
  { id: 'lift-coefficient', unit: '1', kind: 'band', min: 1.22, max: 1.59 },
  { id: 'drag-coefficient', unit: '1', kind: 'band', min: 0.25, max: 0.38 },
  // Fujin's first tabulated case has a thrust coefficient of 0.50.
  { id: 'drive-coefficient', unit: '1', kind: 'band', min: 0.35, max: 0.55 },
  // Left sheeted for a closer wind: measured 1.58 and 0.45.
  { id: 'lift-coefficient-oversheeted', unit: '1', kind: 'relative', target: 1.58, tolerance: 0.15 },
  { id: 'drag-coefficient-oversheeted', unit: '1', kind: 'relative', target: 0.45, tolerance: 0.2 },
  // The genoa sheeted 0.3 m harder is stalled along its upper leech and gives less drive.
  { id: 'drive-genoa-hardened', unit: '1', kind: 'band', min: 0.3, max: 0.8 },
  // Mainsheet and genoa sheet both eased past the trim: the mainsail lifts in the genoa's backwind and the lift goes.
  { id: 'lift-both-eased', unit: '1', kind: 'band', min: 0.2, max: 0.6 },
]

const measure = (): Measurement => {
  const trimmed = sail(31, 0.93, 0.7)
  const closer = sail(38, 1, 0.7)
  const hardened = sail(31, 0.93, 0.4)
  const eased = sail(31, 1.1, 0.8)
  return {
    values: {
      'lift-coefficient': trimmed.lift,
      'drag-coefficient': trimmed.drag,
      'drive-coefficient': trimmed.drive,
      'lift-coefficient-oversheeted': closer.lift,
      'drag-coefficient-oversheeted': closer.drag,
      'drive-genoa-hardened': hardened.drive / trimmed.drive,
      'lift-both-eased': eased.lift / trimmed.lift,
    },
    logs: { 'lift-genoa-hardened': hardened.lift, 'drag-genoa-hardened': hardened.drag },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.genoa',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async () => measure(),
}
