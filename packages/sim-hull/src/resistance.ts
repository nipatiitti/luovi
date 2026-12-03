import type { WaveDragTable } from '@luovi/core'
import { abs, log10, max, sign, sqrt } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'

/**
 * The friction line is a turbulent-flow law; below this Reynolds number (a boat barely moving) it is held at its value
 * there, as the reference model held it, so a hull at rest has a finite line and zero friction.
 */
const LOWEST_REYNOLDS = 1e5

/**
 * Skin friction by the ITTC-57 line on the wetted surface the sampled sections give (so heel and immersed overhangs
 * change it), N, a drag opposing u. The Reynolds number is formed on the design waterline's length, the wave drag
 * table's.
 */
export const friction = (u: number, wetted: number, length: number, density: number, viscosity: number): number => {
  const reynolds = max(LOWEST_REYNOLDS, (abs(u) * length) / viscosity)
  const line = log10(reynolds) - hullLaw.frictionLineOffset.value
  const cf = hullLaw.frictionLineCoefficient.value / (line * line)
  return 0.5 * density * wetted * cf * u * abs(u)
}

/** The table's drag over weight at Froude number fn: rising as fn^4 below the first point, held beyond the last. */
const dragOverWeight = (table: WaveDragTable, fn: number): number => {
  const { froude, dragOverWeight: values } = table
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

/**
 * Wave-making drag from the hull block's table, N, a drag opposing u (ADR 0014, provisional): the table holds drag over
 * the weight of the design load's rigid mass, without the weight its rig carries, so it is the ratio times the weight
 * of this load's rigid mass, the mass the law turns (ADR 0016).
 */
export const waveDrag = (u: number, table: WaveDragTable, mass: number, gravity: number): number =>
  sign(u) * mass * gravity * dragOverWeight(table, abs(u) / sqrt(gravity * table.length))
