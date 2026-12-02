// The quick check that the H-boat still sails: close-hauled in 6 m/s on flat water, 45 degrees off the true wind at the
// class's medium trim with her 300 kg crew hiking, as ship.close-hauled sails its 6ms-full row. Within 30 s of a start
// at 2.5 m/s she is on a steady beat, at the speed and heel the full tier measures there, so a change that breaks her
// sailing shows on every push and not only in the nightly full tier.

import { TICKS_PER_SECOND } from '@luovi/core'
import { abs } from '@luovi/core/math'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  degrees,
  KNOT,
  knots,
  MEDIUM,
  sail,
  type Sample,
  SETTLED,
  startSailing,
  windowOf,
} from './ships/sailing.ts'

const WIND = 6
/** s: the full tier's time histories settle within 25 s in 4 to 12 m/s; then a window long enough to judge. */
const SETTLE = 30
const WINDOW = 15

/**
 * What ship.close-hauled measured in its 6ms-full row on 2026-12-02: 5.31 knots at 3.7 degrees of heel. The bands are 5%
 * on speed, the polar benchmark definition's tolerance (#19), and 2 degrees of heel, about what a sailor reads off an
 * inclinometer; a change that moves her more than that is one to look at in the full tier.
 */
const TABLE = { speed: 5.31 * KNOT, heel: 3.7 * DEGREE } as const

const measure = (harness: Harness): Measurement => {
  const sailing = startSailing(harness, {
    wind: WIND,
    angle: 45 * DEGREE,
    tack: 'port',
    trim: MEDIUM,
    sailSets: ['jib'],
    startSpeed: 2.5,
  })
  const all: Sample[] = []
  sail(sailing, SETTLE + WINDOW, (s) => all.push(s))
  const window = windowOf(all.slice(SETTLE * TICKS_PER_SECOND))
  // The last moment her speed was further than a log's tenth of a knot from the window's mean: when she became steady.
  let steadyFrom = 0
  for (const [k, s] of all.entries()) if (abs(s.speed - window.speed) > SETTLED.speed) steadyFrom = k + 1
  return {
    values: {
      settled: window.settled ? 1 : 0,
      'steady-after': steadyFrom / TICKS_PER_SECOND,
      speed: window.speed / TABLE.speed,
      heel: (window.heel - TABLE.heel) / DEGREE,
    },
    logs: {
      speedKn: knots(window.speed),
      heelDeg: degrees(window.heel),
      leewayDeg: degrees(window.leeway),
      weatherHelmDeg: degrees(window.weatherHelm),
      vmgKn: knots(window.vmg),
    },
  }
}

const gates: readonly Gate[] = [
  // The window's halves agree (sailing.ts, SETTLED), and her speed has stayed within a tenth of a knot of its mean since
  // before the window began.
  { id: 'settled', unit: '1', kind: 'exact', target: 1 },
  { id: 'steady-after', unit: 's', kind: 'band', min: 0, max: SETTLE },
  { id: 'speed', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
  { id: 'heel', unit: 'deg', kind: 'band', min: -2, max: 2 },
]

export const benchmark: Benchmark = {
  id: 'ship.sails',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
