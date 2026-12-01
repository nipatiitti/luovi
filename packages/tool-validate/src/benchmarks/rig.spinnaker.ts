// A spinnaker through the same model as every other sail (ADR 0015): cloth with neither edge on a spar or a stay, its
// tack on a pole and its clew on a sheet. Nothing in the code knows it is a spinnaker. The gates check what a trimmer
// knows: on a reach it flies steadily at one sheet length, sheeted harder it stalls and gives less, eased past the
// point where its luff curls it collapses, and before the wind it stands square and pulls. The bands on the forces are
// orders of magnitude: Collie 2006 (PhD thesis, University of Auckland, figure 2.12) measured a lift coefficient up to
// 1.81 on a rigid model of a mainsail and spinnaker cut to their best shape, and soft cloth flown from three corners
// stands well short of that. The blind spot: the sail's size is an estimate, and no gate here is a measured force of
// this boat.

import { cos, PI, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { hboatSpinnakerRig } from './rigs/hboatSpinnaker.ts'
import { AIR_DENSITY, type MeanLoad, run, setControl, startRig } from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 6
/** m^2: mainsail and spinnaker as cut. */
const AREA = 14.2 + 34
const SETTLE = 30

/** Pole 45 degrees off the bow and the boom well out, for a wind 120 degrees off the bow. */
const REACHING: Readonly<Record<string, number>> = { mainsheet: 2.4, guy: 5.4, foreguy: 2.8 }
/** Pole squared and the boom right out, for a wind 170 degrees off the bow. */
const RUNNING: Readonly<Record<string, number>> = { mainsheet: 3.3, guy: 4.2, foreguy: 4, spinnakerSheet: 3.6 }

/** The mean load in a wind from `degrees` off the bow on the starboard side. */
const sail = (degrees: number, controls: Readonly<Record<string, number>>): MeanLoad => {
  const bench = startRig(hboatSpinnakerRig, 8, 0.75)
  for (const [id, value] of Object.entries(controls)) setControl(bench, id, value)
  return run(bench, [-WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0], SETTLE)
}

const size = (load: MeanLoad): number => sqrt(load.force[0] * load.force[0] + load.force[1] * load.force[1])

const gates: readonly Gate[] = [
  // Drive of main and spinnaker on their cut area, reaching: a force coefficient near 1 pointing mostly forward.
  { id: 'drive-coefficient-reaching', unit: '1', kind: 'band', min: 0.8, max: 1.6 },
  { id: 'force-coefficient-reaching', unit: '1', kind: 'band', min: 0.9, max: 1.9 },
  // A spinnaker that is drawing stands where it is; its pull pulses by about a tenth as the upper luff breathes.
  { id: 'shake-reaching', unit: '1', kind: 'band', min: 0, max: 0.2 },
  // Sheeted a metre too hard it is stalled and gives less.
  { id: 'drive-oversheeted', unit: '1', kind: 'band', min: 0.6, max: 0.95 },
  // Eased two metres too far the luff curls, the cloth empties and the drive goes.
  { id: 'drive-eased-too-far', unit: '1', kind: 'band', min: 0.2, max: 0.8 },
  // Before the wind: a bag's drag on what the mainsail's shadow leaves of it. Hoerner 1965, chapter 3, gives 1.2 to
  // 1.4 for plates and cups on their own frontal area; the cloth stands at about half its cut area across the wind.
  { id: 'drive-coefficient-running', unit: '1', kind: 'band', min: 0.4, max: 1.2 },
]

const measure = (): Measurement => {
  const pressure = 0.5 * AIR_DENSITY * WIND * WIND * AREA
  const drawing = sail(120, { ...REACHING, spinnakerSheet: 4 })
  const stalled = sail(120, { ...REACHING, spinnakerSheet: 3 })
  const curled = sail(120, { ...REACHING, spinnakerSheet: 6 })
  const running = sail(170, RUNNING)
  return {
    values: {
      'drive-coefficient-reaching': drawing.force[0] / pressure,
      'force-coefficient-reaching': size(drawing) / pressure,
      'shake-reaching': drawing.spread / size(drawing),
      'drive-oversheeted': stalled.force[0] / drawing.force[0],
      'drive-eased-too-far': curled.force[0] / drawing.force[0],
      'drive-coefficient-running': running.force[0] / pressure,
    },
    logs: {
      'side-force-reaching': drawing.force[1],
      'shake-eased-too-far': curled.spread / size(curled),
      'shake-running': running.spread / size(running),
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.spinnaker',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async () => measure(),
}
