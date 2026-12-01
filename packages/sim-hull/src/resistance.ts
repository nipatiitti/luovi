import { abs, log10, max, sign, sqrt } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import type { WaveDragCurve } from './types.ts'

/**
 * The friction line is a turbulent-flow law; below this Reynolds number (a boat barely moving) it is held at its value
 * there, as the reference model held it, so a hull at rest has a finite line and zero friction.
 */
const LOWEST_REYNOLDS = 1e5

/**
 * Skin friction by the ITTC-57 line on the wetted surface the sampled sections give (so heel and immersed overhangs
 * change it), N, a drag opposing u. The Reynolds number is formed on the boat's wave-drag length.
 */
export const friction = (u: number, wetted: number, length: number, density: number, viscosity: number): number => {
  const reynolds = max(LOWEST_REYNOLDS, (abs(u) * length) / viscosity)
  const line = log10(reynolds) - hullLaw.frictionLineOffset.value
  const cf = hullLaw.frictionLineCoefficient.value / (line * line)
  return 0.5 * density * wetted * cf * u * abs(u)
}

/** The curve's drag over weight at Froude number fn: rising as fn^4 below the first point, held beyond the last. */
const dragOverWeight = (curve: WaveDragCurve, fn: number): number => {
  const { froude, dragOverWeight: values } = curve
  const first = froude[0] ?? 0
  const firstValue = max(0, values[0] ?? 0)
  if (fn <= first) {
    const r = first > 0 ? fn / first : 0
    return firstValue * r * r * r * r
  }
  for (let k = 1; k < froude.length; k += 1) {
    const f1 = froude[k] ?? 0
    if (fn <= f1) {
      const f0 = froude[k - 1] ?? 0
      const v0 = max(0, values[k - 1] ?? 0)
      return v0 + ((max(0, values[k] ?? 0) - v0) * (fn - f0)) / (f1 - f0)
    }
  }
  return max(0, values[values.length - 1] ?? 0)
}

/** Wave-making drag from the boat's curve, N, a drag opposing u (ADR 0014: a precomputed curve, provisional). */
export const waveDrag = (u: number, curve: WaveDragCurve, mass: number, gravity: number): number =>
  sign(u) * mass * gravity * dragOverWeight(curve, abs(u) / sqrt(gravity * curve.length))
