// The H-boat running free on flat water with no sails: the helm hard over, the helm going astern, a steady push
// sideways from rest, and the free decays of heave, pitch and roll. One code path for all of them (ADR 0014).

import { abs, max, sqrt } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { BODY, READOUT, restAttitude } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import {
  atRest,
  DEGREE,
  decayOf,
  defaultConstants,
  flatWater,
  freeRun,
  helmRate,
  KNOT,
  profileArea,
  shipHull,
  sideOf,
  surgeOf,
  tow,
  towedAt,
} from './hull-rigs.ts'

/** s: the straight run before the helm goes over (the reference's rig); the blade then turns at the ship's helm rate. */
const HELM_AFTER = 1
const TURN_SECONDS = 14
/** s of straight running at a set speed before a test, for the water under the hull to take up its load. */
const RUN_IN = 2
const STERNWAY_SECONDS = 3
/** N: the sideways push from rest. */
const PUSH = 300
/** m/s: about the drift speed the push ends at, for the captive tow that finds where the water's force acts. */
const DRIFT_GUESS = 0.3
const DRIFT_SECONDS = 120
const DRIFT_AVERAGE = 10
const HEAVE_DISPLACEMENT = 0.02
const PITCH_DISPLACEMENT = 0.5 * DEGREE
const ROLL_DISPLACEMENT = 20 * DEGREE
const DECAY_SECONDS = 8
const ROLL_SECONDS = 12
const ROLL_FROUDE = 0.34

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const water = flatWater(defaultConstants(harness))
  const { gravity, waterDensity } = water.constants
  const hull = shipHull(ships.hboat, hboatReference.sailing.loadCondition)
  const afloat = restAttitude(hull, water.constants)
  const rest = atRest(hull, water.constants)
  const rate = helmRate(ships.hboat)
  const length = hboatReference.sailing.waterlineLength

  /** The settled boat set moving at a speed, run in straight with a thrust that holds the speed, then handed back. */
  const underWay = (speed: number, thrust: number): Float64Array => {
    const state = rest.slice()
    state[BODY.u] = speed
    freeRun(hull, state, {
      environment: water,
      seconds: RUN_IN,
      wrench: () => ({ force: [thrust, 0, 0], moment: [0, 0, 0] }),
    })
    state[BODY.u] = speed
    return state
  }

  // (a) Coasting from 5 knots, the helm put over at the hand's rate.
  const hardOver = (angle: number): number => {
    const state = underWay(5 * KNOT, 0)
    let fastest = 0
    freeRun(hull, state, {
      environment: water,
      seconds: TURN_SECONDS,
      helm: { command: (t) => (t < HELM_AFTER ? 0 : angle), rate },
      each: (_t, s) => {
        fastest = max(fastest, s[BODY.yawRate] ?? 0)
      },
    })
    return fastest / DEGREE
  }
  values.turn30 = hardOver(30 * DEGREE)
  const turn45 = hardOver(45 * DEGREE)
  logs.turn45 = turn45
  values.turn45Faster = turn45 / values.turn30
  logs['turn30.referenceModel'] = 18.6

  // (b) 20 degrees of helm going ahead and going astern at 2 knots: the yaw rate after a few seconds.
  const yawAfter = (speed: number): number => {
    const state = underWay(speed, 0)
    freeRun(hull, state, {
      environment: water,
      seconds: STERNWAY_SECONDS,
      helm: { command: () => 20 * DEGREE, rate },
    })
    return (state[BODY.yawRate] ?? 0) / DEGREE
  }
  const ahead = yawAfter(2 * KNOT)
  const astern = yawAfter(-2 * KNOT)
  logs.aheadYawRate = ahead
  logs.asternYawRate = astern
  values.asternTurn = astern / ahead

  // (c) Stopped, pushed sideways at the centre of gravity's height. The push is applied at the x where the water's
  // sideways force acts in a captive sideways tow, so the boat drifts without turning and a steady drift exists.
  const profile = profileArea(hull, afloat)
  logs.profileArea = profile
  const sideways = tow(
    hull,
    { ...towedAt(0, 0, 0, afloat.height, afloat.pitch), velocity: [0, DRIFT_GUESS, 0] },
    {
      environment: water,
      settle: 20,
      average: 5,
    },
  )
  const centre = (sideways[READOUT.yawMoment] ?? 0) / sideOf(sideways)
  logs.driftCentreAftOfGravity = -centre
  {
    const state = rest.slice()
    let sway = 0
    let surge = 0
    let count = 0
    let yaw = 0
    freeRun(hull, state, {
      environment: water,
      seconds: DRIFT_SECONDS,
      wrench: () => ({ force: [0, PUSH, 0], moment: [0, 0, PUSH * centre] }),
      each: (t, s) => {
        if (t <= DRIFT_SECONDS - DRIFT_AVERAGE) return
        sway += s[BODY.v] ?? 0
        surge += s[BODY.u] ?? 0
        count += 1
        yaw = max(yaw, abs(s[BODY.yawRate] ?? 0))
      },
    })
    // Cross-flow drag is formed on the velocity square to the hull, the sideways component of the drift, and on the
    // area that meets it, the immersed profile. The first version took waterline length times draft, as if the canoe
    // body reached down to the keel's foot, and so read the coefficient low.
    const drift = sway / count
    values.driftDrag = PUSH / (0.5 * waterDensity * drift * drift * profile)
    logs.driftSideways = drift
    // m/s along her length while drifting, ahead positive: a boat pushed square to her centre of lateral resistance
    // should hardly move along it.
    logs.driftAhead = surge / count
    logs.driftHeelDegrees = (state[BODY.roll] ?? 0) / DEGREE
    logs.driftLargestYawRateDegrees = yaw / DEGREE
    logs.captiveBeamOnDrag = -sideOf(sideways) / (0.5 * waterDensity * DRIFT_GUESS * DRIFT_GUESS * profile)
  }

  // (d) Free decay at rest from a displacement of the settled boat.
  const decay = (
    index: number,
    displacement: number,
    seconds: number,
    from: Float64Array,
  ): { period: number; damping: number } => {
    const state = from.slice()
    const mean = state[index] ?? 0
    state[index] = mean + displacement
    const times: number[] = []
    const series: number[] = []
    freeRun(hull, state, {
      environment: water,
      seconds,
      each: (t, s) => {
        times.push(t)
        series.push(s[index] ?? 0)
      },
    })
    return decayOf(times, series, mean, displacement)
  }
  const heave = decay(BODY.z, HEAVE_DISPLACEMENT, DECAY_SECONDS, rest)
  values.heavePeriod = heave.period
  values.heaveDamping = heave.damping
  const pitch = decay(BODY.pitch, -PITCH_DISPLACEMENT, DECAY_SECONDS, rest)
  values.pitchPeriod = pitch.period
  values.pitchDamping = pitch.damping
  const rollAtRest = decay(BODY.roll, ROLL_DISPLACEMENT, ROLL_SECONDS, rest)
  // Towed at speed by a thrust equal to the upright drag there, released from the same heel.
  const speed = ROLL_FROUDE * sqrt(gravity * length)
  const drag = -surgeOf(
    tow(hull, towedAt(speed, 0, 0, afloat.height, afloat.pitch), { environment: water, settle: 10, average: 2 }),
  )
  const rollAtSpeed = decay(BODY.roll, ROLL_DISPLACEMENT, ROLL_SECONDS, underWay(speed, drag))
  logs.rollPeriodAtRest = rollAtRest.period
  logs.rollDampingAtRest = rollAtRest.damping
  logs.rollPeriodAtSpeed = rollAtSpeed.period
  logs.rollDampingAtSpeed = rollAtSpeed.damping
  logs['rollDampingAtRest.masuyama'] = 0.05
  logs['rollDampingAtSpeed.masuyama'] = 0.18
  values.rollDampingGain = rollAtSpeed.damping - rollAtRest.damping
  return { values, logs }
}

export const benchmark: Benchmark = {
  id: 'hull.motion',
  step: 2,
  tier: 'full',
  scenario: null,
  gates: [
    // (a) Peak turn rate with the helm hard over to 30 degrees coasting from 5 knots, deg/s: a band about the
    // reference model's 18.6. Over to 45 the boat turns faster, the owner's mark that more rudder turns her faster up to
    // about 45 degrees: the peak at 45 over the peak at 30 within 1.1 to 1.6 about the reference model's 1.38.
    { id: 'turn30', unit: 'deg/s', kind: 'band', min: 10, max: 30 },
    { id: 'turn45Faster', unit: '1', kind: 'band', min: 1.1, max: 1.6 },
    // (b) Going astern the rudder's force turns the stern the other way: with the same helm the yaw rate astern over the
    // yaw rate ahead is negative, and of the same order, -2 to -0.5.
    { id: 'asternTurn', unit: '1', kind: 'band', min: -2, max: -0.5 },
    // (c) The steady drift's drag coefficient on the immersed profile area: from a round section's cross-flow drag, 0.6,
    // to a separated plate's of small aspect ratio, about 1.2, with a little room (Hoerner 1965, Fluid-Dynamic Drag).
    { id: 'driftDrag', unit: '1', kind: 'band', min: 0.6, max: 1.3 },
    // (d) Free decay at rest, period in s and damping as a share of critical, first cycle. The reference model gave
    // 1.53 s and 27 percent in heave, 1.57 s and 25 in pitch; classical strip theory 36 to 39 percent.
    { id: 'heavePeriod', unit: 's', kind: 'band', min: 1.2, max: 1.9 },
    { id: 'heaveDamping', unit: '1', kind: 'band', min: 0.15, max: 0.45 },
    { id: 'pitchPeriod', unit: 's', kind: 'band', min: 1.2, max: 1.9 },
    { id: 'pitchDamping', unit: '1', kind: 'band', min: 0.15, max: 0.45 },
    // Roll: Masuyama 1993 (fig. 5) measured 5 percent at rest and 18 towed at Froude 0.34 on a 34 footer without sails.
    // The hull has no roll damping of its own beyond the lateral law (a known gap), so only the gain is gated: damping
    // at speed less damping at rest, 0.03 to 0.30 of critical about the measured 0.13.
    { id: 'rollDampingGain', unit: '1', kind: 'band', min: 0.03, max: 0.3 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
