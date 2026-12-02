// The H-boat close-hauled on flat water in steady winds of 4 to 12 m/s (ADR 0016's whole ship, ADR 0015's sails on ADR
// 0014's hull), held by a helmsman and trimmed as her class trims her by the wind. Two questions, two set-ups:
//
// - The owner's marks (ticket #55, "Owner's constraints and marks", and its pass mark): she stays on her feet to 8 or
//   9 m/s with a crew of 205 to 215 kg; above 10 m/s full sail is a fight and 12 m/s cannot really be held, with a crew
//   of about 300 kg. Sailed as #55's pass mark and its coupled reference run sailed her: 45 degrees off the true wind by
//   heading, at full trim and at the class's trim for the wind.
// - Her rating (the polar benchmark definition, #19): the best speed made good to windward in 8 and 16 knots of true
//   wind, found over a small search of headings, with the rating's crew of 300 kg.
//
// The whole table is logged (details); the reference hull's coupled run of ADR 0015 is logged beside it, not gated.

import { atan2, min, round, tan } from '@luovi/core/math'
import { hboatReference } from '@luovi/data'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  classTrim,
  DEGREE,
  degrees,
  FRESH,
  hboat,
  KNOT,
  knots,
  MEDIUM,
  sail,
  settleAndMeasure,
  startSailing,
  type Trim,
  type Window,
  headingFor,
} from './ships/sailing.ts'

/** rad: #55's pass mark and the coupled reference run sailed her 45 degrees off the true wind. */
const OWNER_ANGLE = 45 * DEGREE
/**
 * The class's light crew, 210 kg in the middle of the wiki's 205 to 215, as a righting moment: her 300 kg crew placed
 * 210/300 of the way out to the rail. The 90 kg more aboard is 5% of her displacement.
 */
const LIGHT_CREW = 210 / hboatReference.ratingConditions.crew.value
/**
 * s: from the start at 2.5 m/s to a steady beat. The time histories settle within 25 s in 4 m/s, where she slows, and
 * within 30 s in 12 m/s, where she heels slowly to 39 degrees; the window then averages the rig's swings in 12 m/s.
 */
const SETTLE = 40
const WINDOW = 30
const START_SPEED = 2.5

/** Headings off the true wind the search sails, wide to narrow, warm-started each from the one before. */
const SEARCH = [47, 44, 41, 38, 35, 32, 29].map((angle) => angle * DEGREE)
/** s: a 3 degree change of heading settles within 15 s in the time histories. */
const SEARCH_SETTLE = 25
const SEARCH_WINDOW = 20

interface Row {
  readonly label: string
  readonly wind: number
  readonly trim: Trim
  readonly trimName: string
  readonly crewReach: number
}

const row = (wind: number, trimName: 'full' | 'class', crewReach: number): Row => ({
  label: `${String(wind)}ms-${trimName}${crewReach < 1 ? '-light-crew' : ''}`,
  wind,
  trim: trimName === 'full' ? MEDIUM : classTrim(wind),
  trimName: trimName === 'full' ? 'full' : classTrim(wind) === FRESH ? 'class fresh' : 'class medium',
  crewReach,
})

/** Full trim at every wind, the class's own trim where it differs, and the class's light crew at 8 m/s. */
const OWNER_ROWS: readonly Row[] = [
  row(4, 'full', 1),
  row(6, 'full', 1),
  row(8, 'full', 1),
  row(8, 'class', 1),
  row(10, 'full', 1),
  row(10, 'class', 1),
  row(12, 'full', 1),
  row(12, 'class', 1),
  row(8, 'full', LIGHT_CREW),
  row(8, 'class', LIGHT_CREW),
]

const sailRow = (harness: Harness, r: Row): Window => {
  const sailing = startSailing(harness, {
    wind: r.wind,
    angle: OWNER_ANGLE,
    tack: 'port',
    trim: r.trim,
    sailSets: ['jib'],
    startSpeed: START_SPEED,
    crewReach: r.crewReach,
  })
  return settleAndMeasure(sailing, SETTLE, WINDOW)
}

interface Beat {
  readonly best: Window
  readonly angle: number
  readonly trimName: string
  readonly all: readonly { readonly angle: number; readonly trimName: string; readonly window: Window }[]
}

/** The best speed made good over the search's headings for each trim, the search warm-started wide to narrow. */
const searchBeat = (harness: Harness, wind: number, trims: readonly (readonly [string, Trim])[]): Beat => {
  const all: { angle: number; trimName: string; window: Window }[] = []
  for (const [trimName, trim] of trims) {
    const sailing = startSailing(harness, {
      wind,
      angle: SEARCH[0] ?? OWNER_ANGLE,
      tack: 'port',
      trim,
      sailSets: ['jib'],
      startSpeed: START_SPEED,
    })
    sail(sailing, SETTLE - SEARCH_SETTLE)
    for (const angle of SEARCH) {
      sailing.helmsman.target = headingFor(angle, 'port')
      all.push({ angle, trimName, window: settleAndMeasure(sailing, SEARCH_SETTLE, SEARCH_WINDOW) })
    }
  }
  let best = all[0]
  for (const point of all) if (best === undefined || point.window.vmg > best.window.vmg) best = point
  if (best === undefined) throw new Error('the beat search sailed nothing')
  return { best: best.window, angle: best.angle, trimName: best.trimName, all }
}

/**
 * rad: the heel at which her lee sheer meets the still water, the least over the stations her rest waterline wets: each
 * station's top of side against the waterline there (body z at x of the waterline is z + x tan(trim), trim bow down).
 * Heeled, she sinks and trims a little, so it is the angle to about a degree.
 */
const railUnder = (harness: Harness): number => {
  const ship = harness.ships[0]
  if (ship === undefined) throw new Error('the scenario loaded no ship')
  const { z, trim } = ship.report.waterline
  let least = Number.POSITIVE_INFINITY
  for (const station of hboat.hull.stations) {
    const water = z + station.x * tan(trim)
    const keel = station.outline[0]
    const top = station.outline[station.outline.length - 1]
    if (keel === undefined || top === undefined || keel[1] >= water || top[0] <= 0) continue
    least = min(least, atan2(top[1] - water, top[0]))
  }
  return least
}

const settledOr = (window: Window, value: number): number => (window.settled ? value : Number.NaN)

const detail = (label: string, trimName: string, crew: number, wind: number, w: Window) => ({
  run: label,
  windMs: round(wind * 1000) / 1000,
  trim: trimName,
  crewKg: crew,
  speedKn: knots(w.speed),
  heelDeg: degrees(w.heel),
  peakHeelDeg: degrees(w.peakHeel),
  leewayDeg: degrees(w.leeway),
  weatherHelmDeg: degrees(w.weatherHelm),
  vmgKn: knots(w.vmg),
  courseAngleDeg: degrees(w.courseAngle),
  settled: w.settled
    ? 'yes'
    : `no: halves differ ${String(knots(w.drift.speed))} kn, ${String(degrees(w.drift.heel))} deg`,
})

const rating = hboatReference.ratingPolarNonSpinnaker

const measure = (harness: Harness): Measurement => {
  const owner = new Map<string, Window>()
  const details: Record<string, number | string>[] = []
  const crewKg = hboatReference.ratingConditions.crew.value
  for (const r of OWNER_ROWS) {
    const w = sailRow(harness, r)
    owner.set(r.label, w)
    details.push(detail(`owner ${r.label}`, r.trimName, crewKg * r.crewReach, r.wind, w))
  }
  const rail = railUnder(harness)
  const at = (label: string): Window => {
    const w = owner.get(label)
    if (w === undefined) throw new Error(`no run ${label}`)
    return w
  }

  const beats = rating.trueWind.map((windKnots) => {
    const wind = windKnots * KNOT
    const trims: (readonly [string, Trim])[] =
      classTrim(wind) === FRESH
        ? [
            ['full', MEDIUM],
            ['class fresh', FRESH],
          ]
        : [['class medium', MEDIUM]]
    return { windKnots, wind, beat: searchBeat(harness, wind, trims) }
  })
  for (const { windKnots, wind, beat } of beats) {
    for (const point of beat.all) {
      details.push(
        detail(
          `rating ${String(windKnots)}kn ${String(degrees(point.angle))}deg`,
          point.trimName,
          crewKg,
          wind,
          point.window,
        ),
      )
    }
  }
  const vmgRatio = (k: number): number => {
    const found = beats[k]
    const target = rating.beatVmg[k]
    if (found === undefined || target === undefined) throw new Error('no rating column')
    return settledOr(found.beat.best, found.beat.best.vmg / KNOT / target)
  }

  const helmOf = (label: string): number => settledOr(at(label), at(label).weatherHelm / DEGREE)
  const light = helmOf('4ms-full')
  const rise = min(helmOf('8ms-full') - light, helmOf('10ms-full') - helmOf('8ms-full'))
  const logs: Record<string, number | string> = {
    railUnderDeg: degrees(rail),
    referenceHull:
      'ADR 0015 coupled run on the archive reference hull, uniform wind (about 1.1 times the wind at 10 m that a log profile of z0 0.005 m gives at 5 m), 45 degrees true, 210 kg on the rail, sheets fixed: 4 m/s 4.5 kn 4 deg; 6 m/s 5.8 kn 21 deg; 8 m/s 5.5 kn 26 deg; 9 m/s helm 7.2 deg; 10 m/s 5.5 kn 33 deg; 12 m/s not holdable',
  }
  for (const [k, { windKnots, beat }] of beats.entries()) {
    const prefix = `rating.${String(windKnots)}kn`
    logs[`${prefix}.vmgKn`] = knots(beat.best.vmg)
    logs[`${prefix}.vmgKn.rating`] = rating.beatVmg[k] ?? Number.NaN
    logs[`${prefix}.headingDeg`] = degrees(beat.angle)
    logs[`${prefix}.courseAngleDeg`] = degrees(beat.best.courseAngle)
    logs[`${prefix}.angleDeg.rating`] = rating.beatAngle[k] ?? Number.NaN
    logs[`${prefix}.trim`] = beat.trimName
    logs[`${prefix}.speedKn`] = knots(beat.best.speed)
    logs[`${prefix}.heelDeg`] = degrees(beat.best.heel)
    logs[`${prefix}.atSearchEdge`] = beat.angle === SEARCH[SEARCH.length - 1] ? 'yes' : 'no'
  }
  const twelve = at('12ms-full')
  logs['12ms-full.settled'] = twelve.settled ? 'yes' : 'no'
  logs['12ms-full.peakHeadingErrorDeg'] = degrees(twelve.peakHeadingError)

  return {
    values: {
      'heel-8-light-crew-full': settledOr(at('8ms-full-light-crew'), at('8ms-full-light-crew').heel / DEGREE),
      'heel-8-light-crew-class': settledOr(at('8ms-class-light-crew'), at('8ms-class-light-crew').heel / DEGREE),
      'heel-10-full': settledOr(at('10ms-full'), at('10ms-full').heel / DEGREE),
      'helm-10-full': helmOf('10ms-full'),
      // Not a steady claim: a run that cannot be held need not settle, so its window's mean is read either way.
      'heel-12-full-past-rail': (twelve.heel - rail) / DEGREE,
      'vmg-12-over-10-full': twelve.vmg / settledOr(at('10ms-full'), at('10ms-full').vmg),
      'helm-4-full': light,
      'helm-rise': rise,
      'vmg-8kn': vmgRatio(0),
      'vmg-16kn': vmgRatio(1),
    },
    logs,
    details,
  }
}

const gates: readonly Gate[] = [
  // She stays on her feet to 8 or 9 m/s with a crew of 205 to 215 kg (the class wiki, Maston trimmaus, in
  // hboat-trim-reference.md item 1; ticket #55's pass mark: heel under about 25 degrees), at full trim and at the class's
  // fresh trim, which the wiki sets from 8 m/s.
  { id: 'heel-8-light-crew-full', unit: 'deg', kind: 'band', min: 0, max: 25 },
  { id: 'heel-8-light-crew-class', unit: 'deg', kind: 'band', min: 0, max: 25 },
  // Above 10 m/s full sail is a fight (#55, the owner's marks, crew about 300 kg): past the 25 degrees the class calls on
  // her feet, and the helm well up: within the owner's factor of two of the 7.2 degrees the coupled reference run held
  // at full trim in a uniform 9 m/s, about what a log profile gives her sails in 10 m/s at 10 m.
  { id: 'heel-10-full', unit: 'deg', kind: 'band', min: 25, max: 90 },
  { id: 'helm-10-full', unit: 'deg', kind: 'band', min: 3.6, max: 14.4 },
  // 12 m/s cannot really be held at full sail (#55): her mean heel past the angle at which her lee rail goes under,
  // computed from her own stations (logged as railUnderDeg), and her speed made good falling from what 10 m/s gives.
  { id: 'heel-12-full-past-rail', unit: 'deg', kind: 'band', min: 0, max: 90 },
  { id: 'vmg-12-over-10-full', unit: '1', kind: 'band', min: 0, max: 1 },
  // Weather helm small in light air and rising with the wind (the class and the coupled reference run, which held 4.8 to
  // 7.2 degrees at 9 m/s): under 2 degrees at 4 m/s, a third of that, and no lee helm past a degree, which a sailor feels
  // as the boat falling off and the owner's rule calls a mismatch of the wrong kind; then more at 8 than at 4 and more at
  // 10 than at 8 (the least of the two steps; 12 m/s, which cannot be held, need not be steady).
  { id: 'helm-4-full', unit: 'deg', kind: 'band', min: -1, max: 2 },
  { id: 'helm-rise', unit: 'deg', kind: 'band', min: 0, max: 90 },
  // Best speed made good to windward over the rating's (hboatReference.ratingPolarNonSpinnaker, the same as the club
  // polar to windward). 5% under it is the polar benchmark definition's tolerance (#19: wider than ORC's own drift of
  // 3.7% across VPP versions); over it the band is wider, 15%, because the rating carries added resistance in waves of a
  // size not found (ratingConditions.sea) and 92 kg more displacement, and flat water is faster.
  { id: 'vmg-8kn', unit: '1', kind: 'band', min: 0.95, max: 1.15 },
  { id: 'vmg-16kn', unit: '1', kind: 'band', min: 0.95, max: 1.15 },
]

export const benchmark: Benchmark = {
  id: 'ship.close-hauled',
  step: 3,
  tier: 'full',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
