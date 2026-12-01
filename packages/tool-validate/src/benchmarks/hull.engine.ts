// Cross-engine determinism and step dependence of the hull (ADR 0002, ADR 0014): the H-boat free running through a
// scripted minute on a reference sea. The hash of the final state has no committed value; it passes when Node and every
// browser engine that ran it agree. The same script at a whole tick and at a quarter of one must end alike, in speed,
// heading and place, and the slices' fore-and-aft force must reach the same size at both steps: a force whose size
// follows the step moves the boat by an amount that does too, which one end-state speed can miss.
//
// The script is sensitive by design: after the turn she backs down beam-on to the sea and drifts near zero speed, where
// nothing steers her and the sea sets her heading, so a small difference at the end of the turn grows. On the sailing
// load a heading 2 degrees apart at 26 s ends the minute 22 percent apart in speed; with a third more roll inertia (a
// radius of gyration of 1.31 m, the fixture this ran on before the boat came from her mass items) it ends 1.4 percent
// apart. A load can therefore hide a step dependence the law has, so the comparison runs on three: the sailing load,
// the weighed boat (lighter, with less inertia in every axis) and the sailing load 20 percent lighter in roll.

import { type MassProperties, resolveLoad, TICKS_PER_SECOND } from '@luovi/core'
import { abs, hypot, max, sqrt } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import {
  BODY,
  createHull,
  createHullState,
  hashState,
  type PreparedHull,
  READOUT,
  restAttitude,
  type Wrench,
} from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, freeRun, helmRate, startAt } from './hull-rigs.ts'
import { REFERENCE_SEAS } from './reference-seas.ts'

const SECONDS = 60
/**
 * s at the end of the minute over which the speed is averaged: about three periods of the sea's peak. In the sea the
 * boat's speed swings with every wave, and two runs that end half a metre apart end at different places on a wave: the
 * speed at the last step differed by 4 to 7 percent between a whole tick and a quarter where the distance sailed
 * agreed to 0.04 percent and the same script in flat water ended 0.25 percent apart.
 */
const END_SECONDS = 10

/** The share of the sailing load's roll inertia the third load keeps. */
const LIGHT_ROLL = 0.8

/**
 * The minute: drive ahead, a turn under helm, the drive reversed into sternway, then ahead again with a steady heeling
 * moment as a sail's. N and N m, levelled axes.
 */
const DRIVE = 300
const REVERSE = -400
const HEELING = 3000
const HELM = 20 * DEGREE
/** The helm is stepped over and back; the blade follows it at the ship's helm rate whatever the step. */
const helm = (t: number): number => (t >= 15 && t < 25 ? HELM : 0)
const wrench = (t: number): Wrench => {
  if (t < 25) return { force: [DRIVE, 0, 0], moment: [0, 0, 0] }
  if (t < 40) return { force: [REVERSE, 0, 0], moment: [0, 0, 0] }
  return { force: [DRIVE, 0, 0], moment: [HEELING, 0, 0] }
}

interface Run {
  readonly state: Float64Array
  /** m, east and north from where the run began. */
  readonly east: number
  readonly north: number
  /** m, the length of the path through the water. */
  readonly sailed: number
  /** m/s, the mean speed through the water over the last END_SECONDS. */
  readonly endSpeed: number
  /** N, the largest magnitude of the slices' surge force averaged over a whole tick: what the boat feels per tick. */
  readonly tickSurgePeak: number
  /** N, the largest in a single step. */
  readonly stepSurgePeak: number
}

/** The scripted minute at a number of hull steps per tick, from her rest attitude heading east, in the sea of tick 0. */
const script = (hull: PreparedHull, harness: Harness, substeps: number): Run => {
  const rest = restAttitude(hull, harness.environment.constants)
  const state = createHullState(hull, startAt(rest), { environment: harness.environment, tick: 0 })
  const x0 = state[BODY.x] ?? 0
  const y0 = state[BODY.y] ?? 0
  const dt = 1 / (TICKS_PER_SECOND * substeps)
  let sailed = 0
  let endSailed = 0
  let tickSurgePeak = 0
  let stepSurgePeak = 0
  let tickSurge = 0
  let stepInTick = 0
  freeRun(hull, state, {
    environment: harness.environment,
    seconds: SECONDS,
    helm: { command: helm, rate: helmRate(ships.hboat) },
    wrench,
    substeps,
    each: (t, s, readout) => {
      const surge = readout[READOUT.sliceSurge] ?? 0
      const travelled = hypot(s[BODY.u] ?? 0, s[BODY.v] ?? 0) * dt
      sailed += travelled
      if (t > SECONDS - END_SECONDS) endSailed += travelled
      stepSurgePeak = max(stepSurgePeak, abs(surge))
      tickSurge += surge
      stepInTick += 1
      // An event that lasts one step is then compared as the impulse it gives, not as a peak that grows as the step
      // shrinks.
      if (stepInTick === substeps) {
        tickSurgePeak = max(tickSurgePeak, abs(tickSurge / substeps))
        tickSurge = 0
        stepInTick = 0
      }
    },
  })
  return {
    state,
    east: (state[BODY.x] ?? 0) - x0,
    north: (state[BODY.y] ?? 0) - y0,
    sailed,
    endSpeed: endSailed / END_SECONDS,
    tickSurgePeak,
    stepSurgePeak,
  }
}

interface Pair {
  readonly whole: Run
  readonly quarter: Run
}

const pair = (hull: PreparedHull, harness: Harness): Pair => ({
  whole: script(hull, harness, 1),
  quarter: script(hull, harness, 4),
})

interface Agreement {
  readonly speed: number
  readonly heading: number
  readonly place: number
}

/** A pair's end speed, heading and place, whole tick against quarter tick. */
const agreement = ({ whole, quarter }: Pair): Agreement => ({
  speed: whole.endSpeed / quarter.endSpeed,
  heading: (whole.state[BODY.yaw] ?? 0) / (quarter.state[BODY.yaw] ?? 0),
  place: hypot(whole.east - quarter.east, whole.north - quarter.north) / quarter.sailed,
})

const speedOf = (state: Float64Array): number => {
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  return sqrt(u * u + v * v)
}

/** The sailing load with its roll inertia scaled; the other moments and products as they are. */
const lighterInRoll = (load: MassProperties): MassProperties => ({
  ...load,
  inertia: { ...load.inertia, xx: LIGHT_ROLL * load.inertia.xx },
})

const measure = (harness: Harness): Measurement => {
  const sailingLoad = resolveLoad(ships.hboat, hboatReference.sailing.loadCondition)
  const before = harness.timing
  const sailing = pair(createHull(ships.hboat.hull, sailingLoad), harness)
  const weighed = pair(
    createHull(ships.hboat.hull, resolveLoad(ships.hboat, hboatReference.weighed.loadCondition)),
    harness,
  )
  const lightRoll = pair(createHull(ships.hboat.hull, lighterInRoll(sailingLoad)), harness)
  const after = harness.timing
  const steps = 3 * SECONDS * TICKS_PER_SECOND * (1 + 4)
  const { whole, quarter } = sailing
  const weighedAgreement = agreement(weighed)
  const lightRollAgreement = agreement(lightRoll)
  return {
    values: {
      hash: hashState(whole.state),
      ...agreement(sailing),
      surgePeak: quarter.tickSurgePeak / whole.tickSurgePeak,
      weighedSpeed: weighedAgreement.speed,
      weighedHeading: weighedAgreement.heading,
      weighedPlace: weighedAgreement.place,
      lightRollSpeed: lightRollAgreement.speed,
      lightRollHeading: lightRollAgreement.heading,
      lightRollPlace: lightRollAgreement.place,
    },
    logs: {
      quarterTickHash: hashState(quarter.state),
      endSpeed: whole.endSpeed,
      endSpeedQuarterTick: quarter.endSpeed,
      finalSpeed: speedOf(whole.state),
      finalSpeedQuarterTick: speedOf(quarter.state),
      headingChangeDegrees: (whole.state[BODY.yaw] ?? 0) / DEGREE,
      headingChangeDegreesQuarterTick: (quarter.state[BODY.yaw] ?? 0) / DEGREE,
      finalHeelDegrees: abs(whole.state[BODY.roll] ?? 0) / DEGREE,
      sailed: whole.sailed,
      sailedQuarterTick: quarter.sailed,
      tickSurgePeak: whole.tickSurgePeak,
      tickSurgePeakQuarterTick: quarter.tickSurgePeak,
      stepSurgePeak: whole.stepSurgePeak,
      stepSurgePeakQuarterTick: quarter.stepSurgePeak,
      weighedEndSpeed: weighed.whole.endSpeed,
      weighedEndSpeedQuarterTick: weighed.quarter.endSpeed,
      lightRollEndSpeed: lightRoll.whole.endSpeed,
      lightRollEndSpeedQuarterTick: lightRoll.quarter.endSpeed,
      // The harness times the sea query, not the hull's own work, so this is the sea's share of a step only.
      seaMicrosecondsPerStep: (1000 * (after.waterMs - before.waterMs)) / steps,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'hull.engine',
  step: 2,
  tier: 'quick',
  engines: true,
  // The sailing-day sea: waves the boat feels without being thrown about.
  scenario: REFERENCE_SEAS.sailingDay,
  gates: [
    { id: 'hash', unit: 'u32', kind: 'exact' },
    // A whole tick over a quarter tick at the end of the minute, the speed as its mean over the last ten seconds: the
    // step is a numerical setting, so the motion it computes must not depend on it by more than 5 percent.
    { id: 'speed', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    { id: 'heading', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    // The two runs' end positions apart, over the distance the quarter-tick run sailed: at most 2 percent.
    { id: 'place', unit: '1', kind: 'band', min: 0, max: 0.02 },
    // The largest per-tick slice surge force over the script at a quarter tick over that at a whole tick: the same
    // force within a factor of 1.5 either way.
    { id: 'surgePeak', unit: '1', kind: 'band', min: 0.67, max: 1.5 },
    // The same three on the weighed boat and on the sailing load 20 percent lighter in roll, at the same bands: the step
    // is no more a setting for one load than for another, so the claim and its tolerance are the sailing load's.
    { id: 'weighedSpeed', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    { id: 'weighedHeading', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    { id: 'weighedPlace', unit: '1', kind: 'band', min: 0, max: 0.02 },
    { id: 'lightRollSpeed', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    { id: 'lightRollHeading', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
    { id: 'lightRollPlace', unit: '1', kind: 'band', min: 0, max: 0.02 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
