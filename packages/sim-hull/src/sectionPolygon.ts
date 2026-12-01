import { cos, max, min, sin, sqrt } from '@luovi/core/math'
import type { SectionPoint } from './types.ts'

// A section as polygons in flat [y0, z0, y1, z1, ...] arrays. A half outline runs from the keel on the centreplane to
// the deck edge with y >= 0; the closed outline is it mirrored, counter-clockwise in (y, z), closed across the deck.

/** Resamples an authored half outline to count points evenly spaced along its girth, so stations can be blended point by point. */
export const resampleHalf = (outline: readonly SectionPoint[], count: number): Float64Array => {
  const out = new Float64Array(2 * count)
  const first = outline[0]
  if (first === undefined) return out
  const along = [0]
  for (let k = 1; k < outline.length; k += 1) {
    const [y0, z0] = outline[k - 1] ?? first
    const [y1, z1] = outline[k] ?? first
    along.push((along[k - 1] ?? 0) + sqrt((y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0)))
  }
  const girth = along[along.length - 1] ?? 0
  let k = 1
  for (let m = 0; m < count; m += 1) {
    const s = count > 1 ? (girth * m) / (count - 1) : 0
    while (k < outline.length - 1 && (along[k] ?? 0) < s) k += 1
    const [y0, z0] = outline[k - 1] ?? first
    const [y1, z1] = outline[k] ?? first
    const s0 = along[k - 1] ?? 0
    const span = (along[k] ?? 0) - s0
    const f = span > 0 ? min(1, max(0, (s - s0) / span)) : 0
    out[2 * m] = y0 + (y1 - y0) * f
    out[2 * m + 1] = z0 + (z1 - z0) * f
  }
  return out
}

/**
 * The half outline with a centreplane blade of half thickness halfThickness down to tipZ: the canoe body's points
 * inboard of the blade's face give way to the face, from where it meets the canoe body down to the tip.
 */
export const withBlade = (half: Float64Array, tipZ: number, halfThickness: number): Float64Array => {
  const count = half.length / 2
  let k = 1
  while (k < count && (half[2 * k] ?? 0) < halfThickness) k += 1
  if (k >= count) {
    // The canoe body is narrower than the blade everywhere: the blade's slab rises to the deck edge.
    const topZ = half[half.length - 1] ?? 0
    return new Float64Array([0, tipZ, halfThickness, tipZ, halfThickness, topZ])
  }
  const y0 = half[2 * k - 2] ?? 0
  const z0 = half[2 * k - 1] ?? 0
  const y1 = half[2 * k] ?? 0
  const z1 = half[2 * k + 1] ?? 0
  const rootZ = y1 > y0 ? z0 + ((z1 - z0) * (halfThickness - y0)) / (y1 - y0) : z1
  const out = new Float64Array(6 + 2 * (count - k))
  out.set([0, tipZ, halfThickness, tipZ, halfThickness, rootZ])
  out.set(half.subarray(2 * k), 6)
  return out
}

/**
 * The closed counter-clockwise outline of a half outline, every y pushed out to at least minHalfThickness (0 keeps the
 * shape). The keel point appears on both sides, so a thickened keel becomes a flat of that width.
 */
export const closeOutline = (half: Float64Array, minHalfThickness: number): Float64Array => {
  const count = half.length / 2
  const out = new Float64Array(4 * count)
  for (let m = 0; m < count; m += 1) {
    const y = max(half[2 * m] ?? 0, minHalfThickness)
    const z = half[2 * m + 1] ?? 0
    const starboard = 2 * (count - 1 - m)
    out[starboard] = -y
    out[starboard + 1] = z
    out[2 * (count + m)] = y
    out[2 * (count + m) + 1] = z
  }
  return out
}

/**
 * The outline heeled by heel (rad, positive to starboard) about the datum point, into levelled axes: a turn about the
 * forward axis that lifts the port side.
 */
export const heelOutline = (outline: Float64Array, heel: number, out: Float64Array): void => {
  const s = sin(heel)
  const c = cos(heel)
  for (let k = 0; k + 1 < outline.length; k += 2) {
    const y = outline[k] ?? 0
    const z = outline[k + 1] ?? 0
    out[k] = y * c - z * s
    out[k + 1] = y * s + z * c
  }
}

/** The part of a closed outline under the surface z = level. */
export interface Immersed {
  /** m^2. */
  readonly area: number
  /** m, centroid of the immersed area, 0 when dry. */
  readonly centroidY: number
  readonly centroidZ: number
  /** m, total width of the water surface the outline cuts. */
  readonly breadth: number
  /** m, the deepest immersed point below the surface, 0 when dry. */
  readonly depth: number
  /** m, the immersed outline's length. */
  readonly girth: number
  /** The immersed runs of the outline in its own order, each from the surface down and back up to it. */
  readonly chains: readonly Float64Array[]
}

/** Below this an immersed area has no centroid worth the division. */
const SMALLEST_AREA = 1e-12

/**
 * Clips a closed counter-clockwise outline at the surface. Each immersed run is closed by the surface between its ends;
 * on a straight line the sum of those closures equals the true surface boundary whatever the pairing, so area and
 * centroid need no knowledge of which runs belong to one piece of water.
 */
export const immerse = (outline: Float64Array, level: number): Immersed => {
  const count = outline.length / 2
  let first = -1
  for (let k = 0; k < count; k += 1) {
    if ((outline[2 * k + 1] ?? 0) >= level) {
      first = k
      break
    }
  }
  const chains: Float64Array[] = []
  const crossings: number[] = []
  if (first < 0) {
    const whole = new Float64Array(outline.length + 2)
    whole.set(outline)
    whole[outline.length] = outline[0] ?? 0
    whole[outline.length + 1] = outline[1] ?? 0
    chains.push(whole)
  } else {
    let run: number[] = []
    for (let step = 0; step < count; step += 1) {
      const a = (first + step) % count
      const b = (a + 1) % count
      const ya = outline[2 * a] ?? 0
      const za = outline[2 * a + 1] ?? 0
      const yb = outline[2 * b] ?? 0
      const zb = outline[2 * b + 1] ?? 0
      const aBelow = za < level
      const bBelow = zb < level
      if (aBelow !== bBelow) {
        const yc = ya + ((yb - ya) * (level - za)) / (zb - za)
        crossings.push(yc)
        if (bBelow) {
          run = [yc, level, yb, zb]
        } else {
          run.push(yc, level)
          chains.push(new Float64Array(run))
          run = []
        }
      } else if (bBelow) {
        run.push(yb, zb)
      }
    }
  }

  let area2 = 0
  let momentY = 0
  let momentZ = 0
  let girth = 0
  let lowest = level
  for (const chain of chains) {
    const points = chain.length / 2
    for (let k = 0; k < points; k += 1) {
      const y0 = chain[2 * k] ?? 0
      const z0 = chain[2 * k + 1] ?? 0
      const next = (k + 1) % points
      const y1 = chain[2 * next] ?? 0
      const z1 = chain[2 * next + 1] ?? 0
      const cross = y0 * z1 - y1 * z0
      area2 += cross
      momentY += (y0 + y1) * cross
      momentZ += (z0 + z1) * cross
      if (next !== 0) girth += sqrt((y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0))
      if (z0 < lowest) lowest = z0
    }
  }
  const area = 0.5 * area2
  const wet = area > SMALLEST_AREA

  // Along the surface the outline is inside between the first and second crossing, the third and fourth, and so on.
  crossings.sort((p, q) => p - q)
  let breadth = 0
  for (let k = 0; k + 1 < crossings.length; k += 2) breadth += (crossings[k + 1] ?? 0) - (crossings[k] ?? 0)

  return {
    area: max(0, area),
    centroidY: wet ? momentY / (3 * area2) : 0,
    centroidZ: wet ? momentZ / (3 * area2) : level,
    breadth,
    depth: level - lowest,
    girth,
    chains,
  }
}

/** The lowest and highest z of an outline, m. */
export const heightRange = (outline: Float64Array): readonly [low: number, high: number] => {
  let low = outline[1] ?? 0
  let high = low
  for (let k = 3; k < outline.length; k += 2) {
    const z = outline[k] ?? 0
    if (z < low) low = z
    if (z > high) high = z
  }
  return [low, high]
}
