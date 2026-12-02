import type { EnvironmentQuery } from '@luovi/core'
import { abs, cos, max, min, sin, tan } from '@luovi/core/math'
import { buoyancy } from './buoyancy.ts'
import { placeSections, STILL_WATER, toLevelled } from './kinematics.ts'
import { solveInPlace } from './linearSolve.ts'
import type { Floating } from './prepared.ts'
import { BODY, BODY_LENGTH, type RestAttitude, type Weight } from './types.ts'
import { resetSums } from './workspace.ts'

// Where a load floats at rest (GLOSSARY: Rest attitude): buoyancy against weight from the law's own section tables, so
// a hull started there is in the equilibrium its own step keeps, solved rather than released and left to settle. The
// one flotation solve: the world floats a ship's load with her rig's weight on it, and the bake floats her design load
// so to cut the wave drag table at its waterline (ADR 0016).

/** The water's properties the rest attitude depends on. */
export type RestWater = Pick<EnvironmentQuery['constants'], 'waterDensity' | 'gravity'>

/** What a rest attitude floats besides the hull's rigid body, and how it holds the hull. */
export interface RestOptions {
  /**
   * A weight the hull carries that is not its rigid body's, at its centre in the body frame: the weight the rig
   * carries (ADR 0015), which loads the hull through the rig's force. None when absent.
   */
  readonly outside?: Weight
  /** rad, to starboard: the hull is held at this heel and floats free in sinkage and trim only, as a righting arm is computed. */
  readonly heel?: number
}

/** Halvings of the height bracket before Newton's method: from the hull's whole depth to well under a micrometre. */
const HEIGHT_HALVINGS = 40
/** m and rad: the central differences of the Jacobian, far inside a table cell (levels 0.08 m and heels 10 degrees apart). */
const HEIGHT_STEP = 1e-6
const ANGLE_STEP = 1e-6
/** m and rad: Newton stops when a step moves the attitude by less than this. */
const CONVERGED = 1e-10
/** Newton settles in a few steps from the bracketed height; more means the load cannot float at rest. */
const MOST_STEPS = 40
/** m and rad: the largest Newton step, so a poor first Jacobian cannot throw the hull out of the water. */
const LARGEST_HEIGHT_STEP = 0.1
const LARGEST_ANGLE_STEP = 0.05

const NO_WEIGHT: Weight = { mass: 0, centre: [0, 0, 0] }

/**
 * The force and moments the still water puts on the hull held at an attitude, less its weights: N up, and N m about
 * the centre of gravity to starboard and bow down. The rigid body's weight acts at that centre, so it has no moment
 * there; the outside weight's lever is its centre's offset from it, turned to levelled axes as a datum point's is.
 */
const imbalance = (
  hull: Floating,
  water: RestWater,
  outside: Weight,
  attitude: RestAttitude,
  state: Float64Array,
  out: Float64Array,
): void => {
  state.fill(0)
  state[BODY.z] = attitude.height
  state[BODY.roll] = attitude.roll
  state[BODY.pitch] = attitude.pitch
  const { sums, accelX, accelY, accelZ, offset } = hull.workspace
  resetSums(sums)
  placeSections(hull, state, STILL_WATER, 0)
  // Still water does not accelerate.
  accelX.fill(0)
  accelY.fill(0)
  accelZ.fill(0)
  buoyancy(hull, attitude.pitch, water.waterDensity, water.gravity)
  const [xG, yG, zG] = hull.load.centre
  const [xO, yO, zO] = outside.centre
  const sr = sin(attitude.roll)
  const cr = cos(attitude.roll)
  const sp = sin(attitude.pitch)
  const cp = cos(attitude.pitch)
  toLevelled(xO - xG, yO - yG, zO - zG, sr, cr, sp, cp, offset)
  const weight = outside.mass * water.gravity
  out[0] = sums.buoyancyZ - (hull.load.mass + outside.mass) * water.gravity
  out[1] = sums.buoyancyRoll - (offset[1] ?? 0) * weight
  out[2] = sums.buoyancyPitch + (offset[0] ?? 0) * weight
}

/**
 * The rest attitude of a hull in still water: the rigid body's centre of gravity's height, the heel and the trim at
 * which the immersed sections bear the rigid body's weight and the outside weight with no moment about that centre. A
 * symmetric load floats upright; a centre off the centreplane heels the hull until the buoyancy's lever cancels it.
 *
 * The height is bracketed first with the hull level, then sinkage, trim and heel are solved together by Newton's
 * method on central differences, which also step cleanly across the tables' rows. Throws when the hull cannot float
 * the load.
 */
export const restAttitude = (hull: Floating, water: RestWater, options: RestOptions = {}): RestAttitude => {
  const { load, sections } = hull
  const outside = options.outside ?? NO_WEIGHT
  const zG = load.centre[2]
  const state = new Float64Array(BODY_LENGTH)
  const residual = new Float64Array(3)
  const free = options.heel === undefined
  const unknowns = free ? 3 : 2

  // The bracket: from every point of the hull under the water to every point above it, whatever the trim.
  const length = (sections.x[0] ?? 0) - (sections.x[sections.stationCount - 1] ?? 0)
  let low = zG - sections.highest - length
  let high = zG - sections.lowest + length
  const roll0 = options.heel ?? 0
  const at = (height: number, roll: number, pitch: number): RestAttitude => ({ height, roll, pitch })
  const sinks = (height: number): boolean => {
    imbalance(hull, water, outside, at(height, roll0, 0), state, residual)
    return (residual[0] ?? 0) < 0
  }
  const total = load.mass + outside.mass
  if (sinks(low)) {
    throw new RangeError(`restAttitude: the hull cannot float ${String(total)} kg, it sinks past its top`)
  }
  for (let i = 0; i < HEIGHT_HALVINGS; i += 1) {
    const mid = 0.5 * (low + high)
    if (sinks(mid)) high = mid
    else low = mid
  }

  let attitude = at(0.5 * (low + high), roll0, 0)
  // Unknowns in the order height, pitch, roll; equations force, pitch moment, roll moment.
  const jacobian = new Float64Array(unknowns * unknowns)
  const step = new Float64Array(unknowns)
  const plus = new Float64Array(3)
  const minus = new Float64Array(3)
  const shifted = (k: number, by: number): RestAttitude =>
    k === 0
      ? at(attitude.height + by, attitude.roll, attitude.pitch)
      : k === 1
        ? at(attitude.height, attitude.roll, attitude.pitch + by)
        : at(attitude.height, attitude.roll + by, attitude.pitch)
  const equation = (values: Float64Array, row: number): number => values[row === 0 ? 0 : row === 1 ? 2 : 1] ?? 0
  for (let iteration = 0; iteration < MOST_STEPS; iteration += 1) {
    imbalance(hull, water, outside, attitude, state, residual)
    for (let k = 0; k < unknowns; k += 1) {
      const h = k === 0 ? HEIGHT_STEP : ANGLE_STEP
      imbalance(hull, water, outside, shifted(k, h), state, plus)
      imbalance(hull, water, outside, shifted(k, -h), state, minus)
      for (let row = 0; row < unknowns; row += 1) {
        jacobian[row * unknowns + k] = (equation(plus, row) - equation(minus, row)) / (2 * h)
      }
    }
    for (let row = 0; row < unknowns; row += 1) step[row] = -equation(residual, row)
    solveInPlace(jacobian, step, unknowns)
    const clamp = (value: number, limit: number): number => max(-limit, min(limit, value))
    const dHeight = clamp(step[0] ?? 0, LARGEST_HEIGHT_STEP)
    const dPitch = clamp(step[1] ?? 0, LARGEST_ANGLE_STEP)
    const dRoll = free ? clamp(step[2] ?? 0, LARGEST_ANGLE_STEP) : 0
    attitude = at(attitude.height + dHeight, attitude.roll + dRoll, attitude.pitch + dPitch)
    if (abs(dHeight) < CONVERGED && abs(dPitch) < CONVERGED && abs(dRoll) < CONVERGED) return attitude
  }
  throw new RangeError(
    `restAttitude: the hull did not come to rest under ${String(total)} kg in ${String(MOST_STEPS)} steps`,
  )
}

/**
 * An upright waterline in the body frame, as the bake's flotation and the wave drag table record one: the surface's body
 * z at x 0 (m) and its trim (rad, bow down).
 */
export interface Waterline {
  readonly z: number
  readonly trim: number
}

/** The waterline of an upright attitude of this hull's rigid body. */
export const waterlineOf = (hull: Floating, attitude: RestAttitude): Waterline => {
  const [xG, , zG] = hull.load.centre
  return { z: zG - attitude.height / cos(attitude.pitch) - xG * tan(attitude.pitch), trim: attitude.pitch }
}

/** The upright attitude at which this hull's rigid body floats on a waterline: the inverse of waterlineOf. */
export const attitudeOf = (hull: Floating, waterline: Waterline): RestAttitude => {
  const [xG, , zG] = hull.load.centre
  const { z, trim } = waterline
  return { height: (zG - z - xG * tan(trim)) * cos(trim), roll: 0, pitch: trim }
}
