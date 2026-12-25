import {
  cross2,
  dot2,
  type Fillet,
  fillet,
  item,
  left,
  measured,
  type Measured,
  mix,
  onFillet,
  type P2,
  plus,
  sampled,
  smooth,
  unit2,
} from './curve.ts'

// A closed outline drawn in a plane, as a ring of points that runs anticlockwise with the normal out of it at each.
// A rounded corner keeps its arc's centre, so that the ring can be moved out or in by any distance and stay true: a
// round corner grows or shrinks about its centre, and one moved in past its centre becomes the sharp corner where the
// two sides then meet.

/** The arc a point of a ring lies on. */
interface Arc {
  readonly centre: P2
  /** The arc's radius, counted negative where the outline turns in, so that moving the ring out always adds to it. */
  readonly radius: number
  readonly convex: boolean
  /** From the centre toward where the two sides meet, sized so that its length along either side's normal is 1. */
  readonly mitre: P2
}

export interface Ring {
  readonly points: readonly P2[]
  /** Unit vectors out of the ring. */
  readonly normals: readonly P2[]
  readonly arcs: readonly (Arc | undefined)[]
  /** Whether the ring runs the way its outline was written; a path along it runs that way. */
  readonly asWritten: boolean
}

/** A point of an outline as written: passed through smoothly, or a corner rounded to a radius. */
export interface OutlinePoint {
  readonly at: P2
  readonly radius: number | undefined
}

const area2 = (points: readonly P2[]): number =>
  points.reduce((sum, point, i) => sum + cross2(point, item(points, (i + 1) % points.length)), 0)

const right = (direction: P2): P2 => [direction[1], -direction[0]]

/** The corner between two straight sides, found exactly: half a side at most goes to each of its two corners. */
const straightCorner = (from: P2, corner: P2, to: P2, radius: number): Fillet => {
  const [arriving, leaving] = [unit2(plus(corner, from, -1)), unit2(plus(to, corner, -1))]
  const sweep = Math.atan2(cross2(arriving, leaving), dot2(arriving, leaving))
  const room =
    Math.min(Math.hypot(corner[0] - from[0], corner[1] - from[1]), Math.hypot(to[0] - corner[0], to[1] - corner[1])) / 2
  const reach = Math.tan(Math.abs(sweep) / 2)
  if (radius <= 1e-9 || reach < 1e-9) {
    return { a: 0, b: 0, centre: corner, radius: 0, arm: [0, 0], heading: arriving, sweep }
  }
  const cut = Math.min(radius * reach, room)
  const used = cut / reach
  const start = plus(corner, arriving, -cut)
  const centre = plus(start, left(arriving), Math.sign(sweep) * used)
  return { a: cut, b: cut, centre, radius: used, arm: plus(start, centre, -1), heading: arriving, sweep }
}

/**
 * The ring of an outline. Between two corners with no point between them the side is straight; through the points
 * between two corners, or through all of them where there is no corner, it is a smooth curve. A quarter turn of a
 * corner is drawn in `cornerPieces`, and a hard corner keeps as many points at one place, each with its own normal,
 * so that it opens into a round when the ring is moved out.
 */
export const ringOf = (written: readonly OutlinePoint[], cornerPieces: number): Ring => {
  const asWritten = area2(written.map((point) => point.at)) >= 0
  const around = asWritten ? written : [...written].reverse()
  const n = around.length
  const corners = around.flatMap((point, i) => (point.radius === undefined ? [] : [i]))
  if (corners.length === 0) {
    const through = around.map((point) => point.at)
    const curve = smooth([...through, item(through, 0)], undefined, {
      before: item(through, n - 1),
      after: item(through, 1 % n),
    }).slice(0, -1)
    return {
      points: curve,
      normals: curve.map((_, i) =>
        right(unit2(plus(item(curve, (i + 1) % curve.length), item(curve, (i + curve.length - 1) % curve.length), -1))),
      ),
      arcs: curve.map(() => undefined),
      asWritten,
    }
  }
  /** Each side from its corner to the next, as a curve, and whether it is straight. */
  const sides = corners.map((from, k): { readonly curve: Measured; readonly straight: boolean } => {
    const to = item(corners, (k + 1) % corners.length)
    const count = ((to - from + n - 1) % n) + 1
    const through = Array.from({ length: count + 1 }, (_, step) => item(around, (from + step) % n).at)
    return { curve: measured(smooth(through)), straight: count === 1 }
  })
  const points: P2[] = []
  const normals: P2[] = []
  const arcs: (Arc | undefined)[] = []
  const rounds = corners.map((at, k): Fillet => {
    const [before, after] = [item(sides, (k + corners.length - 1) % corners.length), item(sides, k)]
    const radius = item(around, at).radius ?? 0
    return before.straight && after.straight
      ? straightCorner(item(before.curve.points, 0), item(after.curve.points, 0), item(after.curve.points, 1), radius)
      : fillet(before.curve, after.curve, radius, before.curve.length / 2, after.curve.length / 2)
  })
  rounds.forEach((round, k) => {
    const pieces = Math.max(1, Math.ceil((cornerPieces * Math.abs(round.sweep)) / (Math.PI / 2)))
    const [first, last] = [right(round.heading), right(onFillet(round, 1).direction)]
    const convex = round.sweep > 0
    const arc: Arc = {
      centre: round.centre,
      radius: convex ? round.radius : -round.radius,
      convex,
      // Two sides that double back have no meeting point; the corner then stays where its centre is.
      mitre: mix([0, 0], plus(first, last), 1 / Math.max(1e-6, 1 + dot2(first, last))),
    }
    for (let q = 0; q <= pieces; q += 1) {
      const { point, direction } = onFillet(round, q / pieces)
      points.push(point)
      normals.push(right(direction))
      arcs.push(arc)
    }
    const { curve, straight } = item(sides, k)
    if (straight) return
    const next = item(rounds, (k + 1) % rounds.length)
    const run = sampled(curve, round.b, curve.length - next.a, curve.points.length)
    points.push(...run.points.slice(1, -1))
    normals.push(...run.directions.slice(1, -1).map(right))
    arcs.push(...run.points.slice(1, -1).map(() => undefined))
  })
  return { points, normals, arcs, asWritten }
}

/** A ring through a loop of points given as they lie, with no corner kept: each point faces between its two sides. */
export const ringThrough = (loop: readonly P2[]): Ring => {
  const apart = loop.filter((point, i) => {
    const before = item(loop, (i + loop.length - 1) % loop.length)
    return Math.hypot(point[0] - before[0], point[1] - before[1]) > 1e-9
  })
  const asWritten = area2(apart) >= 0
  const points = asWritten ? apart : [...apart].reverse()
  const n = points.length
  return {
    points,
    normals: points.map((point, i) => {
      const [before, after] = [item(points, (i + n - 1) % n), item(points, (i + 1) % n)]
      return right(unit2(plus(unit2(plus(point, before, -1), [0, 0]), unit2(plus(after, point, -1), [0, 0]))))
    }),
    arcs: points.map(() => undefined),
    asWritten,
  }
}

/** The ring's points moved out along its normals, each by its own distance, in when negative. */
export const moved = (ring: Ring, by: (i: number) => number): P2[] =>
  ring.points.map((point, i) => {
    const arc = ring.arcs[i]
    const normal = item(ring.normals, i)
    if (arc === undefined) return plus(point, normal, by(i))
    const radius = arc.radius + by(i)
    return (arc.convex ? radius >= 0 : radius <= 0)
      ? plus(arc.centre, normal, radius)
      : plus(arc.centre, arc.mitre, radius)
  })

/** The whole ring moved out by one distance, still a ring that can be moved again. */
export const offsetRing = (ring: Ring, distance: number): Ring => {
  if (distance === 0) return ring
  const points = moved(ring, () => distance)
  return {
    ...ring,
    points,
    arcs: ring.arcs.map((arc, i) => {
      if (arc === undefined) return undefined
      const radius = arc.radius + distance
      // An arc moved in past its centre is a sharp corner at the point all of it now shares.
      return (arc.convex ? radius >= 0 : radius <= 0)
        ? { ...arc, radius }
        : { ...arc, radius: 0, centre: item(points, i) }
    }),
  }
}

/**
 * The ring with points added along its sides, each side drawn in as many pieces as `pieces` asks for it, so that it
 * follows a curved surface it is laid on.
 */
export const refined = (ring: Ring, pieces: (from: P2, to: P2) => number): Ring => {
  const points: P2[] = []
  const normals: P2[] = []
  const arcs: (Arc | undefined)[] = []
  ring.points.forEach((point, i) => {
    const next = (i + 1) % ring.points.length
    const [to, normal, toNormal] = [item(ring.points, next), item(ring.normals, i), item(ring.normals, next)]
    points.push(point)
    normals.push(normal)
    arcs.push(ring.arcs[i])
    const count = pieces(point, to)
    for (let k = 1; k < count; k += 1) {
      points.push(mix(point, to, k / count))
      normals.push(unit2(mix(normal, toNormal, k / count), normal))
      arcs.push(undefined)
    }
  })
  return { ...ring, points, normals, arcs }
}

/** Whether a point lies inside a closed loop: a line from it toward +a crosses the loop an odd number of times. */
export const insideLoop = (loop: readonly P2[], point: P2): boolean => {
  let inside = false
  loop.forEach((from, i) => {
    const to = item(loop, (i + 1) % loop.length)
    if (from[1] > point[1] === to[1] > point[1]) return
    if (point[0] < from[0] + ((to[0] - from[0]) * (point[1] - from[1])) / (to[1] - from[1])) inside = !inside
  })
  return inside
}

/**
 * An open curve through written points, as a revolve's profile is drawn: its first and last points are its ends, a
 * corner between them is rounded to its radius, and the points between corners are passed through smoothly. Each point
 * comes with the unit vector to the left of the curve as it runs.
 */
export const curveOf = (
  written: readonly OutlinePoint[],
  cornerPieces: number,
): { readonly points: P2[]; readonly normals: P2[] } => {
  const last = written.length - 1
  const breaks = written.flatMap((point, i) => (i === 0 || i === last || point.radius !== undefined ? [i] : []))
  const sides = breaks.slice(1).map((to, k) => {
    const through = written.slice(item(breaks, k), to + 1).map((point) => point.at)
    return { curve: measured(smooth(through)), straight: through.length === 2 }
  })
  const rounds = sides.slice(1).map((after, k): Fillet => {
    const before = item(sides, k)
    const radius = item(written, item(breaks, k + 1)).radius ?? 0
    return before.straight && after.straight
      ? straightCorner(item(before.curve.points, 0), item(after.curve.points, 0), item(after.curve.points, 1), radius)
      : fillet(before.curve, after.curve, radius, before.curve.length / 2, after.curve.length / 2)
  })
  const points: P2[] = []
  const normals: P2[] = []
  sides.forEach(({ curve, straight }, k) => {
    const [from, to] = [k === 0 ? 0 : item(rounds, k - 1).b, k === sides.length - 1 ? 0 : item(rounds, k).a]
    const run = sampled(curve, from, curve.length - to, straight ? 2 : curve.points.length)
    points.push(...run.points)
    normals.push(...run.directions.map(left))
    const round = rounds[k]
    if (round === undefined) return
    const pieces = Math.max(1, Math.ceil((cornerPieces * Math.abs(round.sweep)) / (Math.PI / 2)))
    for (let q = 1; q < pieces; q += 1) {
      const { point, direction } = onFillet(round, q / pieces)
      points.push(point)
      normals.push(left(direction))
    }
  })
  return { points, normals }
}
