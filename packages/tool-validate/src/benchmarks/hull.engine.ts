// Cross-engine determinism and step dependence of the hull (ADR 0002, ADR 0014): the H-boat free running through a
// scripted minute on a reference sea. The hash of the final state has no committed value; it passes when Node and every
// browser engine that ran it agree. The same script at a whole tick and at a quarter of one must end alike, in speed,
// heading and place, and the slices' fore-and-aft force must reach the same size at both steps: a force whose size
// follows the step moves the boat by an amount that does too, which one end-state speed can miss.

import { TICKS_PER_SECOND } from '@luovi/core'
import { abs, hypot, max, sqrt } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import {
  BODY,
  createHullState,
  hashState,
  type PreparedHull,
  READOUT,
  restAttitude,
  type Wrench,
} from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, freeRun, helmRate, shipHull, startAt } from './hull-rigs.ts'
import { REFERENCE_SEAS } from './reference-seas.ts'

const SECONDS = 60
/**
 * s at the end of the minute over which the speed is averaged: about three periods of the sea's peak. In the sea the
 * boat's speed swings with every wave, and two runs that end half a metre apart end at different places on a wave: the
 * speed at the last step differed by 4 to 7 percent between a whole tick and a quarter where the distance sailed
 * agreed to 0.04 percent and the same script in flat water ended 0.25 percent apart.
 */
const END_SECONDS = 10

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

const speedOf = (state: Float64Array): number => {
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  return sqrt(u * u + v * v)
}

const measure = (harness: Harness): Measurement => {
  const hull = shipHull(ships.hboat, hboatReference.sailing.loadCondition)
  const before = harness.timing
  const whole = script(hull, harness, 1)
  const quarter = script(hull, harness, 4)
  const after = harness.timing
  const steps = SECONDS * TICKS_PER_SECOND * (1 + 4)
  return {
    values: {
      hash: hashState(whole.state),
      speed: whole.endSpeed / quarter.endSpeed,
      heading: (whole.state[BODY.yaw] ?? 0) / (quarter.state[BODY.yaw] ?? 0),
      place: hypot(whole.east - quarter.east, whole.north - quarter.north) / quarter.sailed,
      surgePeak: quarter.tickSurgePeak / whole.tickSurgePeak,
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
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
