// The H-boat's main and jib on a hull held still or moved by hand (ADR 0015): the loads close-hauled, the trim chains
// of the class wiki in direction and order of size, and the coupling to a moving hull. The bands are judgement by order
// of magnitude (ADR 0010 status note), not a polar: the drive and side force of 26 m^2 of sail at lift coefficients
// near 1.2, the wiki's "backstay and traveller reduce heel" and "jib car aft opens the leech", and a jib on a reach that
// is steady while it is sheeted and flogs when it is let fly. The boat is the baked H-boat with her jib bent on; heel
// against wind strength needs her hull and is not measured here.

import { composeRig } from '@luovi/core'
import { cos, PI, sin, sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import {
  type RigBench,
  run,
  setControl,
  startRig,
  type Triple,
  tunnelConstants,
  type TunnelConstants,
} from './rigs/run.ts'
import { cutArea } from './rigs/area.ts'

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

const hboat = ships.hboat
const rig = composeRig(hboat.rig, ['jib'])
/** m^2: main and jib as cut, the area the coefficients are taken on. */
const sailArea = cutArea(rig, 'main') + cutArea(rig, 'jib')

/** The rig at rest with 8 strips a sail over her deck, the plane the air does not cross. */
const rigged = (air: TunnelConstants): RigBench => startRig(rig, air, 8, hboat.hull.deckHeight)

/** Sheeted in for a wind from starboard, or from port. */
const sheetedIn = (air: TunnelConstants, leeSheet: 'jibSheetPort' | 'jibSheetStarboard'): RigBench => {
  const bench = rigged(air)
  setControl(bench, 'mainsheet', 0.93)
  setControl(bench, leeSheet, 0.2)
  return bench
}

/** Heeling moment close-hauled with the hull held heeled `degrees` to leeward, the trim and the wind as upright. */
const heeledMoment = (air: TunnelConstants, wind: Triple, degrees: number): number => {
  const bench = sheetedIn(air, 'jibSheetPort')
  const c = cos(degrees * DEGREE)
  const s = sin(degrees * DEGREE)
  // The wind is from starboard, so the masthead goes to port: a turn about the bow by minus the heel.
  bench.motion.rotation.set([1, 0, 0, 0, c, s, 0, -s, c])
  bench.stepper.writeRestState(bench.state, bench.motion)
  return run(bench, wind, SETTLE).moment[0]
}

/** The tension in a line after the last step, N. */
const tension = (bench: RigBench, id: string): number =>
  bench.stepper.lineTension[bench.stepper.rig.lineIds.indexOf(id)] ?? 0

/** Close-hauled with the jib car at `car` (0 aft, 1 forward) and the jib sheet at `sheet` m. */
const withJibCar = (
  air: TunnelConstants,
  wind: Triple,
  car: number,
  sheet: number,
): { heel: number; sheet: number } => {
  const bench = sheetedIn(air, 'jibSheetPort')
  setControl(bench, 'jibCarPort', car)
  setControl(bench, 'jibSheetPort', sheet)
  const load = run(bench, wind, SETTLE)
  return { heel: load.moment[0], sheet: tension(bench, 'jibSheetPort') }
}

/** Force swing over mean force on a reach with the wind `degrees` off the bow, sheets in m. */
const shakeOnReach = (air: TunnelConstants, degrees: number, mainsheet: number, jibSheet: number): number => {
  const bench = rigged(air)
  setControl(bench, 'mainsheet', mainsheet)
  setControl(bench, 'jibSheetPort', jibSheet)
  const load = run(bench, from(WIND, degrees), 2 * SETTLE)
  return load.spread / sqrt(load.force[0] * load.force[0] + load.force[1] * load.force[1])
}

/** Drive over side force of one sail's cloth, as the strips stand now. */
const forwardLean = (bench: RigBench, sailId: string): number => {
  const sail = bench.stepper.rig.sails.find((candidate) => candidate.id === sailId)
  if (sail === undefined) throw new Error(`The rig has no sail ${sailId}`)
  let drive = 0
  let side = 0
  for (let i = sail.firstStrip; i < sail.firstStrip + sail.strips; i += 1) {
    drive += bench.stepper.stripForce[3 * i] ?? 0
    side += bench.stepper.stripForce[3 * i + 1] ?? 0
  }
  return drive / side
}

const gates: readonly Gate[] = [
  { id: 'drive', unit: 'N', kind: 'band', min: 300, max: 700 },
  { id: 'side-force', unit: 'N', kind: 'band', min: 900, max: 1800 },
  // Masuyama et al. 2009, J. Mar. Sci. Technol. 14, 137-160, tables 3 to 5: the sail dynamometer boat Fujin under
  // main and 130% jib at 31 degrees apparent measured lift coefficients from 1.22 to 1.59 and drag coefficients from
  // 0.25 to 0.38 over her trims, mast and rigging in the drag. They are formed on her sails' own area, so these are
  // formed on the H-boat's main and jib as cut.
  { id: 'lift-coefficient', unit: '1', kind: 'band', min: 1.2, max: 1.6 },
  { id: 'drag-coefficient', unit: '1', kind: 'band', min: 0.25, max: 0.38 },
  // Viola, Bot and Riotte 2013, Int. J. Heat Fluid Flow 39, 90-101, section 4.3: the headsail sails in the mainsail's
  // upwash and its force points further forward, a drive coefficient of 0.475 on the genoa against 0.127 on the main.
  // Here as drive per side force of the jib over that of the main; an H-boat's small jib gains less than a genoa.
  { id: 'jib-force-further-forward', unit: '1', kind: 'band', min: 1.5, max: 4 },
  // Attached flow on a still hull in a steady wind is steady.
  { id: 'unsteadiness', unit: '1', kind: 'band', min: 0, max: 0.02 },
  // Class wiki: the backstay bends the masthead aft, flattens the upper main and reduces heel.
  { id: 'heel-moment-backstay-on', unit: '1', kind: 'band', min: 0.6, max: 0.95 },
  // Class wiki: the traveller to leeward reduces heel and weather helm.
  { id: 'heel-moment-traveller-down', unit: '1', kind: 'band', min: 0.6, max: 0.9 },
  // Class wiki: the car aft tightens the foot and opens the leech, which takes heel off. Judged at the same pull on
  // the sheet, because at the same sheet length the car aft only sheets the sail in.
  { id: 'heel-moment-jib-car-aft', unit: '1', kind: 'band', min: 0.9, max: 0.995 },
  { id: 'jib-sheet-pull-car-aft', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
  // A jib sheeted too hard on a beam reach is stalled and steady.
  { id: 'shake-oversheeted-reach', unit: '1', kind: 'band', min: 0, max: 0.4 },
  // A jib let fly on the wind streams and carries next to nothing: what is left is about the mainsail's share. It
  // streams quietly, where a real one flogs: one strip from luff to leech cannot carry a flag's waves (ADR 0015, open).
  { id: 'side-force-jib-let-fly', unit: '1', kind: 'band', min: 0.3, max: 0.75 },
  // Kerwin 1978, A velocity prediction program for ocean racing yachts (MIT report 78-11), effective angle theory: a
  // heeled rig answers only the wind across its mast, so the wind spills over it and force and heeling moment fall
  // about as the cosine of the heel squared, 0.88 at 20 degrees and 0.75 at 30. Past that these sails, trimmed for
  // the upright wind, meet it too fine and lift.
  { id: 'heel-moment-heeled-20', unit: '1', kind: 'relative', target: 0.88, tolerance: 0.1 },
  { id: 'heel-moment-heeled-30', unit: '1', kind: 'relative', target: 0.75, tolerance: 0.1 },
  { id: 'heel-moment-heeled-60', unit: '1', kind: 'band', min: 0, max: 0.4 },
  // Nothing in the model knows a tack: the mirrored trim in the mirrored wind gives the mirrored load.
  { id: 'other-tack', unit: '1', kind: 'band', min: 0, max: 1e-6 },
  // Head to wind the sails lift and shake and only drag is left.
  { id: 'drive-head-to-wind', unit: 'N', kind: 'band', min: -300, max: -20 },
  // A hull moving through the air is a hull standing in the wind it makes.
  { id: 'moving-hull', unit: '1', kind: 'relative', target: 1, tolerance: 0.01 },
  // A rolling rig meets more wind going to windward and less coming back: the moment opposes the roll.
  { id: 'roll-damping', unit: 'N m s/rad', kind: 'band', min: -20000, max: -2000 },
]

const measure = (air: TunnelConstants): Measurement => {
  const wind = from(WIND, CLOSE_HAULED)
  const starboard = sheetedIn(air, 'jibSheetPort')
  const base = run(starboard, wind, SETTLE)
  const size = sqrt(base.force[0] * base.force[0] + base.force[1] * base.force[1])
  const pressure = 0.5 * air.airDensity * WIND * WIND * sailArea
  const drag = (base.force[0] * wind[0] + base.force[1] * wind[1]) / WIND
  const jibLean = forwardLean(starboard, 'jib')
  const mainLean = forwardLean(starboard, 'main')
  setControl(starboard, 'backstay', 10.3)
  const flattened = run(starboard, wind, SETTLE)
  setControl(starboard, 'backstay', 10.49)
  setControl(starboard, 'traveller', 1)
  const eased = run(starboard, wind, SETTLE)

  const carForward = withJibCar(air, wind, 1, 0.17)
  const carAft = withJibCar(air, wind, 0, 0.25)

  const flying = sheetedIn(air, 'jibSheetPort')
  setControl(flying, 'jibSheetPort', 2)
  const letFly = run(flying, wind, SETTLE)

  const port = sheetedIn(air, 'jibSheetStarboard')
  const mirrored = run(port, from(WIND, -CLOSE_HAULED), SETTLE)

  const luffing = run(sheetedIn(air, 'jibSheetPort'), from(WIND, 0), SETTLE)

  // The same air past the rig two ways: the hull moving through a lighter, freer wind, and standing in what it meets.
  const moving = sheetedIn(air, 'jibSheetPort')
  moving.motion.velocity[0] = 2
  moving.motion.velocity[1] = -0.5
  const lighter = from(6, CLOSE_HAULED)
  const underWay = run(moving, [lighter[0] + 2, lighter[1] - 0.5, 0], SETTLE)
  const standing = run(sheetedIn(air, 'jibSheetPort'), lighter, SETTLE)

  const rolling = sheetedIn(air, 'jibSheetPort')
  run(rolling, wind, SETTLE)
  rolling.motion.angularVelocity[0] = ROLL
  const rolled = run(rolling, wind, 1)

  return {
    values: {
      drive: base.force[0],
      'side-force': base.force[1],
      'lift-coefficient': sqrt(size * size - drag * drag) / pressure,
      'drag-coefficient': drag / pressure,
      'jib-force-further-forward': jibLean / mainLean,
      unsteadiness: base.spread / size,
      'heel-moment-backstay-on': flattened.moment[0] / base.moment[0],
      'heel-moment-traveller-down': eased.moment[0] / base.moment[0],
      'heel-moment-jib-car-aft': carAft.heel / carForward.heel,
      'jib-sheet-pull-car-aft': carAft.sheet / carForward.sheet,
      'shake-oversheeted-reach': shakeOnReach(air, 90, 2.3, 0.5),
      'side-force-jib-let-fly': letFly.force[1] / base.force[1],
      'heel-moment-heeled-20': heeledMoment(air, wind, 20) / base.moment[0],
      'heel-moment-heeled-30': heeledMoment(air, wind, 30) / base.moment[0],
      'heel-moment-heeled-60': heeledMoment(air, wind, 60) / base.moment[0],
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
  measure: async (harness) => measure(tunnelConstants(harness)),
}
