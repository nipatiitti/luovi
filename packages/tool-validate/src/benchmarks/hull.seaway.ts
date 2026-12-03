// The H-boat in regular head waves, towed at a steady speed and free in every other motion: her pitch response and the
// resistance the waves add, against Gerritsma and Keuning's yacht seakeeping tests. Each is gated at its peak over a
// sweep of wave lengths. The first version gated them at the paper's wave length, L / 0.58, which is where the paper's
// models peaked: their pitch radius of gyration was 0.245 of the overall length, the H-boat's is smaller, so her peak
// lies at a shorter wave and the value at L / 0.58 compared her off her peak with theirs on it.

import { resolveLoad, TICKS_PER_SECOND } from '@luovi/core'
import { max, min, PI, sqrt } from '@luovi/core/math'
import { hboatReference, ships } from '@luovi/data'
import { BODY, type EnvironmentQuery, type PreparedHull } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'
import { atRest, defaultConstants, flatWater, freeRun, regularWave, shipHull, SUBSTEPS } from './hull-rigs.ts'

const FROUDE = 0.3
/** Waterline length over wave length: the sweep the peaks are found over, which holds the paper's peak at 0.58. */
const PAPER_RATIO = 0.58
const SWEEP = [0.4, PAPER_RATIO, 0.7, 0.85, 1] as const
/** Wave amplitude over waterline length: small enough to be linear, as the tank's. */
const STEEPNESS = 0.0125
/** rad: the waves travel west, against the boat heading east. */
const HEAD_SEAS = PI

/**
 * The towing carriage as a speed controller on a thrust: proportional and integral, so its integral settles on the
 * mean tow force. s: the proportional term restores the speed over about 2 s, longer than an encounter period, so it
 * smooths the speed without fighting each wave; the integral's time is longer still.
 */
const SPEED_TIME = 2
const INTEGRAL_TIME = 6
/** s before the reading and encounters read over. */
const SETTLE = 30
const ENCOUNTERS = 20

interface Response {
  /** rad. */
  readonly pitchAmplitude: number
  /** N, the mean thrust holding the speed. */
  readonly tow: number
}

const respond = (
  hull: PreparedHull,
  /** kg, the load's: the carriage's gain is set on it. */
  mass: number,
  rest: Float64Array,
  environment: EnvironmentQuery,
  speed: number,
  period: number,
): Response => {
  const state = rest.slice()
  state[BODY.u] = speed
  const dt = 1 / (TICKS_PER_SECOND * SUBSTEPS)
  const seconds = SETTLE + ENCOUNTERS * period
  let integral = 0
  let towSum = 0
  let steps = 0
  let high = -Infinity
  let low = Infinity
  freeRun(hull, state, {
    environment,
    seconds,
    wrench: (t, s) => {
      const error = speed - (s[BODY.u] ?? 0)
      integral += ((mass / SPEED_TIME) * error * dt) / INTEGRAL_TIME
      const thrust = (mass / SPEED_TIME) * error + integral
      if (t >= SETTLE) {
        towSum += thrust
        steps += 1
      }
      return { force: [thrust, 0, 0], moment: [0, 0, 0] }
    },
    each: (t, s) => {
      if (t < SETTLE) return
      high = max(high, s[BODY.pitch] ?? 0)
      low = min(low, s[BODY.pitch] ?? 0)
    },
  })
  return { pitchAmplitude: 0.5 * (high - low), tow: towSum / steps }
}

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const constants = defaultConstants(harness)
  const { gravity, waterDensity } = constants
  const length = hboatReference.sailing.waterlineLength
  const speed = FROUDE * sqrt(gravity * length)
  const amplitude = STEEPNESS * length
  const hull = shipHull(ships.hboat, hboatReference.sailing.loadCondition)
  const { mass } = resolveLoad(ships.hboat, hboatReference.sailing.loadCondition)
  const rest = atRest(hull, constants)
  const calm = respond(hull, mass, rest, flatWater(constants), speed, 1)
  logs.calmTow = calm.tow

  let pitchPeak = 0
  let resistancePeak = 0
  for (const ratio of SWEEP) {
    const waveLength = length / ratio
    const k = (2 * PI) / waveLength
    const encounter = sqrt(gravity * k) + k * speed
    const wave = regularWave({ amplitude, length: waveLength, heading: HEAD_SEAS }, constants)
    const response = respond(hull, mass, rest, wave, speed, (2 * PI) / encounter)
    const pitch = (response.pitchAmplitude * length) / (2 * PI * amplitude)
    const added = (response.tow - calm.tow) / (waterDensity * gravity * length * amplitude * amplitude)
    const id = `ratio${String(ratio)}`
    logs[`${id}.pitch`] = pitch
    logs[`${id}.pitchOverWaveSlope`] = response.pitchAmplitude / (k * amplitude)
    logs[`${id}.addedResistance`] = added
    logs[`${id}.encounterPeriod`] = (2 * PI) / encounter
    if (ratio === PAPER_RATIO) {
      logs.pitchAtPaperRatio = pitch
      logs.addedResistanceAtPaperRatio = added
    }
    if (pitch > pitchPeak) {
      pitchPeak = pitch
      logs.pitchPeakRatio = ratio
      logs.pitchPeakWaveLength = waveLength
    }
    if (added > resistancePeak) {
      resistancePeak = added
      logs.addedResistancePeakRatio = ratio
      logs.addedResistancePeakWaveLength = waveLength
    }
  }
  values.pitch = pitchPeak
  values.addedResistance = resistancePeak
  return { values, logs }
}

export const benchmark: Benchmark = {
  id: 'hull.seaway',
  step: 2,
  tier: 'full',
  scenario: null,
  // Gerritsma and Keuning 1988 (yacht seakeeping, fig. 11), at Froude 0.30 in head waves, each hull's peak response
  // over the wave lengths: pitch amplitude times L over (2 pi wave amplitude), measured 0.55 for a light wide hull to
  // 1.0 for a deep heavy one; mean added resistance over (rho g L amplitude^2), peaks measured 0.24 to 0.31. The bands
  // hold the series' spread with room for the H-boat not being one of its hulls.
  gates: [
    { id: 'pitch', unit: '1', kind: 'band', min: 0.5, max: 1.2 },
    { id: 'addedResistance', unit: '1', kind: 'band', min: 0.1, max: 0.5 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
