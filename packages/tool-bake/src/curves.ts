import { floor, max, min, sqrt } from '@luovi/core/math'

// The curves the loft is made of: the owner's H-boat model's own (src/hboat/geom.ts there), on core's deterministic
// math so a bake gives the same numbers on every engine.

/** A point in a plane: [y, z] of a section or [x, z] of a profile, m. */
export type Point = readonly [number, number]

export const distance = (a: Point, b: Point): number => {
  const d0 = b[0] - a[0]
  const d1 = b[1] - a[1]
  return sqrt(d0 * d0 + d1 * d1)
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

const mix = (a: Point, b: Point, wa: number, wb: number): Point => [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb]

/** The smallest knot step: two coincident points still get distinct knots. */
const KNOT_FLOOR = 1e-6

/**
 * A centripetal Catmull-Rom curve through the points (Barry and Goldman's pyramid with knots spaced by the square root
 * of the chord), sampled samplesPerSpan times per span and ending on the last point. Centripetal knots never loop or
 * cusp inside a span, which a lines plan's unevenly spaced cells would make a uniform spline do. The ghost before the
 * first point sets the start tangent; the one after the last reflects its neighbour.
 */
export const catmullRom = (points: readonly Point[], samplesPerSpan: number, startGhost: Point): Point[] => {
  const first = points[0]
  const last = points[points.length - 1]
  const before = points[points.length - 2]
  if (first === undefined || last === undefined || before === undefined) return [...points]
  const all: Point[] = [startGhost, ...points, [2 * last[0] - before[0], 2 * last[1] - before[1]]]
  const out: Point[] = []
  for (let i = 1; i < all.length - 2; i += 1) {
    const p0 = all[i - 1] ?? first
    const p1 = all[i] ?? first
    const p2 = all[i + 1] ?? first
    const p3 = all[i + 2] ?? first
    const t1 = max(KNOT_FLOOR, sqrt(distance(p0, p1)))
    const t2 = t1 + max(KNOT_FLOOR, sqrt(distance(p1, p2)))
    const t3 = t2 + max(KNOT_FLOOR, sqrt(distance(p2, p3)))
    for (let k = 0; k < samplesPerSpan; k += 1) {
      const t = t1 + ((t2 - t1) * k) / samplesPerSpan
      const a1 = mix(p0, p1, (t1 - t) / t1, t / t1)
      const a2 = mix(p1, p2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1))
      const a3 = mix(p2, p3, (t3 - t) / (t3 - t2), (t - t2) / (t3 - t2))
      const b1 = mix(a1, a2, (t2 - t) / t2, t / t2)
      const b2 = mix(a2, a3, (t3 - t) / (t3 - t1), (t - t1) / (t3 - t1))
      out.push(mix(b1, b2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1)))
    }
  }
  out.push(last)
  return out
}

/** The polyline resampled to count points evenly spaced along its length, ends kept. */
export const resampleByLength = (polyline: readonly Point[], count: number): Point[] => {
  const first = polyline[0]
  if (first === undefined) return []
  const along = [0]
  for (let k = 1; k < polyline.length; k += 1) {
    along.push((along[k - 1] ?? 0) + distance(polyline[k - 1] ?? first, polyline[k] ?? first))
  }
  const total = along[along.length - 1] ?? 0
  const out: Point[] = []
  let k = 1
  for (let m = 0; m < count; m += 1) {
    const s = count > 1 ? (total * m) / (count - 1) : 0
    while (k < polyline.length - 1 && (along[k] ?? 0) < s) k += 1
    const a = polyline[k - 1] ?? first
    const b = polyline[k] ?? a
    const s0 = along[k - 1] ?? 0
    const span = (along[k] ?? 0) - s0
    const f = span > 0 ? min(1, max(0, (s - s0) / span)) : 0
    out.push([lerp(a[0], b[0], f), lerp(a[1], b[1], f)])
  }
  return out
}

/**
 * The monotone cubic (Fritsch and Carlson 1980, with Fritsch and Butland's weighted harmonic mean of the neighbouring
 * slopes) through (xs, ys), xs rising: it never overshoots the data, so a lofted line never bulges past its stations.
 * Linear beyond the ends at the end slopes.
 */
export const monotoneCubic = (xs: readonly number[], ys: readonly number[]): ((x: number) => number) => {
  const n = xs.length
  const slope: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    slope.push(((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / ((xs[i + 1] ?? 0) - (xs[i] ?? 0)))
  }
  const tangent = xs.map((_, i) => {
    if (i === 0) return slope[0] ?? 0
    if (i === n - 1) return slope[n - 2] ?? 0
    const d0 = slope[i - 1] ?? 0
    const d1 = slope[i] ?? 0
    if (d0 * d1 <= 0) return 0
    const h0 = (xs[i] ?? 0) - (xs[i - 1] ?? 0)
    const h1 = (xs[i + 1] ?? 0) - (xs[i] ?? 0)
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1)
  })
  return (x: number): number => {
    const x0 = xs[0] ?? 0
    const xn = xs[n - 1] ?? 0
    if (n < 2 || x <= x0) return (ys[0] ?? 0) + (tangent[0] ?? 0) * (x - x0)
    if (x >= xn) return (ys[n - 1] ?? 0) + (tangent[n - 1] ?? 0) * (x - xn)
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = floor((lo + hi) / 2)
      if ((xs[mid] ?? 0) <= x) lo = mid
      else hi = mid
    }
    const xa = xs[lo] ?? 0
    const h = (xs[hi] ?? 0) - xa
    const t = (x - xa) / h
    const t2 = t * t
    const t3 = t2 * t
    return (
      (2 * t3 - 3 * t2 + 1) * (ys[lo] ?? 0) +
      (t3 - 2 * t2 + t) * h * (tangent[lo] ?? 0) +
      (-2 * t3 + 3 * t2) * (ys[hi] ?? 0) +
      (t3 - t2) * h * (tangent[hi] ?? 0)
    )
  }
}

/**
 * The other coordinate of a polyline where its coordinate `axis` (0 or 1) first equals value, linear between its points;
 * beyond its ends, the nearer end's. The polyline must be monotone in that coordinate.
 */
export const across = (polyline: readonly Point[], axis: 0 | 1, value: number): number => {
  const other = axis === 0 ? 1 : 0
  for (let k = 1; k < polyline.length; k += 1) {
    const a = polyline[k - 1]
    const b = polyline[k]
    if (a === undefined || b === undefined || a[axis] === b[axis]) continue
    if ((a[axis] - value) * (b[axis] - value) <= 0) {
      return lerp(a[other], b[other], (value - a[axis]) / (b[axis] - a[axis]))
    }
  }
  const first = polyline[0]
  const last = polyline[polyline.length - 1]
  if (first === undefined || last === undefined) return 0
  return value < first[axis] === last[axis] >= first[axis] ? first[other] : last[other]
}
