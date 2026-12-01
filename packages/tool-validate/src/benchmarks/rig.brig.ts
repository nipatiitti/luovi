// Two square-rigged masts through the same model as one sail (ADR 0015): what a ship has that a single yard lacks is
// sails standing in each other's wind. Dead before the wind the after mast becalms the fore mast, which is why a ship
// ran with the wind on her quarter or clewed up her main course; with the wind on the quarter both masts draw; braced
// up on the wind the after sails work in the downwash of the fore ones and give a little less; and a wind from ahead
// takes the whole rig aback. None of that is a rule in the code: it is the lattice and the wakes of stalled strips.
// The bands are orders of magnitude from seamanship, not measurements: the papers to hand give no forces for a square
// rig (Vergassola et al. 2024, Ships Offshore Struct. 19, 1055-1071, takes its sail loads from assumed coefficients).

import { parseRig } from '@luovi/core'
import { cos, PI, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { bracedMast, brigRig } from './rigs/brig.ts'
import {
  type MeanLoad,
  type RigBench,
  run,
  setControl,
  startRig,
  tunnelConstants,
  type TunnelConstants,
} from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 8
const SETTLE = 30

/** Both masts braced 55 degrees for a wind from port, weather tacks down and lee sheets aft. */
const BRACED: Readonly<Record<string, number>> = {
  ...bracedMast('fore', 55 * DEGREE),
  ...bracedMast('main', 55 * DEGREE),
  ...Object.fromEntries(
    ['fore', 'main'].flatMap((mast) => [
      [`${mast}TackPort`, 3.2],
      [`${mast}SheetPort`, 9],
      [`${mast}SheetStarboard`, 3.2],
      [`${mast}TackStarboard`, 10],
    ]),
  ),
}

interface Blown {
  readonly load: MeanLoad
  /** Drive of each mast's cloth as the strips stand at the end, N. */
  readonly fore: number
  readonly main: number
}

const driveOf = (bench: RigBench, mast: string): number => {
  let drive = 0
  for (const sail of bench.stepper.rig.sails) {
    if (!sail.id.startsWith(mast)) continue
    for (let i = sail.firstStrip; i < sail.firstStrip + sail.strips; i += 1)
      drive += bench.stepper.stripForce[3 * i] ?? 0
  }
  return drive
}

/** The rig in a wind blowing toward `degrees` from the bow's direction, positive toward port. */
const blow = (air: TunnelConstants, degrees: number, controls: Readonly<Record<string, number>>): Blown => {
  const bench = startRig(parseRig(brigRig), air, 6, 2)
  for (const [id, value] of Object.entries(controls)) setControl(bench, id, value)
  const load = run(bench, [WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0], SETTLE)
  return { load, fore: driveOf(bench, 'fore'), main: driveOf(bench, 'main') }
}

const gates: readonly Gate[] = [
  // Dead aft the fore mast stands a mast's height behind sails as wide as its own and hangs becalmed.
  { id: 'fore-over-main-running', unit: '1', kind: 'band', min: 0, max: 0.3 },
  // With the wind 20 degrees on the quarter it draws again.
  { id: 'fore-over-main-quartering', unit: '1', kind: 'band', min: 0.6, max: 1.1 },
  { id: 'drive-quartering-over-running', unit: '1', kind: 'band', min: 1.2, max: 2 },
  // Braced up with the wind 60 degrees off the bow every sail drives, the after mast a little less.
  { id: 'drive-braced-up', unit: 'N', kind: 'band', min: 3000, max: 9000 },
  { id: 'main-over-fore-braced-up', unit: '1', kind: 'band', min: 0.7, max: 1 },
  // The same trim with the wind 30 degrees off the bow is aback, and so is the square rig with the wind dead ahead.
  { id: 'drive-pinched', unit: 'N', kind: 'band', min: -9000, max: -3000 },
  { id: 'aback-over-running', unit: '1', kind: 'relative', target: -1, tolerance: 0.1 },
  // Stalled canvas on yards stands still.
  { id: 'shake-running', unit: '1', kind: 'band', min: 0, max: 0.1 },
]

const measure = (air: TunnelConstants): Measurement => {
  const running = blow(air, 0, {})
  const quartering = blow(air, 20, {})
  const aback = blow(air, 180, {})
  const bracedUp = blow(air, 240, BRACED)
  const pinched = blow(air, 210, BRACED)
  const size = sqrt(running.load.force[0] * running.load.force[0] + running.load.force[1] * running.load.force[1])
  return {
    values: {
      'fore-over-main-running': running.fore / running.main,
      'fore-over-main-quartering': quartering.fore / quartering.main,
      'drive-quartering-over-running': quartering.load.force[0] / running.load.force[0],
      'drive-braced-up': bracedUp.load.force[0],
      'main-over-fore-braced-up': bracedUp.main / bracedUp.fore,
      'drive-pinched': pinched.load.force[0],
      'aback-over-running': aback.load.force[0] / running.load.force[0],
      'shake-running': running.load.spread / size,
    },
    logs: {
      'drive-running': running.load.force[0],
      'side-force-braced-up': bracedUp.load.force[1],
      'shake-braced-up': bracedUp.load.spread,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.brig',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
