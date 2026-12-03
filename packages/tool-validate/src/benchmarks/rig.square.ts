// A square sail on a yard through the same model as the H-boat's sails (ADR 0015): it drives before the wind, is
// caught aback by a wind from ahead with as much force the other way, and braced up it works to windward until the
// wind draws ahead of its weather leech. None of those is a state in the code; the gates check that they come out of
// the one section law on both faces and both leeches. The bands are orders of magnitude: a plate's 1.2 on the sail's
// area less what the clews drawing together take off it.

import { parseRig } from '@luovi/core'
import { cos, PI, sin } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { type MeanLoad, run, setControl, startRig, tunnelConstants, type TunnelConstants } from './rigs/run.ts'
import { squareSailRig } from './rigs/squareSail.ts'

const DEGREE = PI / 180
const WIND = 8
/** m^2: the cloth as cut, 8 m on the yard, 8.4 m at the foot, 7 m deep. */
const AREA = 57.4
const SETTLE = 30

/** The port yardarm braced forward about 55 degrees, weather tack down and lee sheet aft, for a wind from port. */
const BRACED: Readonly<Record<string, number>> = {
  bracePort: 14.85,
  braceStarboard: 9.95,
  tackPort: 3.2,
  sheetPort: 9,
  sheetStarboard: 3.2,
  tackStarboard: 10,
}

/** The mean load in a wind blowing toward `degrees` from the bow's direction, positive toward port. */
const blow = (air: TunnelConstants, degrees: number, controls: Readonly<Record<string, number>>): MeanLoad => {
  const bench = startRig(parseRig(squareSailRig), air, 6, 2)
  for (const [id, value] of Object.entries(controls)) setControl(bench, id, value)
  return run(bench, [WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0], SETTLE)
}

const gates: readonly Gate[] = [
  { id: 'drive-coefficient-running', unit: '1', kind: 'band', min: 0.7, max: 1.3 },
  { id: 'aback-over-running', unit: '1', kind: 'relative', target: -1, tolerance: 0.05 },
  // Yards square and wind dead aft: nothing to push the ship sideways.
  { id: 'side-force-running', unit: 'N', kind: 'band', min: -1, max: 1 },
  // Braced up with the wind 60 degrees off the bow the sail drives; 30 degrees off, the same trim is aback.
  { id: 'drive-braced-up', unit: 'N', kind: 'band', min: 600, max: 2000 },
  { id: 'drive-pinched', unit: 'N', kind: 'band', min: -2500, max: -500 },
]

const measure = (air: TunnelConstants): Measurement => {
  const running = blow(air, 0, {})
  const aback = blow(air, 180, {})
  const bracedUp = blow(air, 240, BRACED)
  const pinched = blow(air, 210, BRACED)
  return {
    values: {
      'drive-coefficient-running': running.force[0] / (0.5 * air.airDensity * WIND * WIND * AREA),
      'aback-over-running': aback.force[0] / running.force[0],
      'side-force-running': running.force[1],
      'drive-braced-up': bracedUp.force[0],
      'drive-pinched': pinched.force[0],
    },
    logs: {
      'spread-running': running.spread,
      'side-force-braced-up': bracedUp.force[1],
      'spread-braced-up': bracedUp.spread,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.square',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
