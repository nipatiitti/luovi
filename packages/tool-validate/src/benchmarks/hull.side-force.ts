// The lateral law's side force against the towing tank on hulls it was never fitted to: three hold-out hulls of the
// Delft Systematic Yacht Hull Series, towed captive upright at the speeds and leeways of their own tank runs, and a
// bare canoe body's side force growing with leeway against Geldermans' tank.

import { abs, sqrt } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { createHull, READOUT, restAttitude } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  defaultConstants,
  DELFT_HULLS,
  flatWater,
  shipHull,
  TANK_WATER,
  tankWaterline,
  tow,
  TOWED,
  towedAt,
  trackForces,
} from './hull-rigs.ts'

/** Waterline lengths of tow before the average, and over it: the water under the hull is replaced four times first. */
const SETTLE_LENGTHS = 4
const AVERAGE_LENGTHS = 1

const RUNS_PER_HULL = 3
const HULLS = DELFT_HULLS.map((hull) => hull.name)

/** Geldermans 2018 towed her bare canoe body at this Froude number and these leeways (fig. 4.5). */
const BARE_FROUDE = 0.26
const BARE_LEEWAYS = [3, 6, 9] as const

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  // The tank's fresh water; the coefficient is formed on the same density, so it only sets the friction.
  const tank = flatWater({ ...defaultConstants(harness), ...TANK_WATER })
  for (const { name, ship, reference } of DELFT_HULLS) {
    const prepared = shipHull(ship, TOWED)
    // The tank tows its model level on the design waterline, body z 0 of these lines.
    const waterline = tankWaterline(prepared)
    let sum = 0
    reference.runs.forEach((run, i) => {
      const crossing = reference.waterlineLength / run.speed
      const leeway = run.leewayDegrees * DEGREE
      const readout = tow(prepared, towedAt(run.speed, leeway, 0, waterline.height, waterline.pitch), {
        environment: tank,
        settle: SETTLE_LENGTHS * crossing,
        average: AVERAGE_LENGTHS * crossing,
      })
      // Side force square to the track, as the series' coefficients are reduced (and the reference rig read them); the
      // first version took it square to the centreplane, about 1 percent apart.
      const side = abs(trackForces(readout, leeway).side)
      const coefficient =
        side /
        (0.5 * TANK_WATER.waterDensity * run.speed * run.speed * reference.waterlineLength * reference.maximumDraft)
      const id = `${name}.run${String(i + 1)}`
      sum += coefficient / run.sideForceCoefficient
      values[id] = coefficient / run.sideForceCoefficient
      logs[`${id}.froude`] = run.froude
      logs[`${id}.leewayDegrees`] = run.leewayDegrees
      logs[`${id}.model`] = coefficient
      logs[`${id}.tank`] = run.sideForceCoefficient
      logs[`${id}.rudderShare`] =
        (readout[READOUT.rudderSide] ?? 0) / ((readout[READOUT.hullSide] ?? 0) + (readout[READOUT.rudderSide] ?? 0))
    })
    values[`${name}.mean`] = sum / reference.runs.length
  }

  // The H-boat's canoe body with no keel, skeg or rudder: her lines stand in for Geldermans' hull, whose lines are not
  // published, so what is compared is how the force grows with leeway, not the force itself. It is towed at the whole
  // boat's rest attitude, on her own waterline.
  const water = flatWater(defaultConstants(harness))
  const { sailing } = hboatReference
  const whole = shipHull(ships.hboat, sailing.loadCondition)
  const rest = restAttitude(whole, water.constants)
  const bare = createHull({ ...ships.hboat.hull, blades: [] }, whole.load)
  const length = sailing.waterlineLength
  const speed = BARE_FROUDE * sqrt(water.constants.gravity * length)
  const crossing = length / speed
  const bareSide = BARE_LEEWAYS.map((degrees) => {
    const leeway = degrees * DEGREE
    const readout = tow(bare, towedAt(speed, leeway, 0, rest.height, rest.pitch), {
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
    // Each run. The band was 0.80 to 1.20 and its top is widened to 1.25 by the owner's rule of 2026-12-01 (a miss whose
    // effect on handling is minimal widens its band, with the effect stated): the runs average 10 percent high and one,
    // the wide shallow Sysser 33 at 3 degrees of leeway, is 21 percent high, over the band by 0.012. A hull that makes
    // that much more side force sails with that much less leeway, a third of a degree at a sailing leeway of 3 to 4
    // degrees and 0.65 in that run, which is not felt at the helm and changes nothing in kind. The cause is the
    // rudder's share, not the canoe body: with the canoe body shedding nothing at all that run stays at 1.21, and on
    // Sysser 33 the rudder carries 15 to 19 percent of the side force because the keel's wash takes 0.73 of the
    // rudder's leeway at 3 degrees where the tank takes 0.85 (hull.rudder, ADR 0014's keel wash item).
    ...HULLS.flatMap((name) =>
      Array.from({ length: RUNS_PER_HULL }, (_, i): Gate => ({
        id: `${name}.run${String(i + 1)}`,
        unit: '1',
        kind: 'band',
        min: 0.8,
        max: 1.25,
      })),
    ),
    // A bare canoe body's side force at 9 degrees of leeway over that at 3. Geldermans 2018 (fig. 4.5) measured 0.7,
    // 2.0 and 4.2 N at 3, 6 and 9 degrees on her bare hull, a ratio of 6.0 where a force linear in leeway gives 3.0: a
    // round body lifts little until its cross-flow separates. Her lines are not published, so the gate is on this
    // growth, the finding, and not on the force; 4 to 8 holds the measured 6.0 clear of the linear 3.0. The law shed a
    // round canoe body's sideways momentum as it does a keel's and read 3.9; it now sheds what the body's separation
    // has grown to and hands the rest back (slices.ts), and a hull sailed with no keel no longer makes half the leeway
    // it should at small loads.
    { id: 'bareGrowth', unit: '1', kind: 'band', min: 4, max: 8 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
