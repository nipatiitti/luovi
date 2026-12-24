// Plane curves for the dressing's outlines: a smooth curve through authored points, its length, and the arc that rounds
// the corner between two curves. Points are pairs in whatever plane the outline is drawn in; a curve is a list of them
// close enough together to be drawn straight from one to the next.

export type P2 = readonly [number, number]

/** The item at `i`, which the caller knows is there: an index out of range is a bug here, never data. */
export const item = <T>(list: ArrayLike<T>, i: number): T => {
  const value = list[i]
  if (value === undefined) throw new RangeError(`Expected an item at ${String(i)} of ${String(list.length)}`)
  return value
}

export const plus = (a: P2, b: P2, s = 1): P2 => [a[0] + b[0] * s, a[1] + b[1] * s]
const minus = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]]
export const mix = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const cross2 = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0]
export const dot2 = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1]
const distance = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1])
/** The unit vector along `a`, or `fallback` where `a` has no length. */
export const unit2 = (a: P2, fallback: P2 = [1, 0]): P2 => {
  const length = Math.hypot(a[0], a[1])
  return length > 1e-12 ? [a[0] / length, a[1] / length] : fallback
}
/** `a` turned a quarter turn to its left, the first coordinate drawn to the right and the second up. */
export const left = (a: P2): P2 => [-a[1], a[0]]
const turned = (a: P2, angle: number): P2 => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c]
}

/** A curve with the distance along it to each of its points. */
export interface Measured {
  readonly points: readonly P2[]
  readonly along: readonly number[]
  readonly length: number
}

export const measured = (points: readonly P2[]): Measured => {
  const along = [0]
  for (let i = 1; i < points.length; i += 1) {
    along.push(item(along, i - 1) + distance(item(points, i - 1), item(points, i)))
  }
  return { points, along, length: item(along, along.length - 1) }
}

/** The span of the curve that holds distance `d`, and how far through it `d` lies. */
const locate = (curve: Measured, d: number): { readonly i: number; readonly t: number } => {
  const { along } = curve
  const last = along.length - 2
  if (last < 0) return { i: 0, t: 0 }
  let i = 0
  while (i < last && item(along, i + 1) < d) i += 1
  const span = item(along, i + 1) - item(along, i)
  return { i, t: span > 0 ? Math.min(1, Math.max(0, (d - item(along, i)) / span)) : 0 }
}

const pointAt = (curve: Measured, d: number): P2 => {
  if (curve.points.length < 2) return item(curve.points, 0)
  const { i, t } = locate(curve, d)
  return mix(item(curve.points, i), item(curve.points, i + 1), t)
}

/** The curve's direction at each of its points: along its one span at an end, between its two spans elsewhere. */
const directions = (points: readonly P2[]): readonly P2[] =>
  points.map((point, i) => {
    const before = points[i - 1] ?? point
    const after = points[i + 1] ?? point
    return unit2(plus(unit2(minus(point, before), [0, 0]), unit2(minus(after, point), [0, 0])))
  })

/**
 * The curve's direction at distance `d`, turning evenly from point to point, so that an arc fitted against the curve
 * meets it without the kink a span's own direction would leave.
 */
export const directionAt = (curve: Measured, d: number): P2 => {
  if (curve.points.length < 2) return [1, 0]
  const all = directions(curve.points)
  const { i, t } = locate(curve, d)
  return unit2(mix(item(all, i), item(all, i + 1), t))
}

/** `count` points of the curve between distances `from` and `to`, evenly along it, each with the direction there. */
export const sampled = (
  curve: Measured,
  from: number,
  to: number,
  count: number,
): { readonly points: P2[]; readonly directions: P2[] } => {
  const at = Array.from({ length: count }, (_, k) => from + ((to - from) * k) / Math.max(1, count - 1))
  return { points: at.map((d) => pointAt(curve, d)), directions: at.map((d) => directionAt(curve, d)) }
}

/** How many pieces each span of a smooth curve is drawn in before it is measured. */
const SPAN_PIECES = 8

/**
 * A smooth curve through the points: a centripetal Catmull-Rom spline, which passes through every point without the
 * loops and overshoot a uniform one makes where points lie unevenly. Two points give a straight line. `level` at an end
 * says the curve crosses the line a = 0 there square to it, as a section crosses the centreplane of a mirrored part:
 * the curve is carried on into its own mirror image. `beyond` gives the points the curve comes from and goes on to, as
 * a closed curve has them.
 */
export const smooth = (
  authored: readonly P2[],
  level: { readonly start: boolean; readonly end: boolean } = { start: false, end: false },
  beyond?: { readonly before: P2; readonly after: P2 },
): P2[] => {
  const points = authored.filter((point, i) => i === 0 || distance(point, item(authored, i - 1)) > 1e-9)
  const first = item(points, 0)
  if (points.length === 1) return [first, first]
  if (points.length === 2 && !level.start && !level.end && beyond === undefined) return [...points]
  const last = item(points, points.length - 1)
  const mirrored = (point: P2): P2 => [-point[0], point[1]]
  const before = beyond?.before ?? (level.start ? mirrored(item(points, 1)) : mix(item(points, 1), first, 2))
  const after =
    beyond?.after ??
    (level.end ? mirrored(item(points, points.length - 2)) : mix(item(points, points.length - 2), last, 2))
  const knots = [before, ...points, after]
  const curve: P2[] = [first]
  for (let i = 1; i + 2 < knots.length; i += 1) {
    const [p0, p1, p2, p3] = [item(knots, i - 1), item(knots, i), item(knots, i + 1), item(knots, i + 2)]
    const t1 = Math.sqrt(distance(p0, p1))
    const t2 = t1 + Math.sqrt(distance(p1, p2))
    const t3 = t2 + Math.sqrt(distance(p2, p3))
    const blend = (a: P2, b: P2, ta: number, tb: number, t: number): P2 =>
      tb - ta > 1e-12 ? mix(a, b, (t - ta) / (tb - ta)) : b
    for (let k = 1; k <= SPAN_PIECES; k += 1) {
      const t = t1 + ((t2 - t1) * k) / SPAN_PIECES
      const a1 = blend(p0, p1, 0, t1, t)
      const a2 = blend(p1, p2, t1, t2, t)
      const a3 = blend(p2, p3, t2, t3, t)
      curve.push(blend(blend(a1, a2, 0, t2, t), blend(a2, a3, t1, t3, t), t1, t2, t))
    }
  }
  return curve
}

/** The point of the curve nearest `p`: how far it is from `p` and how far along the curve. */
const nearest = (curve: Measured, p: P2): { readonly distance: number; readonly along: number } => {
  let best = { distance: Infinity, along: 0 }
  for (let i = 0; i + 1 < curve.points.length; i += 1) {
    const [a, b] = [item(curve.points, i), item(curve.points, i + 1)]
    const span = minus(b, a)
    const size = dot2(span, span)
    const t = size > 0 ? Math.min(1, Math.max(0, dot2(minus(p, a), span) / size)) : 0
    const d = distance(p, mix(a, b, t))
    if (d < best.distance) best = { distance: d, along: item(curve.along, i) + t * Math.sqrt(size) }
  }
  return best
}

/** The arc that rounds a corner: how much of each curve it replaces, and the arc itself. */
export interface Fillet {
  /** Distance back from the corner along the first curve, and on from it along the second, to where the arc meets them. */
  readonly a: number
  readonly b: number
  readonly centre: P2
  /** The radius used, less than the one asked for where the curves are too short for it. */
  readonly radius: number
  /** From the arc's centre to its start, and the angle it turns through, positive to the left. */
  readonly arm: P2
  /** The direction of travel where the arc starts. */
  readonly heading: P2
  readonly sweep: number
}

/** Tries at a smaller radius where the one asked for does not fit the curves. */
const FIT_TRIES = 12

/**
 * The arc of `radius` between two curves that meet in a corner, the first ending where the second starts: the circle
 * that touches both, found against the curves themselves and not their directions at the corner, so that it runs
 * smoothly out of a curved side. It may use at most `roomA` of the first curve and `roomB` of the second, and takes a
 * smaller radius where it would need more. A radius of 0, or two curves that meet without turning, gives an arc of no
 * size that still turns from one direction to the other, which is a hard edge with a normal on each side.
 */
export const fillet = (first: Measured, second: Measured, radius: number, roomA: number, roomB: number): Fillet => {
  const corner = item(second.points, 0)
  const arriving = directionAt(first, first.length)
  const leaving = directionAt(second, 0)
  const turn = Math.atan2(cross2(arriving, leaving), dot2(arriving, leaving))
  const none: Fillet = { a: 0, b: 0, centre: corner, radius: 0, arm: [0, 0], heading: arriving, sweep: turn }
  if (radius <= 1e-9 || Math.abs(turn) < 1e-6 || roomA <= 0 || roomB <= 0) return none
  const side = Math.sign(turn)
  const centreAt = (a: number, r: number): P2 =>
    plus(pointAt(first, first.length - a), left(directionAt(first, first.length - a)), side * r)

  let r = radius
  for (let attempt = 0; attempt < FIT_TRIES; attempt += 1) {
    const clear = (a: number): number => nearest(second, centreAt(a, r)).distance - r
    if (clear(roomA) < 0) {
      r *= 0.8
      continue
    }
    let [low, high] = [0, roomA]
    for (let step = 0; step < 40; step += 1) {
      const middle = (low + high) / 2
      if (clear(middle) < 0) low = middle
      else high = middle
    }
    const centre = centreAt(high, r)
    const b = nearest(second, centre).along
    if (b > roomB) {
      r *= Math.min(0.9, roomB / b)
      continue
    }
    const heading = directionAt(first, first.length - high)
    const out = directionAt(second, b)
    return {
      a: high,
      b,
      centre,
      radius: r,
      arm: minus(pointAt(first, first.length - high), centre),
      heading,
      sweep: Math.atan2(cross2(heading, out), dot2(heading, out)),
    }
  }
  return none
}

/** The point of a fillet's arc at share `q` of the way round, and the direction of travel there. */
export const onFillet = (arc: Fillet, q: number): { readonly point: P2; readonly direction: P2 } => ({
  point: plus(arc.centre, turned(arc.arm, arc.sweep * q)),
  direction: turned(arc.heading, arc.sweep * q),
})

/**
 * Slopes for a cubic through (xs, ys) that never overshoots a value (Fritsch and Carlson 1980): at a point where the
 * data turn it is level, elsewhere the weighted harmonic mean of the slopes either side.
 */
export const monotoneSlopes = (xs: readonly number[], ys: readonly number[]): number[] => {
  const n = xs.length
  if (n < 2) return ys.map(() => 0)
  const secant = Array.from(
    { length: n - 1 },
    (_, i) => (item(ys, i + 1) - item(ys, i)) / (item(xs, i + 1) - item(xs, i)),
  )
  return ys.map((_, i) => {
    if (i === 0) return item(secant, 0)
    if (i === n - 1) return item(secant, n - 2)
    const [d0, d1] = [item(secant, i - 1), item(secant, i)]
    if (d0 * d1 <= 0) return 0
    const [h0, h1] = [item(xs, i) - item(xs, i - 1), item(xs, i + 1) - item(xs, i)]
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1)
  })
}

/** The cubic between (x0, y0) and (x1, y1) with slopes m0 and m1, at x. */
export const hermite = (x0: number, x1: number, y0: number, y1: number, m0: number, m1: number, x: number): number => {
  const h = x1 - x0
  if (h <= 0) return y0
  const t = (x - x0) / h
  const [t2, t3] = [t * t, t * t * t]
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m1
}
