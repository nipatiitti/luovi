import { type RigDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { cos, sin, sqrt } from '@luovi/core/math'
import {
  buildRig,
  createRigStepper,
  type EnvironmentQuery,
  type RigLoads,
  type RigMotion,
  type RigStepper,
} from '@luovi/sim-world'
import type { Harness } from '../../harness/types.ts'
import { defaultConstants } from '../hull-rigs.ts'

// The rig benchmarks' wind tunnel: a rig built from a definition and held on a hull that stands still or moves as the
// benchmark prescribes, in a wind that is the same everywhere, its mean load on the hull read once it has settled. The
// air's density and gravity are the world's own constants and the step is the world's tick.

const TICK = 1 / TICKS_PER_SECOND
/** Substeps per tick, the scenario default (settings.rigSubsteps). */
const SUBSTEPS = 16

export type Triple = readonly [number, number, number]

/** The tunnel's air and gravity: what sim-world applies to a scenario that names none. */
export type TunnelConstants = Pick<EnvironmentQuery['constants'], 'airDensity' | 'gravity'>

export const tunnelConstants = (harness: Harness): TunnelConstants => {
  const { airDensity, gravity } = defaultConstants(harness)
  return { airDensity, gravity }
}

export interface RigBench {
  readonly stepper: RigStepper
  readonly state: Float64Array
  readonly controls: Float64Array
  /** Where each control is being slewed to, at the definition's rate. */
  readonly target: Float64Array
  readonly rates: readonly number[]
  readonly motion: RigMotion
  readonly loads: RigLoads
}

/**
 * Builds the rig with `rows` strips a sail and the deck at `mirrorHeight` (m, body z), and sets it at rest on an
 * upright hull standing at the origin.
 */
export const startRig = (
  definition: RigDefinition,
  constants: TunnelConstants,
  rows: number,
  mirrorHeight: number,
): RigBench => {
  const rig = buildRig(definition, { rows, airDensity: constants.airDensity, gravity: constants.gravity, mirrorHeight })
  const stepper = createRigStepper(rig)
  const state = new Float64Array(rig.stateLength)
  const motion: RigMotion = {
    position: new Float64Array(3),
    rotation: Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    velocity: new Float64Array(3),
    angularVelocity: new Float64Array(3),
  }
  stepper.writeRestState(state, motion)
  return {
    stepper,
    state,
    controls: Float64Array.from(rig.controlRest),
    target: Float64Array.from(rig.controlRest),
    rates: definition.controls.map((control) => control.rate.value),
    motion,
    loads: { force: new Float64Array(3), moment: new Float64Array(3) },
  }
}

export const setControl = (bench: RigBench, id: string, value: number): void => {
  const index = bench.stepper.rig.controlIds.indexOf(id)
  if (index < 0) throw new Error(`The rig has no control ${id}`)
  bench.target[index] = value
}

export interface MeanLoad {
  readonly force: Triple
  readonly moment: Triple
  /** Root mean square of the force's departure from its mean, N. */
  readonly spread: number
}

/** Carries the hull's pose on by one tick at the velocity and turning rate it holds, as the hull model will. */
const advance = (motion: RigMotion): void => {
  for (let k = 0; k < 3; k += 1) motion.position[k] = (motion.position[k] ?? 0) + (motion.velocity[k] ?? 0) * TICK
  const wx = motion.angularVelocity[0] ?? 0
  const wy = motion.angularVelocity[1] ?? 0
  const wz = motion.angularVelocity[2] ?? 0
  const rate = sqrt(wx * wx + wy * wy + wz * wz)
  if (!(rate > 0)) return
  const c = cos(rate * TICK)
  const s = sin(rate * TICK)
  const kx = wx / rate
  const ky = wy / rate
  const kz = wz / rate
  // Rodrigues' rotation of each body axis (a column of the matrix) about the unit axis k.
  for (let column = 0; column < 3; column += 1) {
    const ax = motion.rotation[column] ?? 0
    const ay = motion.rotation[3 + column] ?? 0
    const az = motion.rotation[6 + column] ?? 0
    const along = (kx * ax + ky * ay + kz * az) * (1 - c)
    motion.rotation[column] = ax * c + (ky * az - kz * ay) * s + kx * along
    motion.rotation[3 + column] = ay * c + (kz * ax - kx * az) * s + ky * along
    motion.rotation[6 + column] = az * c + (kx * ay - ky * ax) * s + kz * along
  }
}

/** Moves every control one tick toward its target at its rate, as the world slews controls (ADR 0003). */
const slew = (bench: RigBench): void => {
  for (let c = 0; c < bench.controls.length; c += 1) {
    const gap = (bench.target[c] ?? 0) - (bench.controls[c] ?? 0)
    const reach = (bench.rates[c] ?? 0) * TICK
    bench.controls[c] = (bench.controls[c] ?? 0) + Math.max(-reach, Math.min(reach, gap))
  }
}

/** A wind sampler that blows `wind` (world frame, m/s) at every point. */
const uniform =
  (wind: Triple) =>
  (_points: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < out.length; i += 3) {
      out[i] = wind[0]
      out[i + 1] = wind[1]
      out[i + 2] = wind[2]
    }
  }

/** Steps the rig `ticks` ticks in a wind of velocity `wind`, the hull moving as bench.motion holds. */
export const stepTicks = (bench: RigBench, wind: Triple, ticks: number): void => {
  const sampler = uniform(wind)
  for (let tick = 0; tick < ticks; tick += 1) {
    slew(bench)
    bench.stepper.step(bench.state, bench.controls, bench.motion, sampler, TICK, SUBSTEPS, bench.loads)
    advance(bench.motion)
  }
}

/**
 * Steps the rig for `seconds` in a wind of velocity `wind` (world frame, m/s, the same everywhere) and returns the mean
 * load over the second half, in the body frame. The hull moves at the velocity and turning rate bench.motion holds.
 */
export const run = (bench: RigBench, wind: Triple, seconds: number): MeanLoad => {
  const ticks = Math.round(seconds / TICK)
  const from = Math.floor(ticks / 2)
  const sum = [0, 0, 0, 0, 0, 0]
  let squares = 0
  for (let tick = 0; tick < ticks; tick += 1) {
    stepTicks(bench, wind, 1)
    if (tick < from) continue
    for (let k = 0; k < 3; k += 1) {
      const force = bench.loads.force[k] ?? 0
      sum[k] = (sum[k] ?? 0) + force
      sum[3 + k] = (sum[3 + k] ?? 0) + (bench.loads.moment[k] ?? 0)
      squares += force * force
    }
  }
  const count = ticks - from
  const mean = sum.map((value) => value / count)
  const meanSquare = (mean[0] ?? 0) * (mean[0] ?? 0) + (mean[1] ?? 0) * (mean[1] ?? 0) + (mean[2] ?? 0) * (mean[2] ?? 0)
  return {
    force: [mean[0] ?? 0, mean[1] ?? 0, mean[2] ?? 0],
    moment: [mean[3] ?? 0, mean[4] ?? 0, mean[5] ?? 0],
    spread: sqrt(Math.max(0, squares / count - meanSquare)),
  }
}
