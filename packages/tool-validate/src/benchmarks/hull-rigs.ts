// What the hull benchmarks share: the waters a hull is run in (flat, and one regular deep-water wave the scenario
// contract cannot make, since it makes spectral seas only), the captive tow run to a steady state, the free run, the
// release at rest, and the reading of a decaying oscillation.

import { TICKS_PER_SECOND } from '@luovi/core'
import { abs, cos, exp, floor, log, max, min, PI, round, sin, sqrt, TWO_PI } from '@luovi/core/math'
import {
  type CaptiveMotion,
  createHullState,
  type EnvironmentQuery,
  type PreparedHull,
  READOUT,
  READOUT_LENGTH,
  SECTION,
  SECTION_STRIDE,
  stepHull,
  towHull,
  type Wrench,
} from '@luovi/sim-world'
import type { Harness } from '../harness/types.ts'

export const DEGREE = PI / 180
/** m/s. */
export const KNOT = 1852 / 3600

/**
 * Hull steps per tick. Slice B's checks of the law ran at a quarter tick and moved the side force by 1.3 percent and the
 * hard-over turn rate by 2 percent between a whole tick and a quarter, so a quarter keeps the benchmarks' step error
 * well inside every band; the engine benchmark gates the step dependence itself.
 */
export const SUBSTEPS = 4

/** A scenario with no sea, no wind and no ships: loaded only for the water constants sim-world applies by default. */
const CALM_SCENARIO = { version: 2, seed: 1, environment: { wind: { vector10m: [0, 0] }, depth: 60 }, ships: [] }

/** The scenario default water and air constants (Baltic water from @luovi/data), as sim-world applies them. */
export const defaultConstants = (harness: Harness): EnvironmentQuery['constants'] => {
  harness.load(CALM_SCENARIO)
  const { waterDensity, waterKinematicViscosity, airDensity, gravity } = harness.environment.constants
  return { waterDensity, waterKinematicViscosity, airDensity, gravity }
}

/** Fresh water at 15 C, the towing tank's (ITTC 2011, 7.5-02-01-03): kg/m^3 and m^2/s. */
export const TANK_WATER = { waterDensity: 999.1, waterKinematicViscosity: 1.1386e-6 } as const

/** Still water, no wind, deep: the query the captive and calm-water rigs run in. */
export const flatWater = (constants: EnvironmentQuery['constants']): EnvironmentQuery => ({
  water: (_tick, _points, out) => {
    out.fill(0)
  },
  wind: (_tick, _points, out) => {
    out.fill(0)
  },
  depth: (_points, out) => {
    out.fill(Infinity)
  },
  constants,
})

export interface RegularWave {
  /** m. */
  readonly amplitude: number
  /** m. */
  readonly length: number
  /** rad, the direction the wave travels toward, counter-clockwise from east. */
  readonly heading: number
}

/**
 * One linear deep-water wave (Airy): surface height a cos(phase) and orbital velocity a omega e^(k z) along the
 * travel and up, read at the point's depth. Above the mean level the velocity is held at its mean-level value (Wheeler
 * stretching's simplest form), so a point in a crest does not see a growing exponential.
 */
export const regularWave = (wave: RegularWave, constants: EnvironmentQuery['constants']): EnvironmentQuery => {
  const k = TWO_PI / wave.length
  const omega = sqrt(constants.gravity * k)
  const ce = cos(wave.heading)
  const cn = sin(wave.heading)
  return {
    water: (tick, points, out) => {
      const t = tick / TICKS_PER_SECOND
      const count = points.length / 3
      for (let p = 0; p < count; p += 1) {
        const phase = k * ((points[3 * p] ?? 0) * ce + (points[3 * p + 1] ?? 0) * cn) - omega * t
        const orbital = wave.amplitude * omega * exp(k * min(0, points[3 * p + 2] ?? 0))
        const c = cos(phase)
        out[4 * p] = wave.amplitude * c
        out[4 * p + 1] = orbital * c * ce
        out[4 * p + 2] = orbital * c * cn
        out[4 * p + 3] = orbital * sin(phase)
      }
    },
    wind: (_tick, _points, out) => {
      out.fill(0)
    },
    depth: (_points, out) => {
      out.fill(Infinity)
    },
    constants,
  }
}

const NO_WRENCH: Wrench = { force: [0, 0, 0], moment: [0, 0, 0] }

export interface TowSetting {
  readonly environment: EnvironmentQuery
  /** rad, the rudder's angle as BODY.rudder. */
  readonly rudder?: number
  /** s of tow before the average starts: long enough for the water under the hull to be replaced several times. */
  readonly settle: number
  /** s the readout is averaged over. */
  readonly average: number
  /** Steps per tick. */
  readonly substeps?: number
}

/** The captive tow: the hull held to a motion until the water under it is steady, the readout averaged after that. */
export const tow = (hull: PreparedHull, motion: CaptiveMotion, setting: TowSetting): Float64Array => {
  const substeps = setting.substeps ?? SUBSTEPS
  const dt = 1 / (TICKS_PER_SECOND * substeps)
  const state = createHullState(hull, {
    position: [0, 0, motion.height],
    roll: motion.roll,
    pitch: motion.pitch,
    velocity: motion.velocity,
    rates: motion.rates,
    rudder: setting.rudder ?? 0,
  })
  const readout = new Float64Array(READOUT_LENGTH)
  const sum = new Float64Array(READOUT_LENGTH)
  const settleSteps = round(setting.settle / dt)
  const averageSteps = max(1, round(setting.average / dt))
  const controls = { rudder: setting.rudder ?? 0 }
  for (let i = 0; i < settleSteps + averageSteps; i += 1) {
    const tick = floor(i / substeps)
    towHull(hull, state, motion, { controls, wrench: NO_WRENCH, environment: setting.environment, tick, dt }, readout)
    if (i >= settleSteps) for (let k = 0; k < READOUT_LENGTH; k += 1) sum[k] = (sum[k] ?? 0) + (readout[k] ?? 0)
  }
  for (let k = 0; k < READOUT_LENGTH; k += 1) sum[k] = (sum[k] ?? 0) / averageSteps
  return sum
}

/**
 * The captive motion of a hull towed at a speed and leeway (rad, drifting to port), heeled (rad, to starboard as the
 * state's roll) and trimmed (rad, bow down). The drift is to port, so leeward is port: a hull heeled to leeward, as a
 * boat sails and as a tank tows her, takes a negative heel; a positive heel with a positive leeway is heeled to
 * windward.
 */
export const towedAt = (speed: number, leeway: number, heel: number, height: number, pitch = 0): CaptiveMotion => ({
  velocity: [speed * cos(leeway), speed * sin(leeway), 0],
  rates: [0, 0, 0],
  roll: heel,
  pitch,
  height,
})

/** A single captive step: the forces the water at rest puts on a hull held at an attitude, before anything moves. */
export const holdAt = (hull: PreparedHull, environment: EnvironmentQuery, motion: CaptiveMotion): Float64Array => {
  const state = createHullState(hull, { position: [0, 0, motion.height], roll: motion.roll, pitch: motion.pitch })
  const readout = new Float64Array(READOUT_LENGTH)
  towHull(
    hull,
    state,
    motion,
    { controls: { rudder: 0 }, wrench: NO_WRENCH, environment, tick: 0, dt: 1 / 240 },
    readout,
  )
  return readout
}

// The bisections' brackets about the design attitude and their step counts, which leave an error far below a
// millimetre and a hundredth of a degree.
const HEIGHT_BRACKET = 0.6
const TRIM_BRACKET = 6 * DEGREE
const BISECTIONS = 40

export interface Floating {
  /** m, the centre of gravity's height. */
  readonly height: number
  /** rad, bow down. */
  readonly pitch: number
  /** The water's forces at that attitude. */
  readonly readout: Float64Array
}

/**
 * A hull held at a heel and left to find its own height and trim, as a free-trim righting arm is computed: the height
 * where buoyancy bears the weight, inside a search for the trim where the water's pitch moment is zero.
 */
export const freeFloating = (hull: PreparedHull, environment: EnvironmentQuery, heel: number): Floating => {
  const { mass, centreOfGravity } = hull.lines
  const weight = mass * environment.constants.gravity
  const at = (pitch: number): Floating => {
    let low = centreOfGravity[1] - HEIGHT_BRACKET
    let high = centreOfGravity[1] + HEIGHT_BRACKET
    for (let k = 0; k < BISECTIONS; k += 1) {
      const height = 0.5 * (low + high)
      if ((holdAt(hull, environment, towedAt(0, 0, heel, height, pitch))[READOUT.buoyancy] ?? 0) > weight) low = height
      else high = height
    }
    const height = 0.5 * (low + high)
    return { height, pitch, readout: holdAt(hull, environment, towedAt(0, 0, heel, height, pitch)) }
  }
  let bowUp = -TRIM_BRACKET
  let bowDown = TRIM_BRACKET
  for (let k = 0; k < BISECTIONS; k += 1) {
    const pitch = 0.5 * (bowUp + bowDown)
    // A bow-down moment at this trim means the boat floats further bow down.
    if ((at(pitch).readout[READOUT.pitchMoment] ?? 0) > 0) bowUp = pitch
    else bowDown = pitch
  }
  return at(0.5 * (bowUp + bowDown))
}

export interface RunSetting {
  readonly environment: EnvironmentQuery
  readonly seconds: number
  /** The rudder angle at time t since the run began; zero when absent. */
  readonly rudder?: (t: number) => number
  /** The wrench at time t; none when absent. */
  readonly wrench?: (t: number, state: Float64Array) => Wrench
  /** Called after every step with the time since the run began. */
  readonly each?: (t: number, state: Float64Array, readout: Float64Array) => void
  readonly substeps?: number
  /** The tick the run starts in, so a run that continues another reads the sea where that one left it. */
  readonly firstTick?: number
}

/** Steps a free hull; throws as soon as the state stops being finite, so a blow-up fails the benchmark. */
export const freeRun = (hull: PreparedHull, state: Float64Array, setting: RunSetting): void => {
  const substeps = setting.substeps ?? SUBSTEPS
  const dt = 1 / (TICKS_PER_SECOND * substeps)
  const steps = round(setting.seconds / dt)
  const readout = new Float64Array(READOUT_LENGTH)
  const firstTick = setting.firstTick ?? 0
  for (let i = 0; i < steps; i += 1) {
    const t = i * dt
    const input = {
      controls: { rudder: setting.rudder?.(t) ?? 0 },
      wrench: setting.wrench?.(t, state) ?? NO_WRENCH,
      environment: setting.environment,
      tick: firstTick + floor(i / substeps),
      dt,
    }
    stepHull(hull, state, input, readout)
    if (!state.every(Number.isFinite))
      throw new Error(`the hull's state stopped being finite ${String(t)} s into a run`)
    setting.each?.(t + dt, state, readout)
  }
}

/** s a hull released at rest is left to settle before a run that needs it at equilibrium. */
const SETTLE_SECONDS = 15

/** A hull at rest at its own equilibrium: released at the design attitude and left to settle. */
export const atRest = (hull: PreparedHull, environment: EnvironmentQuery): Float64Array => {
  const state = createHullState(hull)
  freeRun(hull, state, { environment, seconds: SETTLE_SECONDS })
  return state
}

export interface Decay {
  /** s. */
  readonly period: number
  /** Share of critical damping. */
  readonly damping: number
}

/**
 * The period and damping of a free decay about `mean` from its first half cycle: the release `displacement` at time 0
 * and the first extreme of the other sign, half a period later, whose ratio is exp(pi zeta / sqrt(1 - zeta^2)). The
 * first half cycle is what a decay test reads before the modes it couples to (heave to pitch) beat against it.
 */
export const decayOf = (
  times: readonly number[],
  values: readonly number[],
  mean: number,
  displacement: number,
): Decay => {
  for (let i = 1; i < values.length - 1; i += 1) {
    const x = (values[i] ?? 0) - mean
    const deeper = abs(x) > abs((values[i - 1] ?? 0) - mean) && abs(x) >= abs((values[i + 1] ?? 0) - mean)
    if (x * displacement < 0 && deeper) {
      const delta = log(abs(displacement / x))
      return { period: 2 * (times[i] ?? 0), damping: delta / sqrt(PI * PI + delta * delta) }
    }
  }
  throw new Error('the decay never swung past its mean')
}

/**
 * m^2, the immersed profile: the area of the hull, keel and rudder below the design waterline seen from the side, from
 * each prepared section's deepest point upright at the datum waterline.
 */
export const profileArea = (hull: PreparedHull): number => {
  const { sections } = hull
  const n = sections.stationCount
  const out = new Float64Array(n * SECTION_STRIDE)
  sections.sample(new Float64Array(n), new Float64Array(n), out)
  let area = 0
  for (let i = 1; i < n; i += 1) {
    const depth = (out[i * SECTION_STRIDE + SECTION.depth] ?? 0) + (out[(i - 1) * SECTION_STRIDE + SECTION.depth] ?? 0)
    area += 0.5 * depth * sections.spacing
  }
  return area
}

/** N, the water's sideways force on the whole hull, keel and rudder, to port in the levelled axes. */
export const sideOf = (readout: Float64Array): number =>
  (readout[READOUT.hullSide] ?? 0) + (readout[READOUT.rudderSide] ?? 0)

/** N, the water's whole force along the hull, ahead: the slices' surge less friction and wave-making drag. */
export const surgeOf = (readout: Float64Array): number =>
  (readout[READOUT.sliceSurge] ?? 0) - (readout[READOUT.friction] ?? 0) - (readout[READOUT.waveDrag] ?? 0)

export interface TrackForces {
  /** N, horizontal and square to the track, against the drift. */
  readonly side: number
  /** N, along the track, against the motion. */
  readonly drag: number
}

/**
 * The water's horizontal force in the track's axes, for a hull drifting to port at `leeway` rad (as `towedAt` tows
 * her); the side force is to starboard, against that drift.
 */
export const trackForces = (readout: Float64Array, leeway: number): TrackForces => {
  const x = surgeOf(readout)
  const y = sideOf(readout)
  return { side: -(y * cos(leeway) - x * sin(leeway)), drag: -(x * cos(leeway) + y * sin(leeway)) }
}
