import { type HullBlock, type RigDefinition, SettingsSchema, type Vec3 } from '@luovi/core'
import { abs, cos, max, min, sin } from '@luovi/core/math'
import { buildRig } from '@luovi/sim-world'
import { hydrostatics } from './hydrostatics.ts'

// The design flotation (ADR 0016): where a ship's design load floats upright at rest, the waterline her wave drag table
// is cut at. The load is the load condition's rigid body and the weight the rig carries for the sail sets bent on: what
// the rig moves loads the hull through the rig's force at load (ADR 0015), so a load condition leaves it out, but it is
// aboard and the hull floats it.

/** A mass and its centre, body frame: kg and m. */
export interface Weight {
  readonly mass: number
  readonly centre: Vec3
}

/** The design flotation: the water surface stands at body z `z` + x tan(`trim`), trim in radians, positive bow down. */
export interface Flotation {
  readonly z: number
  readonly trim: number
}

/** The sum of weights about their common centre. */
export const combine = (weights: readonly Weight[]): Weight => {
  const mass = weights.reduce((sum, weight) => sum + weight.mass, 0)
  const moment = (k: 0 | 1 | 2): number =>
    weights.reduce((sum, weight) => sum + weight.mass * weight.centre[k], 0) / mass
  return { mass, centre: [moment(0), moment(1), moment(2)] }
}

/**
 * The weight a composed rig carries, as sim-rig lumps it on its nodes (boom, cloth, edges, free corners), at its rest
 * pose. The cloth's weight is spread over the scenario's default count of strips, which places it to within a strip's
 * height and does not change its total for a sail cut at those strips' fractions. The air density only sets the mass
 * that resists acceleration, not the weight.
 */
export const rigWeight = (rig: RigDefinition, deckHeight: number, gravity: number, airDensity: number): Weight => {
  const built = buildRig(rig, {
    rows: SettingsSchema.entries.sailStrips.default,
    airDensity,
    gravity,
    mirrorHeight: deckHeight,
  })
  const pointAt = (point: number, k: number): number =>
    point < built.hullCount
      ? (built.hullBody[3 * point + k] ?? 0)
      : (built.particleBody[3 * (point - built.hullCount) + k] ?? 0)
  const nodeAt = (node: number): Vec3 => {
    const at: [number, number, number] = [0, 0, 0]
    for (let term = built.termOffset[node] ?? 0; term < (built.termOffset[node + 1] ?? 0); term += 1) {
      const point = built.termPoint[term] ?? 0
      const weight = built.termWeightAtRest[term] ?? 0
      for (let k = 0; k < 3; k += 1) at[k] = (at[k] ?? 0) + weight * pointAt(point, k)
    }
    return at
  }
  const parts = Array.from(built.weightMass, (mass, i) => ({ mass, centre: nodeAt(built.weightNode[i] ?? 0) }))
  return parts.length === 0 ? { mass: 0, centre: [0, 0, 0] } : combine(parts)
}

/** m: the sinkage step of the Jacobian's differences, far below any change in the waterplane over it. */
const SINKAGE_STEP = 1e-6
/** rad: the trim step of the Jacobian's differences. */
const TRIM_STEP = 1e-6
/** Halvings of the bracket from the keel to the top of the side for the level start: to about 4 micrometres. */
const LEVEL_HALVINGS = 20
/** m and rad: Newton stops when a step moves the waterline by less than this. */
const CONVERGED = 1e-10
/** Newton converges in four to six steps from the level start; more means the load cannot float upright. */
const MOST_STEPS = 30
/** m and rad: the largest Newton step, so a poor first Jacobian cannot throw the waterline off the hull. */
const LARGEST_STEP = 0.1

/**
 * The upright flotation at which the hull block (canoe body and blades) displaces the weight's mass in water of the
 * given density with the centre of buoyancy on the true vertical through the weight's centre. Starts from the level
 * waterline that floats the mass and solves sinkage and trim together by Newton's method. Throws when the hull cannot
 * float the weight.
 */
export const floatUpright = (
  hull: Pick<HullBlock, 'stations' | 'blades'>,
  weight: Weight,
  density: number,
): Flotation => {
  // The residuals: the displaced volume's excess over the weight's, m^3, and the centre of gravity's distance from the
  // vertical through the centre of buoyancy, m. The true vertical in the body frame is (-sin trim, cos trim) in (x, z).
  const residual = (waterline: Flotation): readonly [number, number] => {
    const afloat = hydrostatics(hull, waterline, density)
    const dx = weight.centre[0] - afloat.centreOfBuoyancy[0]
    const dz = weight.centre[2] - afloat.centreOfBuoyancy[2]
    return [(afloat.displacement - weight.mass) / density, dx * cos(waterline.trim) + dz * sin(waterline.trim)]
  }

  const heights = [
    ...hull.stations.flatMap((station) => station.outline.map((point) => point[1])),
    ...hull.blades.flatMap((blade) => blade.lowerEdge.map((point) => point[1])),
  ]
  let low = min(...heights)
  let high = max(...heights)
  const level = (z: number): number => hydrostatics(hull, { z }, density).displacement - weight.mass
  if (!(level(high) > 0)) {
    throw new RangeError(`The hull cannot float ${String(weight.mass)} kg: it sinks past the top of its side`)
  }
  for (let i = 0; i < LEVEL_HALVINGS; i += 1) {
    const mid = (low + high) / 2
    if (level(mid) > 0) high = mid
    else low = mid
  }

  let at: Flotation = { z: (low + high) / 2, trim: 0 }
  for (let step = 0; step < MOST_STEPS; step += 1) {
    const [f0, g0] = residual(at)
    const [f1, g1] = residual({ z: at.z + SINKAGE_STEP, trim: at.trim })
    const [f2, g2] = residual({ z: at.z, trim: at.trim + TRIM_STEP })
    const a = (f1 - f0) / SINKAGE_STEP
    const b = (f2 - f0) / TRIM_STEP
    const c = (g1 - g0) / SINKAGE_STEP
    const d = (g2 - g0) / TRIM_STEP
    const determinant = a * d - b * c
    const clamp = (value: number): number => max(-LARGEST_STEP, min(LARGEST_STEP, value))
    const dz = clamp(-(d * f0 - b * g0) / determinant)
    const dTrim = clamp(-(a * g0 - c * f0) / determinant)
    at = { z: at.z + dz, trim: at.trim + dTrim }
    if (abs(dz) < CONVERGED && abs(dTrim) < CONVERGED) return at
  }
  throw new RangeError(`The hull did not settle upright under ${String(weight.mass)} kg in ${String(MOST_STEPS)} steps`)
}
