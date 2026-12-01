import {
  buildRig,
  createRigStepper,
  parseRig,
  type RigDefinitionInput,
  type RigLoads,
  type RigMotion,
  type RigStepper,
} from '@luovi/sim-world'
import { cos, sin, sqrt } from '@luovi/core/math'

// What every rig benchmark does: build a rig from a definition, hold its hull still or move it, blow a uniform wind
// over it and read the mean load on the hull once it has settled. The world does not step rigs yet (#56), so this
// stands where harness.load and harness.step will.

/** kg/m^3 and m/s^2: the standard atmosphere and standard gravity the world's environment constants also carry. */
export const AIR_DENSITY = 1.225
const GRAVITY = 9.80665
const TICK = 1 / 60
/** Substeps per tick, the scenario default (settings.rigSubsteps). */
const SUBSTEPS = 16

export type Triple = readonly [number, number, number]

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

export const startRig = (definition: RigDefinitionInput, rows: number, mirrorHeight: number): RigBench => {
  const parsed = parseRig(definition)
  const rig = buildRig(parsed, { rows, airDensity: AIR_DENSITY, gravity: GRAVITY, mirrorHeight })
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
    rates: parsed.controls.map((control) => control.rate.value),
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

/**
 * Steps the rig for `seconds` in a wind of velocity `wind` (world frame, m/s, the same everywhere) and returns the mean
 * load over the second half, in the body frame. The hull moves at the velocity and turning rate bench.motion holds.
 */
export const run = (bench: RigBench, wind: Triple, seconds: number): MeanLoad => {
  const sampler = (_points: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < out.length; i += 3) {
      out[i] = wind[0]
      out[i + 1] = wind[1]
      out[i + 2] = wind[2]
    }
  }
  const ticks = Math.round(seconds / TICK)
  const from = Math.floor(ticks / 2)
  const sum = [0, 0, 0, 0, 0, 0]
  let squares = 0
  for (let tick = 0; tick < ticks; tick += 1) {
    for (let c = 0; c < bench.controls.length; c += 1) {
      const gap = (bench.target[c] ?? 0) - (bench.controls[c] ?? 0)
      const reach = (bench.rates[c] ?? 0) * TICK
      bench.controls[c] = (bench.controls[c] ?? 0) + Math.max(-reach, Math.min(reach, gap))
    }
    bench.stepper.step(bench.state, bench.controls, bench.motion, sampler, TICK, SUBSTEPS, bench.loads)
    advance(bench.motion)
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
