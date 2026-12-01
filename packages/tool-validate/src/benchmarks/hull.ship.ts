// A full ship form, nothing like a yacht: the lateral law on a KVLCC2-proportioned bare hull, towed captive, against
// the linear manoeuvring derivatives of the MMG standard method.

import { sin, sqrt } from '@luovi/core/math'
import { createHull, type PreparedHull, READOUT, SECTION, SECTION_STRIDE } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, sideOf, tow, towedAt } from './hull-rigs.ts'
import { KVLCC2, kvlcc2Like } from './hulls/shapes.ts'

/** m/s: KVLCC2's full-scale service speed, 15.5 knots (Yasukawa and Yoshimura 2015, table 1). */
const SPEED = 7.97
const DRIFT = 2 * DEGREE
/** Non-dimensional yaw rate r L / U: slow enough that the moment is linear in it. */
const YAW_RATE = 0.02
/** Ship lengths of tow before the average and over it. */
const SETTLE_LENGTHS = 4
const AVERAGE_LENGTHS = 1
/**
 * One hull step per tick: the ship moves 0.13 m a tick against stations 5 m apart, so a quarter tick changes nothing
 * the derivatives can see, and the long tows cost a quarter as much.
 */
const SHIP_SUBSTEPS = 1

/** The block coefficient of the built form from its own sections at the waterline, logged beside KVLCC2's. */
const blockOf = (hull: PreparedHull): number => {
  const tables = hull.sections
  const n = tables.stationCount
  const out = new Float64Array(n * SECTION_STRIDE)
  tables.sample(new Float64Array(n), new Float64Array(n), out)
  let volume = 0
  for (let i = 0; i < n; i += 1) {
    volume += (out[i * SECTION_STRIDE + SECTION.area] ?? 0) * tables.spacing * (i === 0 || i === n - 1 ? 0.5 : 1)
  }
  return volume / (KVLCC2.length * KVLCC2.beam * KVLCC2.draft)
}

const measure = (harness: Harness): Measurement => {
  const water = flatWater(defaultConstants(harness))
  const ship = kvlcc2Like()
  const hull = createHull(ship.block, ship.load)
  const { length, draft } = KVLCC2
  const crossing = length / SPEED
  const setting = {
    environment: water,
    settle: SETTLE_LENGTHS * crossing,
    average: AVERAGE_LENGTHS * crossing,
    substeps: SHIP_SUBSTEPS,
  }
  const q = 0.5 * water.constants.waterDensity * length * draft * SPEED * SPEED

  const drifting = tow(hull, towedAt(SPEED, DRIFT, 0, 0), setting)
  const v = sin(DRIFT)
  const yawRate = (YAW_RATE * SPEED) / length
  const yawing = tow(hull, { velocity: [SPEED, 0, 0], rates: [0, 0, yawRate], roll: 0, pitch: 0, height: 0 }, setting)
  return {
    values: {
      Yv: sideOf(drifting) / q / v,
      Nv: (drifting[READOUT.yawMoment] ?? 0) / (q * length) / v,
      Nr: (yawing[READOUT.yawMoment] ?? 0) / (q * length) / YAW_RATE,
    },
    logs: {
      Yr: sideOf(yawing) / q / YAW_RATE,
      blockCoefficient: blockOf(hull),
      'blockCoefficient.kvlcc2': KVLCC2.block,
      froude: SPEED / sqrt(water.constants.gravity * length),
    },
  }
}

export const benchmark: Benchmark = {
  id: 'hull.ship',
  step: 2,
  tier: 'full',
  scenario: null,
  // Yasukawa and Yoshimura 2015 (J. Mar. Sci. Technol. 20, 37-52, table 3), KVLCC2 bare hull captive tests: Y'v -0.315,
  // N'v -0.137, N'r -0.049, on (1/2) rho L d U^2 and L for moments, about midships. The MMG frame has y to starboard and
  // N bow to starboard; here y is to port and N bow to port. Both a velocity and the force or moment it causes change
  // sign together, so every derivative keeps its sign. 30 percent: the form is KVLCC2's proportions, not its lines.
  gates: [
    { id: 'Yv', unit: '1', kind: 'relative', target: -0.315, tolerance: 0.3 },
    { id: 'Nv', unit: '1', kind: 'relative', target: -0.137, tolerance: 0.3 },
    { id: 'Nr', unit: '1', kind: 'relative', target: -0.049, tolerance: 0.3 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
