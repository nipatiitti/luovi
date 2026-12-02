// The H-boat reaching under main and jib on flat water: 60, 90 and 120 degrees off the true wind in 8 and 16 knots,
// logged against the rating sailed without a spinnaker (hboatReference.ratingPolarNonSpinnaker; the club polar's 90 and
// 120 degree points and its run are spinnaker points, #5) and gated only by the owner's rule (ADR 0010, status note of
// 2026-11-17): the order of magnitude, a factor of two either way, and the right ordering, faster on a reach than on a
// beat and faster in more wind.
//
// The class gives no sheet lengths off the wind, and the rating optimises its trim at every point (ORC VPP 2026,
// section 3.1), so the sheets are found as a sailor finds them: eased right out and trimmed in step by step, the boat
// sailing on, and the fastest steady step kept. The rest is the class's trim chains for a reach (hboat-trim-reference.md
// on the archive branch claude/project-thread-mqnuze): jib car in the middle for reaching and forward for broad
// reaching, traveller central, backstay slack, and the kicker hauled down in strong wind and left slack in light (the
// wiki's Kicker, Fokka and Takastaagi chains).

import { min } from '@luovi/core/math'
import { hboatReference } from '@luovi/data'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  degrees,
  FRESH_FROM,
  KNOT,
  knots,
  leeJib,
  MEDIUM,
  type Sailing,
  setControl,
  settleAndMeasure,
  startSailing,
  type Trim,
  type Window,
} from './ships/sailing.ts'

const rating = hboatReference.ratingPolarNonSpinnaker
/** The sheets from right out to hard in, m: mainsheet and leeward jib sheet eased together. */
const SHEETS: readonly (readonly [number, number])[] = [
  [2.8, 1.1],
  [2.4, 0.9],
  [2.0, 0.7],
  [1.7, 0.55],
  [1.4, 0.4],
  [1.2, 0.3],
  [1.05, 0.25],
  [MEDIUM.mainsheet, MEDIUM.jibSheet],
]
/** s: from the start to a steady reach, then each step of the sheets; the time histories settle within 15 s a step. */
const START = 40
const STEP_SETTLE = 20
const STEP_WINDOW = 15
/** s: the beat beside it, as ship.close-hauled settles it. */
const BEAT_SETTLE = 40
const BEAT_WINDOW = 20
/** rad: the beat these reaches are faster than, as ship.close-hauled sails it. */
const BEAT_ANGLE = 45 * DEGREE
/**
 * m: the kicker hauled down, taut on its span with the boom square to the mast (the vang control's 0.97 m), so an eased
 * boom goes out rather than up, from the class's fresh breeze on; in lighter air it is left at its slack rest.
 */
const KICKER_DOWN = 0.97

const reachTrim = (angle: number): Trim => ({ ...MEDIUM, jibCar: angle > 90 * DEGREE ? 1 : 0.5 })

/** The fastest steady step of the sheets at a point, and every step. */
const reach = (harness: Harness, wind: number, angle: number): { best: Window | null; steps: Window[] } => {
  const [first] = SHEETS
  if (first === undefined) throw new Error('no sheets to step')
  const sailing: Sailing = startSailing(harness, {
    wind,
    angle,
    tack: 'port',
    trim: { ...reachTrim(angle), mainsheet: first[0], jibSheet: first[1] },
    sailSets: ['jib'],
    startSpeed: 2.5,
    ...(wind >= FRESH_FROM ? { extraControls: { vang: KICKER_DOWN } } : {}),
  })
  const steps: Window[] = []
  const lee = leeJib(sailing.tack).sheet
  for (const [k, [mainsheet, jibSheet]] of SHEETS.entries()) {
    setControl(harness, sailing.ship, 'mainsheet', mainsheet)
    setControl(harness, sailing.ship, lee, jibSheet)
    steps.push(settleAndMeasure(sailing, k === 0 ? START : STEP_SETTLE, STEP_WINDOW))
  }
  let best: Window | null = null
  for (const w of steps) if (w.settled && (best === null || w.speed > best.speed)) best = w
  return { best, steps }
}

const beat = (harness: Harness, wind: number): Window =>
  settleAndMeasure(
    startSailing(harness, {
      wind,
      angle: BEAT_ANGLE,
      tack: 'port',
      trim: MEDIUM,
      sailSets: ['jib'],
      startSpeed: 2.5,
    }),
    BEAT_SETTLE,
    BEAT_WINDOW,
  )

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const details: Record<string, number | string>[] = []
  const speeds = new Map<string, number>()
  let overBeat = Number.POSITIVE_INFINITY
  for (const [column, windKnots] of rating.trueWind.entries()) {
    const wind = windKnots * KNOT
    const beaten = beat(harness, wind)
    const beatSpeed = beaten.settled ? beaten.speed : Number.NaN
    logs[`beat.${String(windKnots)}kn.speedKn`] = knots(beaten.speed)
    for (const point of rating.speeds) {
      const angle = point.angle * DEGREE
      const target = point.knots[column] ?? Number.NaN
      const { best, steps } = reach(harness, wind, angle)
      const speed = best === null ? Number.NaN : best.speed
      const id = `${String(point.angle)}deg-${String(windKnots)}kn`
      speeds.set(id, speed)
      values[id] = speed / KNOT / target
      overBeat = min(overBeat, speed - beatSpeed)
      logs[`${id}.speedKn`] = knots(speed)
      logs[`${id}.speedKn.rating`] = target
      for (const [k, w] of steps.entries()) {
        details.push({
          point: id,
          mainsheetM: SHEETS[k]?.[0] ?? Number.NaN,
          jibSheetM: SHEETS[k]?.[1] ?? Number.NaN,
          speedKn: knots(w.speed),
          heelDeg: degrees(w.heel),
          leewayDeg: degrees(w.leeway),
          weatherHelmDeg: degrees(w.weatherHelm),
          settled: w.settled ? 'yes' : 'no',
          fastest: w === best ? 'yes' : '',
        })
      }
    }
  }
  let moreWind = Number.POSITIVE_INFINITY
  const [light, strong] = rating.trueWind
  for (const point of rating.speeds) {
    const slow = speeds.get(`${String(point.angle)}deg-${String(light)}kn`) ?? Number.NaN
    const fast = speeds.get(`${String(point.angle)}deg-${String(strong)}kn`) ?? Number.NaN
    moreWind = min(moreWind, fast - slow)
  }
  values['reach-over-beat'] = overBeat / KNOT
  values['more-wind'] = moreWind / KNOT
  return { values, logs, details }
}

const pointGates: Gate[] = []
for (const windKnots of rating.trueWind) {
  for (const point of rating.speeds) {
    // Her speed over the rating's without a spinnaker: the owner's order of magnitude, a factor of two either way.
    pointGates.push({
      id: `${String(point.angle)}deg-${String(windKnots)}kn`,
      unit: '1',
      kind: 'band',
      min: 0.5,
      max: 2,
    })
  }
}

const gates: readonly Gate[] = [
  ...pointGates,
  // kn: the slowest reach less the beat at 45 degrees in the same wind, and the least gain from 8 to 16 knots at any
  // angle: both above nothing.
  { id: 'reach-over-beat', unit: 'kn', kind: 'band', min: 0, max: 20 },
  { id: 'more-wind', unit: 'kn', kind: 'band', min: 0, max: 20 },
]

export const benchmark: Benchmark = {
  id: 'ship.reach',
  step: 3,
  tier: 'full',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
