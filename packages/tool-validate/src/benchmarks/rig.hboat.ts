// The H-boat's main and jib on a hull held still or moved by hand (ADR 0015): the loads close-hauled, the trim chains
// of the class wiki in direction and order of size, and the coupling to a moving hull. The bands are judgement by order
// of magnitude (ADR 0010 status note), not a polar: the drive and side force of 26 m^2 of sail at lift coefficients
// near 1.2, and the wiki's "backstay and traveller reduce heel". The run coupled to the hull model, heel against wind
// strength, waits for sim-hull and the ship contract (#56).

import { cos, PI, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { hboatRig } from './rigs/hboat.ts'
import { type RigBench, run, setControl, startRig, type Triple } from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 8
const CLOSE_HAULED = 32
const SETTLE = 15
/** rad/s: a slow roll, inside what the steady lattice is good for. */
const ROLL = 0.05

/** Wind of speed `speed` from `degrees` off the bow, positive from starboard, in the body frame of an upright hull. */
const from = (speed: number, degrees: number): Triple => [
  -speed * cos(degrees * DEGREE),
  speed * sin(degrees * DEGREE),
  0,
]

/** Sheeted in for a wind from starboard, or from port: the deck is the plane the air does not cross, 0.75 m up. */
const sheetedIn = (leeSheet: 'jibSheetPort' | 'jibSheetStarboard'): RigBench => {
  const bench = startRig(hboatRig, 8, 0.75)
  setControl(bench, 'mainsheet', 0.93)
  setControl(bench, leeSheet, 0.1)
  return bench
}

const gates: readonly Gate[] = [
  { id: 'drive', unit: 'N', kind: 'band', min: 300, max: 700 },
  { id: 'side-force', unit: 'N', kind: 'band', min: 900, max: 1800 },
  // Attached flow on a still hull in a steady wind is steady.
  { id: 'unsteadiness', unit: '1', kind: 'band', min: 0, max: 0.02 },
  // Class wiki: the backstay bends the masthead aft, flattens the upper main and reduces heel.
  { id: 'heel-moment-backstay-on', unit: '1', kind: 'band', min: 0.6, max: 0.95 },
  // Class wiki: the traveller to leeward reduces heel and weather helm.
  { id: 'heel-moment-traveller-down', unit: '1', kind: 'band', min: 0.6, max: 0.9 },
  // Nothing in the model knows a tack: the mirrored trim in the mirrored wind gives the mirrored load.
  { id: 'other-tack', unit: '1', kind: 'band', min: 0, max: 1e-6 },
  // Head to wind the sails lift and shake and only drag is left.
  { id: 'drive-head-to-wind', unit: 'N', kind: 'band', min: -300, max: -20 },
  // A hull moving through the air is a hull standing in the wind it makes.
  { id: 'moving-hull', unit: '1', kind: 'relative', target: 1, tolerance: 0.01 },
  // A rolling rig meets more wind going to windward and less coming back: the moment opposes the roll.
  { id: 'roll-damping', unit: 'N m s/rad', kind: 'band', min: -20000, max: -2000 },
]

const measure = (): Measurement => {
  const wind = from(WIND, CLOSE_HAULED)
  const starboard = sheetedIn('jibSheetPort')
  const base = run(starboard, wind, SETTLE)
  const size = sqrt(base.force[0] * base.force[0] + base.force[1] * base.force[1])
  setControl(starboard, 'backstay', 10.3)
  const flattened = run(starboard, wind, SETTLE)
  setControl(starboard, 'backstay', 10.49)
  setControl(starboard, 'traveller', 1)
  const eased = run(starboard, wind, SETTLE)

  const port = sheetedIn('jibSheetStarboard')
  const mirrored = run(port, from(WIND, -CLOSE_HAULED), SETTLE)

  const luffing = run(sheetedIn('jibSheetPort'), from(WIND, 0), SETTLE)

  // The same air past the rig two ways: the hull moving through a lighter, freer wind, and standing in what it meets.
  const moving = sheetedIn('jibSheetPort')
  moving.motion.velocity[0] = 2
  moving.motion.velocity[1] = -0.5
  const lighter = from(6, CLOSE_HAULED)
  const underWay = run(moving, [lighter[0] + 2, lighter[1] - 0.5, 0], SETTLE)
  const standing = run(sheetedIn('jibSheetPort'), lighter, SETTLE)

  const rolling = sheetedIn('jibSheetPort')
  run(rolling, wind, SETTLE)
  rolling.motion.angularVelocity[0] = ROLL
  const rolled = run(rolling, wind, 1)

  return {
    values: {
      drive: base.force[0],
      'side-force': base.force[1],
      unsteadiness: base.spread / size,
      'heel-moment-backstay-on': flattened.moment[0] / base.moment[0],
      'heel-moment-traveller-down': eased.moment[0] / base.moment[0],
      'other-tack': (Math.abs(mirrored.force[0] - base.force[0]) + Math.abs(mirrored.force[1] + base.force[1])) / size,
      'drive-head-to-wind': luffing.force[0],
      'moving-hull': underWay.force[1] / standing.force[1],
      'roll-damping': (rolled.moment[0] - base.moment[0]) / ROLL,
    },
    logs: {
      'heel-moment': base.moment[0],
      'drive-backstay-on': flattened.force[0],
      'drive-traveller-down': eased.force[0],
      'drive-under-way': underWay.force[0],
      'drive-standing': standing.force[0],
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.hboat',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async () => measure(),
}
