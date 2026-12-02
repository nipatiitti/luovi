// The quick check that the H-boat still sails: close-hauled in 6 m/s on flat water, 45 degrees off the true wind at the
// class's medium trim with her 300 kg crew hiking. A change that breaks her sailing shows on every push and not only in
// the nightly full tier. Every gate holds a source: she becomes steady within the time this check gives her, stays
// under the heel the class calls on her feet, and sails within the owner's rule of her rating at that wind.

import { TICKS_PER_SECOND } from '@luovi/core'
import { abs, cos, round } from '@luovi/core/math'
import { hboatReference } from '@luovi/data'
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
/** s: the time this check gives her to become steady from a start at 2.5 m/s, then a window long enough to judge. */
const SETTLE = 30
const WINDOW = 15

const rating = hboatReference.ratingPolarNonSpinnaker

/** The fraction of the way from `a` to `b` that `x` lies. */
const along = (x: number, a: number, b: number): number => (x - a) / (b - a)
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/**
 * kn: the rating's speed through the water at a true wind (kn at 10 m) and a true wind angle off her track (degrees),
 * read in straight lines between its two columns of wind and between its best beat and its 60 degree point. Off the
 * certificate's span it throws rather than reach past what the rating says.
 */
const ratingSpeed = (windKnots: number, angle: number): number => {
  const [light, strong] = rating.trueWind
  const reach = rating.speeds.find((point) => point.angle === 60)
  if (light === undefined || strong === undefined || reach === undefined) throw new Error('the rating has no span')
  const t = along(windKnots, light, strong)
  const at = (column: readonly number[]): number => {
    const [a, b] = column
    if (a === undefined || b === undefined) throw new Error('the rating has a short column')
    return lerp(a, b, t)
  }
  const beatAngle = at(rating.beatAngle)
  const beatSpeed = at(rating.beatAngle.map((angle, k) => (rating.beatVmg[k] ?? Number.NaN) / cos(angle * DEGREE)))
  const s = along(angle, beatAngle, reach.angle)
  if (t < 0 || t > 1 || s < 0 || s > 1) throw new Error(`no rating at ${String(windKnots)} kn, ${String(angle)} deg`)
  return lerp(beatSpeed, at(reach.knots), s)
}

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
  const target = ratingSpeed(WIND / KNOT, window.courseAngle / DEGREE)
  return {
    values: {
      settled: window.settled ? 1 : 0,
      'steady-after': steadyFrom / TICKS_PER_SECOND,
      heel: window.heel / DEGREE,
      'speed-over-rating': window.speed / KNOT / target,
    },
    logs: {
      speedKn: knots(window.speed),
      'speedKn.rating': round(target * 100) / 100,
      courseAngleDeg: degrees(window.courseAngle),
      heelDeg: degrees(window.heel),
      leewayDeg: degrees(window.leeway),
      weatherHelmDeg: degrees(window.weatherHelm),
      vmgKn: knots(window.vmg),
    },
  }
}

const gates: readonly Gate[] = [
  // The window's halves agree (sailing.ts, SETTLED), and her speed has stayed within a tenth of a knot of its mean since
  // before the window began: steady within the 30 s this check gives her.
  { id: 'settled', unit: '1', kind: 'exact', target: 1 },
  { id: 'steady-after', unit: 's', kind: 'band', min: 0, max: SETTLE },
  // On her feet: under the 25 degrees of heel ticket #55's pass mark takes from the class wiki (hboat-trim-reference.md
  // item 1), and heeled to leeward, as a sailing boat is.
  { id: 'heel', unit: 'deg', kind: 'band', min: 0, max: 25 },
  // Her speed over the rating's without a spinnaker at this wind and her own course off the true wind, read between the
  // certificate's points (ratingSpeed). The owner's rule (ADR 0010, status note of 2026-11-17): a factor of two either
  // way. It is wide because this is one fixed trim, not the rating's best at every point, and flat water, where the
  // rating carries added resistance in waves; ship.close-hauled holds her rating closely with the trim searched.
  { id: 'speed-over-rating', unit: '1', kind: 'band', min: 0.5, max: 2 },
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
