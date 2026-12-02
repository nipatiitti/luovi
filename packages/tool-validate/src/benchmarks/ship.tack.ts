// The H-boat tacked from a steady beat in 6 m/s (ADR 0016's whole ship), against the measured tacks of a full-scale
// sloop Froude-scaled to her (hboatReference.measuredTack: Masuyama 1993, scaled on ticket #55). Port tack to starboard
// tack, 45 degrees off the true wind each side, so through 90 degrees of heading. The tack is what a crew does and no
// more: the helmsman puts the helm down to a fixed angle and steers onto the new heading, and when the bow passes
// through the wind the old jib sheet is let go, the new one hauled to the same trim and the crew crosses to the new
// windward rail, each at its control's cited rate. Nothing in the model knows a tack is happening.

import { TICKS_PER_SECOND } from '@luovi/core'
import { abs, max } from '@luovi/core/math'
import { hboatReference } from '@luovi/data'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  degrees,
  headingFor,
  helm,
  hike,
  KNOT,
  knots,
  leeJib,
  MEDIUM,
  otherTack,
  sample,
  type Sample,
  setControl,
  settleAndMeasure,
  sideOf,
  startSailing,
  steer,
  ticksOf,
  wrap,
} from './ships/sailing.ts'

const measured = hboatReference.measuredTack
const WIND = 6
const ANGLE = 45 * DEGREE
/** rad: the middle of the 12 to 25 degrees of helm the measured tacks were steered with. */
const HELM = ((measured.helm.min + measured.helm.max) / 2) * DEGREE
/** s: a steady beat from the start (ship.close-hauled finds 6 m/s settled within 25 s), then the speed before. */
const SETTLE = 40
const BEFORE = 10
/** s after the helm goes down, past the slowest recovery measured. */
const AFTER = 45
/** rad: within this of head to wind the jib is aback or shaking and she is carried by her way alone. */
const HEAD_TO_WIND = 15 * DEGREE
/** m/s: back within a tenth of a knot of her speed before, what a sailor reads off a log. */
const RECOVERED = 0.1 * KNOT

const seconds = (ticks: number): number => (ticks < 0 ? Number.NaN : ticks / TICKS_PER_SECOND)

const measure = (harness: Harness): Measurement => {
  const sailing = startSailing(harness, {
    wind: WIND,
    angle: ANGLE,
    tack: 'port',
    trim: MEDIUM,
    sailSets: ['jib'],
    startSpeed: 2.5,
  })
  const before = settleAndMeasure(sailing, SETTLE, BEFORE)
  const { ship, helmsman } = sailing
  const from = sailing.tack
  const to = otherTack(from)
  const oldSheet = leeJib(from).sheet
  const sheetRest = ship.controls.find((control) => control.id === oldSheet)?.rest
  if (sheetRest === undefined) throw new Error(`no control ${oldSheet}`)

  // The helm goes down to the tack's angle, toward the wind, and stays there until she has turned 90 degrees; then the
  // helmsman steers her onto the new heading with no more than that helm, holding the same steady helm the other way as
  // a helmsman who knows his boat does. Positive helm turns her to port, into the wind on port tack.
  helmsman.target = headingFor(ANGLE, to)
  helmsman.limit = HELM
  helmsman.trimmed = -helmsman.trimmed
  const putDown = sideOf(from) * HELM

  const samples: Sample[] = []
  let throughWind = -1
  let turning = true
  for (let tick = 0; tick < ticksOf(AFTER); tick += 1) {
    if (turning) setControl(harness, ship, helm.id, putDown)
    else steer(harness, ship, helmsman)
    hike(harness, ship, sailing.tack, sailing.crewman)
    harness.step(1)
    const s = sample(harness, ship, sailing.tack, helmsman.target)
    samples.push(s)
    // On port tack the wind is on her port bow, positive; she turns to port through it, so the heading turned is the
    // wind angle lost.
    if (wrap(ANGLE - s.windAngle) >= 90 * DEGREE) turning = false
    if (throughWind < 0 && s.windAngle <= 0) {
      // Through the wind: the crew lets the old sheet fly, hauls the new one and crosses to the new windward rail.
      throughWind = samples.length
      setControl(harness, ship, oldSheet, sheetRest)
      setControl(harness, ship, leeJib(to).sheet, MEDIUM.jibSheet)
      sailing.tack = to
    }
  }

  let ninety = -1
  let slowest = 0
  let headToWind = 0
  let peakYawRate = 0
  let peakHelm = 0
  for (const [k, s] of samples.entries()) {
    if (ninety < 0 && wrap(ANGLE - s.windAngle) >= 90 * DEGREE) ninety = k + 1
    if (s.speed < (samples[slowest]?.speed ?? Number.POSITIVE_INFINITY)) slowest = k
    if (abs(s.windAngle) < HEAD_TO_WIND) headToWind += 1
    peakYawRate = max(peakYawRate, abs(s.yawRate))
    peakHelm = max(peakHelm, abs(s.weatherHelm))
  }
  const least = samples[slowest]?.speed ?? Number.NaN
  const recovered = samples.findIndex((s, k) => k > slowest && s.speed >= before.speed - RECOVERED)
  const last = samples[samples.length - 1]
  const history: Record<string, number | string>[] = []
  for (let k = 0; k < samples.length; k += TICKS_PER_SECOND) {
    const s = samples[k]
    if (s === undefined) continue
    history.push({
      second: k / TICKS_PER_SECOND,
      speedKn: knots(s.speed),
      headingTurnedDeg: degrees(wrap(ANGLE - s.windAngle)),
      heelDeg: degrees(s.heel),
      helmDeg: degrees(s.weatherHelm),
      yawRateDegS: degrees(s.yawRate),
    })
  }
  return {
    values: {
      'through-ninety': before.settled ? seconds(ninety) : Number.NaN,
      'speed-lost': before.settled ? 1 - least / before.speed : Number.NaN,
      recovery: before.settled && recovered >= 0 ? seconds(recovered + 1) : Number.NaN,
      'head-to-wind': seconds(headToWind),
    },
    logs: {
      'before.speedKn': knots(before.speed),
      'before.heelDeg': degrees(before.heel),
      'before.settled': before.settled ? 'yes' : 'no',
      helmDeg: degrees(HELM),
      throughWindS: seconds(throughWind),
      slowestS: seconds(slowest + 1),
      slowestKn: knots(least),
      'slowestS.measured': `${String(7 * measured.timeScale)} to ${String(12 * measured.timeScale)}`,
      peakYawRateDegS: degrees(peakYawRate),
      'peakYawRateDegS.measuredScaled': `${String(degrees((measured.peakYawRate.min * DEGREE) / measured.timeScale))} to ${String(degrees((measured.peakYawRate.max * DEGREE) / measured.timeScale))}`,
      peakHelmDeg: degrees(peakHelm),
      'end.headingErrorDeg': last === undefined ? Number.NaN : degrees(last.headingError),
      'end.speedKn': last === undefined ? Number.NaN : knots(last.speed),
    },
    details: history,
  }
}

const gates: readonly Gate[] = [
  // s from the helm put down to 90 degrees of heading turned: the measured 8.6 s at the H-boat's scale. 30% either way:
  // the measured boat is another hull scaled by Froude's law alone, and the helm here is one fixed angle from the
  // measured range, where the owner's rule raises only a factor of two.
  {
    id: 'through-ninety',
    unit: 's',
    kind: 'band',
    min: measured.throughNinety * 0.7,
    max: measured.throughNinety * 1.3,
  },
  // The share of her speed before the tack lost at its least, and the time from the helm put down until she is back
  // within a tenth of a knot of it: the measured ranges.
  { id: 'speed-lost', unit: '1', kind: 'band', min: measured.speedLost.min, max: measured.speedLost.max },
  { id: 'recovery', unit: 's', kind: 'band', min: measured.recovery.min, max: measured.recovery.max },
  // She does not hang in irons: the time her bow spends within 15 degrees of the wind, 30 degrees of turn, is under
  // twice what the measured boat's largest rate of turn scaled to her (at least 15 degrees a second) takes over it.
  {
    id: 'head-to-wind',
    unit: 's',
    kind: 'band',
    min: 0,
    max: (2 * (2 * HEAD_TO_WIND)) / ((measured.peakYawRate.min * DEGREE) / measured.timeScale),
  },
]

export const benchmark: Benchmark = {
  id: 'ship.tack',
  step: 3,
  tier: 'full',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
