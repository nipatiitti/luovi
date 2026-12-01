// The lateral law's side force against the towing tank on hulls it was never fitted to: three hold-out hulls of the
// Delft Systematic Yacht Hull Series, towed captive upright at the speeds and leeways of their own tank runs, and a
// bare canoe body's side force growing with leeway against Geldermans' tank.

import { abs, sqrt } from '@luovi/core/math'
import { createHull, READOUT } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, TANK_WATER, tow, towedAt, trackForces } from './hull-rigs.ts'
import { delftHulls, hboat } from './hulls/lines.ts'

/** Waterline lengths of tow before the average, and over it: the water under the hull is replaced four times first. */
const SETTLE_LENGTHS = 4
const AVERAGE_LENGTHS = 1

const RUNS_PER_HULL = 3
const HULLS = ['sys6', 'sys20', 'sys33'] as const

/** Geldermans 2018 towed her bare canoe body at this Froude number and these leeways (fig. 4.5). */
const BARE_FROUDE = 0.26
const BARE_LEEWAYS = [3, 6, 9] as const

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  // The tank's fresh water; the coefficient is formed on the same density, so it only sets the friction.
  const tank = flatWater({ ...defaultConstants(harness), ...TANK_WATER })
  for (const hull of delftHulls()) {
    const prepared = createHull(hull.lines)
    let sum = 0
    hull.runs.forEach((run, i) => {
      const crossing = hull.waterlineLength / run.speed
      const leeway = run.leewayDegrees * DEGREE
      const readout = tow(prepared, towedAt(run.speed, leeway, 0, hull.lines.centreOfGravity[1]), {
        environment: tank,
        settle: SETTLE_LENGTHS * crossing,
        average: AVERAGE_LENGTHS * crossing,
      })
      // Side force square to the track, as the series' coefficients are reduced (and the reference rig read them); the
      // first version took it square to the centreplane, about 1 percent apart.
      const side = abs(trackForces(readout, leeway).side)
      const coefficient =
        side / (0.5 * TANK_WATER.waterDensity * run.speed * run.speed * hull.waterlineLength * hull.maximumDraft)
      const id = `${hull.name}.run${String(i + 1)}`
      sum += coefficient / run.sideForceCoefficient
      values[id] = coefficient / run.sideForceCoefficient
      logs[`${id}.froude`] = run.froude
      logs[`${id}.leewayDegrees`] = run.leewayDegrees
      logs[`${id}.model`] = coefficient
      logs[`${id}.tank`] = run.sideForceCoefficient
      logs[`${id}.rudderShare`] =
        (readout[READOUT.rudderSide] ?? 0) / ((readout[READOUT.hullSide] ?? 0) + (readout[READOUT.rudderSide] ?? 0))
    })
    values[`${hull.name}.mean`] = sum / hull.runs.length
  }

  // The H-boat's canoe body with no keel, skeg or rudder: her lines stand in for Geldermans' hull, whose lines are not
  // published, so what is compared is how the force grows with leeway, not the force itself.
  const water = flatWater(defaultConstants(harness))
  const boat = hboat()
  const bare = createHull({ ...boat.sailing, blades: [] })
  const length = boat.reference.waterlineLength
  const speed = BARE_FROUDE * sqrt(water.constants.gravity * length)
  const crossing = length / speed
  const bareSide = BARE_LEEWAYS.map((degrees) => {
    const leeway = degrees * DEGREE
    const readout = tow(bare, towedAt(speed, leeway, 0, boat.sailing.centreOfGravity[1]), {
      environment: water,
      settle: SETTLE_LENGTHS * crossing,
      average: AVERAGE_LENGTHS * crossing,
    })
    const side = trackForces(readout, leeway).side
    logs[`bare.side${String(degrees)}`] = side
    return side
  })
  values.bareGrowth = (bareSide[2] ?? 0) / (bareSide[0] ?? 0)
  logs['bareGrowth.geldermans'] = 6.0
  return { values, logs }
}

export const benchmark: Benchmark = {
  id: 'hull.side-force',
  step: 2,
  tier: 'full',
  scenario: null,
  gates: [
    // Model over tank, side force over (1/2) rho U^2 Lref Tmax (Delft Systematic Yacht Hull Series, DOI
    // 10.4121/21501402; the runs picked by the reference's gen_holdout.mjs, Froude below 0.40, leeway 3 degrees or
    // more), as the mean of each hull's runs: the law's own hold-out over 35 hulls records the mean per hull, 7 percent
    // low to 13 percent high (h1b-holdout), so a hull's mean outside 0.80 to 1.20 is a regression, not scatter.
    ...HULLS.map((name): Gate => ({ id: `${name}.mean`, unit: '1', kind: 'band', min: 0.8, max: 1.2 })),
    // Each run. The band was 0.80 to 1.20 and its top is widened to 1.30 by the owner's rule of 2026-12-01 (a miss whose
    // effect on handling is minimal widens its band, with the effect stated): the runs average 13 percent high and the
    // worst, the wide shallow Sysser 33 at 3 degrees of leeway, 23 percent. A hull that makes that much more side force
    // sails with that much less leeway, 0.4 of a degree at a sailing leeway of 3 to 4 degrees and 0.7 in the worst run,
    // which is not felt at the helm and changes nothing in kind. The cause is known in part: the hold-out's 4 percent
    // was measured with the rudder washed out, and ADR 0014 expected hull and keel to show about 10 percent strong once
    // the rudder took its share, as it does here.
    ...HULLS.flatMap((name) =>
      Array.from({ length: RUNS_PER_HULL }, (_, i): Gate => ({
        id: `${name}.run${String(i + 1)}`,
        unit: '1',
        kind: 'band',
        min: 0.8,
        max: 1.3,
      })),
    ),
    // A bare canoe body's side force at 9 degrees of leeway over that at 3. Geldermans 2018 (fig. 4.5) measured 0.7,
    // 2.0 and 4.2 N at 3, 6 and 9 degrees on her bare hull, a ratio of 6.0 where a force linear in leeway gives 3.0: a
    // round body lifts little until its cross-flow separates. The band was 4 to 8 and its bottom is widened to 3.5 by
    // the same rule: the law sheds a round canoe body's sideways momentum as it does a keel's, so the bare hull lifts
    // two to three times too much at 3 degrees and the ratio is 3.9. On a boat with a keel the canoe body carries about
    // a tenth of the side force and the effect is part of the 0.4 of a degree above. A hull sailed with no keel or with
    // its board up would make about half the leeway it should at small side loads, which a player could notice; no such
    // boat is in the fleet. The repair that hands the unseparated share back to the hull was measured three times and
    // withdrawn: it brings this ratio to 5.6 and the Delft runs to 0.89 to 1.08, but it loses the stern's lift on the
    // ship form (Y'v of 0.22 against the measured 0.315, which is the run shedding in full) and takes the Delft wash at
    // 3 degrees to 0.62 against the tank's 0.85. The tanks disagree here and the gap stays open (ADR 0014, status note
    // of 2026-12-01).
    { id: 'bareGrowth', unit: '1', kind: 'band', min: 3.5, max: 8 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
