// What the H-boat's sailing benchmarks share (ship.close-hauled, ship.trim, ship.tack, ship.reach, ship.sails): her
// sailing scenario in a steady wind on flat water, a trim in a sailor's terms turned into her controls on either tack,
// the helmsman who holds a heading to the wind, and the steady-state window. Degrees, knots and the tack are converted
// here and in the benchmark modules, never in a model (CODING_STANDARDS, Units and frames).

import { type ShipDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { abs, atan2, max, min, PI, round, sqrt, TWO_PI } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { readControl, readShipBody, type Snapshot, type WorldShip } from '@luovi/sim-world'
import type { Harness } from '../../harness/types.ts'

export const DEGREE = PI / 180
export const KNOT = 1852 / 3600
export const hboat: ShipDefinition = ships.hboat

const crewControl = hboat.controls.find((control) => control.kind === 'mass')
if (crewControl === undefined) throw new Error('the H-boat has no crew control')
const helmControl = hboat.controls.find((control) => control.kind === 'pivot')
if (helmControl === undefined) throw new Error('the H-boat has no helm')
const crew = crewControl
export const helm = helmControl

/** Which side the wind comes over: on port tack the wind is on her port bow and she heels to starboard. */
export type Tack = 'port' | 'starboard'
/** +1 on port tack, -1 on starboard: the sign that turns a port-tack quantity into this tack's. */
export const sideOf = (tack: Tack): number => (tack === 'port' ? 1 : -1)
export const otherTack = (tack: Tack): Tack => (tack === 'port' ? 'starboard' : 'port')

/** A trim as a sailor states it, the same on either tack; each field is the control's own unit. */
export interface Trim {
  /** m, the mainsheet's length from the boom's fitting to the traveller car. */
  readonly mainsheet: number
  /** Fraction of the track from its windward end: 0.5 is the car centred, 1 the car down to leeward. */
  readonly traveller: number
  /** m, the backstay's length: 10.49 just taut, 10.25 hard on (the control's range). */
  readonly backstay: number
  /** m, the leeward jib sheet; the windward one is left at its slack rest. */
  readonly jibSheet: number
  /** Fraction of the leeward jib car's track from its aft end: 0 aft, 1 forward. */
  readonly jibCar: number
}

// The sheets close-hauled are the rig benchmark's (rig.hboat): mainsheet 0.93 m and the leeward jib sheet 0.2 m give the
// H-boat's main and jib the lift and drag the sail dynamometer boat Fujin measured at 31 degrees apparent (ADR 0015,
// What is validated). The class's trim chains (the hWiki summary, hboat-trim-reference.md on the archive branch
// claude/project-thread-mqnuze, "Behaviour by wind range") then set the rest by the wind.

/** The wiki's light and medium rows: traveller car central, backstay slack, jib car in the middle of its track. */
export const MEDIUM: Trim = { mainsheet: 0.93, traveller: 0.5, backstay: 10.49, jibSheet: 0.2, jibCar: 0.5 }

/**
 * The wiki's fresh row (navakka): traveller car down to leeward, backstay on, jib car aft for twist. The car aft at the
 * same sheet length only sheets the jib in, so the sheet is the 0.25 m at which rig.hboat finds the car aft pulling as
 * the car forward at 0.17 m (its jib-sheet-pull-car-aft gate); backstay on is the control's hard-on end.
 */
export const FRESH: Trim = { mainsheet: 0.93, traveller: 1, backstay: 10.25, jibSheet: 0.25, jibCar: 0 }

/**
 * m/s at 10 m from which the class's fresh trim is set. The wiki gives the fresh row no number; its word, navakka, is the
 * Finnish name of Beaufort force 5, fresh breeze, which begins at 8.0 m/s (WMO Beaufort scale; the Finnish
 * Meteorological Institute's forecasts call 8 to 13 m/s navakka).
 */
export const FRESH_FROM = 8

/** The class's upwind trim for a true wind at 10 m (m/s). */
export const classTrim = (wind: number): Trim => (wind >= FRESH_FROM ? FRESH : MEDIUM)

/**
 * North's tuning for the wind: light to 4 knots, medium to 10 and heavy over (the H-boat's tunings, North's outhaul by
 * wind); it sets the outhaul and the jib cars' rest.
 */
const tuningFor = (wind: number): string => {
  if (wind <= 4 * KNOT) return 'northLight'
  return wind <= 10 * KNOT ? 'northMedium' : 'northHeavy'
}

/** The leeward jib sheet's and car's control ids on a tack. */
export const leeJib = (tack: Tack): { readonly sheet: string; readonly car: string } =>
  tack === 'port'
    ? { sheet: 'jibSheetStarboard', car: 'jibCarStarboard' }
    : { sheet: 'jibSheetPort', car: 'jibCarPort' }

/** Her sail controls for a trim on a tack. */
export const trimControls = (trim: Trim, tack: Tack): Record<string, number> => {
  const lee = leeJib(tack)
  return {
    mainsheet: trim.mainsheet,
    // The traveller control runs from the starboard end (0) to the port end (1).
    traveller: tack === 'port' ? 1 - trim.traveller : trim.traveller,
    backstay: trim.backstay,
    [lee.sheet]: trim.jibSheet,
    [lee.car]: trim.jibCar,
  }
}

/**
 * The crew control's value `out` of the way from the centreline to the windward rail on a tack; a negative `out` is that
 * share of the way to the leeward rail.
 */
const crewAt = (out: number, tack: Tack): number => {
  // The crew control runs from the port rail (min) to the starboard rail (max); the windward rail is port on port tack.
  const middle = 0.5 * (crew.min + crew.max)
  const half = 0.5 * (crew.max - crew.min)
  return middle - sideOf(tack) * half * out
}

/** rad: the heading (counter-clockwise from east) with the true wind `angle` rad off the bow on `tack`. */
export const headingFor = (angle: number, tack: Tack): number => PI - sideOf(tack) * angle

/** rad into (-pi, pi]. */
export const wrap = (angle: number): number => angle - TWO_PI * round(angle / TWO_PI)

export interface SailingRun {
  /** m/s at 10 m. */
  readonly wind: number
  /** rad, the true wind off the bow by heading. */
  readonly angle: number
  readonly tack: Tack
  readonly trim: Trim
  readonly sailSets: readonly string[]
  /** m/s, her speed ahead at the start: a boat started at rest that close to the wind falls off before her keel bites. */
  readonly startSpeed: number
  /** Control targets beyond the trim's, such as a spinnaker's. */
  readonly extraControls?: Readonly<Record<string, number>>
  /** The most of the way to either rail the crew uses (Crewman); 1 when absent. She starts with the crew to windward. */
  readonly crewReach?: number
  /** rad to leeward, the heel the crew holds (Crewman); upright when absent. */
  readonly crewHeel?: number
}

/**
 * Flat water, a steady wind from the west at 10 m over the rating's log profile (the polar benchmark definition, #19),
 * so her sails meet the wind the rating's do; the H-boat in her sailing load, three crew of 300 kg as the rating's, with
 * the wind `angle` off her bow on `tack` and her crew out as far as it reaches.
 */
const sailingScenario = (run: SailingRun) => ({
  version: 2,
  seed: 1,
  environment: {
    wind: { vector10m: [run.wind, 0], z0: hboatReference.ratingConditions.windRoughness },
    depth: 60,
  },
  ships: [
    {
      definition: hboat.id,
      loadCondition: 'sailing',
      tuning: tuningFor(run.wind),
      sailSets: [...run.sailSets],
      pose: { x: 0, y: 0, yaw: headingFor(run.angle, run.tack) },
      velocity: { linear: [run.startSpeed, 0, 0], angular: [0, 0, 0] },
      controls: {
        ...trimControls(run.trim, run.tack),
        [crew.id]: crewAt(run.crewReach ?? 1, run.tack),
        ...run.extraControls,
      },
    },
  ],
})

export const ticksOf = (seconds: number): number => round(seconds * TICKS_PER_SECOND)

export const onlyShip = (harness: Harness): WorldShip => {
  const ship = harness.ships[0]
  if (ship === undefined) throw new Error('the scenario loaded no ship')
  return ship
}

/** Applies a control target from the next tick on. */
export const setControl = (harness: Harness, ship: WorldShip, control: string, target: number): void => {
  harness.applyInput({ kind: 'control', ship: ship.instance, control, target })
}

/**
 * The helmsman: a tiller proportional to the heading's error from the target and to the rate of turn, the reference
 * hull's helmsman of 1.5 degrees of helm per degree of error and per degree a second (archive branch
 * claude/project-thread-mqnuze, h4-tack.md), with a slow integral that finds the steady helm a sailor settles on, kept
 * only while the tiller is inside its limit so it does not wind up. The limit is a sailor's, not the tiller's range.
 */
export interface Helmsman {
  /** rad, the heading held. */
  target: number
  /** rad, the largest helm either way. */
  limit: number
  /** rad, the integral's share of the helm. */
  trimmed: number
}

const PROPORTIONAL = 1.5
/** s. */
const DERIVATIVE = 1.5
/** 1/s: the steady helm is found over about ten seconds, slower than a turn and faster than a window. */
const INTEGRAL = 0.1

const createHelmsman = (target: number, limit: number): Helmsman => ({ target, limit, trimmed: 0 })

/** One tick's helm: reads her heading and rate of turn and sends the tiller's target. Positive helm turns her to port. */
export const steer = (harness: Harness, ship: WorldShip, helmsman: Helmsman): void => {
  const body = readShipBody(harness.state, ship)
  const error = wrap(body.yaw - helmsman.target)
  const wanted = -PROPORTIONAL * error - DERIVATIVE * body.rates[2] + helmsman.trimmed
  const limit = min(helmsman.limit, helm.max)
  const command = max(-limit, min(limit, wanted))
  if (command === wanted) helmsman.trimmed -= (INTEGRAL * error) / TICKS_PER_SECOND
  setControl(harness, ship, helm.id, command)
}

/**
 * The crew moves across the boat to hold her at a heel: toward the windward rail while she heels past it and toward the
 * leeward rail while she heels short of it, anywhere between the rails. Held upright, the crew hikes in a breeze as far
 * as it can; set to a heel, it sits in or to leeward in light air to heel her, as a crew does to let the sails fall into
 * their shape. The rating places its crew anywhere across the boat that sails fastest (ORC VPP 2026, section 4.4.3),
 * which ship.close-hauled's search does by choosing the heel. `out` is the share of the way from the centreline to the
 * windward rail, negative to leeward, `reach` the most of it the crew may use either way and `heel` the heel held, rad
 * to leeward.
 */
export interface Crewman {
  out: number
  reach: number
  heel: number
}

/**
 * 1/(rad s): a fiftieth of the way to the rail a second for each degree of heel off the one held. Her 300 kg on the
 * rail stand her up about 17 degrees, so she comes to it over about three seconds, a roll period, without chasing each
 * roll.
 */
const HIKING = 0.02 / DEGREE

/** One tick of the crew: reads her heel and sends the crew's place between the rails. */
export const hike = (harness: Harness, ship: WorldShip, tack: Tack, crewman: Crewman): void => {
  const heel = sideOf(tack) * readShipBody(harness.state, ship).roll
  const out = crewman.out + (HIKING * (heel - crewman.heel)) / TICKS_PER_SECOND
  crewman.out = max(-crewman.reach, min(crewman.reach, out))
  setControl(harness, ship, crew.id, crewAt(crewman.out, tack))
}

/** What a tick of sailing shows, in a sailor's frame for her tack. */
export interface Sample {
  /** m/s through the water (and over the ground: no current). */
  readonly speed: number
  /** m/s made good straight into the wind. */
  readonly vmg: number
  /** rad, to leeward. */
  readonly heel: number
  /** rad, drifting to leeward. */
  readonly leeway: number
  /** rad, the tiller to windward, which holds a boat that would round up. */
  readonly weatherHelm: number
  /** rad, the heading's error from the helmsman's target. */
  readonly headingError: number
  /** rad, the true wind off the bow by heading, positive on her port side. */
  readonly windAngle: number
  /** rad, the true wind off her track. */
  readonly courseAngle: number
  /** rad/s, her rate of turn to port. */
  readonly yawRate: number
}

/** The wind blows toward the east, so it comes from heading pi. */
export const sample = (harness: Harness, ship: WorldShip, tack: Tack, target: number): Sample => {
  const body = readShipBody(harness.state, ship)
  const side = sideOf(tack)
  const [east, north] = body.worldVelocity
  const helmAngle = readControl(harness.state, ship, helm.id).current
  return {
    speed: sqrt(east * east + north * north),
    vmg: -east,
    heel: side * body.roll,
    leeway: -side * atan2(body.velocity[1], body.velocity[0]),
    weatherHelm: -side * helmAngle,
    headingError: wrap(body.yaw - target),
    windAngle: wrap(PI - body.yaw),
    courseAngle: abs(wrap(PI - atan2(north, east))),
    yawRate: body.rates[2],
  }
}

/** Means over a steady-state window and how far its halves disagree. */
export interface Window {
  readonly speed: number
  readonly vmg: number
  readonly heel: number
  readonly leeway: number
  readonly weatherHelm: number
  readonly courseAngle: number
  /** rad, the largest heel and heading error in the window. */
  readonly peakHeel: number
  readonly peakHeadingError: number
  /** rad, the largest helm either way in the window. */
  readonly peakHelm: number
  /** m/s, rad: the second half's mean less the first's. */
  readonly drift: { readonly speed: number; readonly heel: number; readonly weatherHelm: number }
  /** The halves agree within SETTLED. */
  readonly settled: boolean
}

/**
 * How far a window's halves may disagree and still be steady: a tenth of a knot, a degree of heel and half a degree of
 * helm, each under what a sailor reads off a log, an inclinometer or the tiller.
 */
export const SETTLED = { speed: 0.1 * KNOT, heel: 1 * DEGREE, weatherHelm: 0.5 * DEGREE } as const

const mean = (samples: readonly Sample[], read: (s: Sample) => number): number => {
  let sum = 0
  for (const s of samples) sum += read(s)
  return samples.length === 0 ? Number.NaN : sum / samples.length
}

const peak = (samples: readonly Sample[], read: (s: Sample) => number): number => {
  let largest = 0
  for (const s of samples) largest = max(largest, abs(read(s)))
  return largest
}

export const windowOf = (samples: readonly Sample[]): Window => {
  const half = samples.length >> 1
  const first = samples.slice(0, half)
  const second = samples.slice(half)
  const drift = {
    speed: mean(second, (s) => s.speed) - mean(first, (s) => s.speed),
    heel: mean(second, (s) => s.heel) - mean(first, (s) => s.heel),
    weatherHelm: mean(second, (s) => s.weatherHelm) - mean(first, (s) => s.weatherHelm),
  }
  return {
    speed: mean(samples, (s) => s.speed),
    vmg: mean(samples, (s) => s.vmg),
    heel: mean(samples, (s) => s.heel),
    leeway: mean(samples, (s) => s.leeway),
    weatherHelm: mean(samples, (s) => s.weatherHelm),
    courseAngle: mean(samples, (s) => s.courseAngle),
    peakHeel: peak(samples, (s) => s.heel),
    peakHeadingError: peak(samples, (s) => s.headingError),
    peakHelm: peak(samples, (s) => s.weatherHelm),
    drift,
    settled:
      abs(drift.speed) <= SETTLED.speed &&
      abs(drift.heel) <= SETTLED.heel &&
      abs(drift.weatherHelm) <= SETTLED.weatherHelm,
  }
}

/** A sailing ship in a loaded world with her helmsman and crew. */
export interface Sailing {
  readonly harness: Harness
  readonly ship: WorldShip
  tack: Tack
  readonly helmsman: Helmsman
  readonly crewman: Crewman
}

/** rad: the largest helm the helmsman puts on in a steady run, past which a sailor would call her out of hand. */
const STEADY_HELM_LIMIT = 30 * DEGREE

/** Loads a sailing run with her helmsman on its heading and her crew out as far as it reaches. */
export const startSailing = (harness: Harness, run: SailingRun): Sailing => {
  harness.load(sailingScenario(run))
  const reach = run.crewReach ?? 1
  return {
    harness,
    ship: onlyShip(harness),
    tack: run.tack,
    helmsman: createHelmsman(headingFor(run.angle, run.tack), STEADY_HELM_LIMIT),
    crewman: { out: reach, reach, heel: run.crewHeel ?? 0 },
  }
}

/** The same sailing resumed from a snapshot, with its helmsman and crew as they were. */
export const resumed = (from: Sailing, snapshot: Snapshot): Sailing => {
  from.harness.resume(snapshot)
  return {
    harness: from.harness,
    ship: onlyShip(from.harness),
    tack: from.tack,
    helmsman: { ...from.helmsman },
    crewman: { ...from.crewman },
  }
}

/** Steers and hikes for `seconds`, calling `each` after every tick with the tick's sample. */
export const sail = (sailing: Sailing, seconds: number, each?: (s: Sample, tick: number) => void): void => {
  const { harness, ship, helmsman, crewman } = sailing
  const ticks = ticksOf(seconds)
  for (let i = 0; i < ticks; i += 1) {
    steer(harness, ship, helmsman)
    hike(harness, ship, sailing.tack, crewman)
    harness.step(1)
    if (each !== undefined) each(sample(harness, ship, sailing.tack, helmsman.target), harness.tick)
  }
}

/** Steers through `settle` s, then through a window of `window` s, and returns the window. */
export const settleAndMeasure = (sailing: Sailing, settle: number, window: number): Window => {
  sail(sailing, settle)
  const samples: Sample[] = []
  sail(sailing, window, (s) => samples.push(s))
  return windowOf(samples)
}

/** Knots and degrees for a log, rounded to what a reader compares. */
export const knots = (speed: number): number => round((speed / KNOT) * 100) / 100
export const degrees = (angle: number): number => round((angle / DEGREE) * 10) / 10
