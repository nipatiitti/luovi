import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { item, type P2 } from './curve.ts'
import { moved, type Ring } from './outline.ts'
import { type Face, fill, oriented } from './surface.ts'

// A profile carried along a path, and one turned about an axis: the two ways a part is made from a drawn section and
// a line. Both come out as bands between copies of the section, each point with the normal the section gives it.

const length = (a: Vec3): number => Math.sqrt(dot(a, a))
const along3 = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t))

/** A point of a path as written: passed through smoothly, or a bend rounded to a radius. */
export interface PathPoint {
  readonly at: Vec3
  readonly radius: number | undefined
}

/** How many pieces each span of a smooth path is drawn in. */
const SPAN_PIECES = 8

/** A smooth line through points in space: the centripetal Catmull-Rom spline a strip's curve is, one dimension up. */
const smooth3 = (points: readonly Vec3[]): Vec3[] => {
  if (points.length <= 2) return [...points]
  const [first, last] = [item(points, 0), item(points, points.length - 1)]
  const knots = [along3(item(points, 1), first, 2), ...points, along3(item(points, points.length - 2), last, 2)]
  const blend = (a: Vec3, b: Vec3, ta: number, tb: number, t: number): Vec3 =>
    tb - ta > 1e-12 ? along3(a, b, (t - ta) / (tb - ta)) : b
  const curve: Vec3[] = [first]
  for (let i = 1; i + 2 < knots.length; i += 1) {
    const [p0, p1, p2, p3] = [item(knots, i - 1), item(knots, i), item(knots, i + 1), item(knots, i + 2)]
    const t1 = Math.sqrt(length(sub(p1, p0)))
    const t2 = t1 + Math.sqrt(length(sub(p2, p1)))
    const t3 = t2 + Math.sqrt(length(sub(p3, p2)))
    for (let k = 1; k <= SPAN_PIECES; k += 1) {
      const t = t1 + ((t2 - t1) * k) / SPAN_PIECES
      const [a1, a2, a3] = [blend(p0, p1, 0, t1, t), blend(p1, p2, t1, t2, t), blend(p2, p3, t2, t3, t)]
      curve.push(blend(blend(a1, a2, 0, t2, t), blend(a2, a3, t1, t3, t), t1, t2, t))
    }
  }
  return curve
}

/** A line of points with `cut` taken off its start, measured along it. */
const shortened = (line: readonly Vec3[], cut: number): Vec3[] => {
  let left = cut
  for (let i = 0; i + 1 < line.length; i += 1) {
    const span = length(sub(item(line, i + 1), item(line, i)))
    if (span > left) return [along3(item(line, i), item(line, i + 1), left / span), ...line.slice(i + 1)]
    left -= span
  }
  return [item(line, line.length - 1)]
}

/**
 * The line a written path runs: smooth through the points between its bends, each bend an arc in the plane of the two
 * directions that meet there. A bend takes at most half of each side, and the sides are taken as straight where it
 * touches them, which they are but for a bend set into a curve.
 */
export const pathThrough = (written: readonly PathPoint[], cornerPieces: number): Vec3[] => {
  const last = written.length - 1
  const breaks = written.flatMap((point, i) => (i === 0 || i === last || point.radius !== undefined ? [i] : []))
  const sides = breaks.slice(1).map((to, k) => smooth3(written.slice(item(breaks, k), to + 1).map((point) => point.at)))
  const size = (line: readonly Vec3[]): number =>
    line.slice(1).reduce((sum, point, i) => sum + length(sub(point, item(line, i))), 0)
  const line: Vec3[] = []
  let entering = 0
  sides.forEach((side, k) => {
    const next = sides[k + 1]
    if (next === undefined) {
      line.push(...shortened(side, entering))
      return
    }
    const corner = item(next, 0)
    const arriving = normalize(sub(corner, item(side, side.length - 2)), [1, 0, 0])
    const leaving = normalize(sub(item(next, 1), corner), [1, 0, 0])
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(arriving, leaving))))
    const reach = Math.tan(turn / 2)
    const radius = item(written, item(breaks, k + 1)).radius ?? 0
    const cut = radius > 0 && reach > 1e-9 ? Math.min(radius * reach, size(side) / 2, size(next) / 2) : 0
    line.push(...shortened([...shortened(side, entering)].reverse(), cut).reverse())
    if (cut > 0) {
      const used = cut / reach
      const inward = normalize(sub(leaving, scale(arriving, dot(arriving, leaving))), arriving)
      const centre = add(sub(corner, scale(arriving, cut)), scale(inward, used))
      const pieces = Math.max(1, Math.ceil((cornerPieces * turn) / (Math.PI / 2)))
      for (let q = 1; q < pieces; q += 1) {
        const angle = (turn * q) / pieces
        line.push(add(centre, add(scale(inward, -used * Math.cos(angle)), scale(arriving, used * Math.sin(angle)))))
      }
    }
    entering = cut
  })
  return line
}

/** How a swept part ends: left open, or closed by a flat cap whose edge is rounded to this radius, m. */
export type SweepEnd = number | undefined

/**
 * The profile carried along the line. Its first coordinate lies to the right looking along the line from its start
 * and its second along `up` made square to the line; where the line runs along `up` itself, the profile keeps the
 * heading it had just before.
 */
export const sweep = (
  profile: Ring,
  line: readonly Vec3[],
  closed: boolean,
  shape: { readonly up: Vec3; readonly endScale: number; readonly start: SweepEnd; readonly end: SweepEnd },
  pieces: { readonly edge: number; readonly cell: number },
): Face[] => {
  const points = line.filter((point, i) => i === 0 || length(sub(point, item(line, i - 1))) > 1e-9)
  const count = points.length
  if (count < 2) return []
  const at: number[] = [0]
  for (let i = 1; i < count; i += 1) at.push(item(at, i - 1) + length(sub(item(points, i), item(points, i - 1))))
  const total = item(at, count - 1)
  const heading = (i: number): Vec3 => {
    const before = closed ? item(points, (i + count - 1) % count) : points[i - 1]
    const after = closed ? item(points, (i + 1) % count) : points[i + 1]
    const here = item(points, i)
    const into = before === undefined ? undefined : normalize(sub(here, before), [1, 0, 0])
    const out = after === undefined ? undefined : normalize(sub(after, here), [1, 0, 0])
    return normalize(add(into ?? [0, 0, 0], out ?? [0, 0, 0]), into ?? out ?? [1, 0, 0])
  }
  const headings = points.map((_, i) => heading(i))
  /** The line's point and heading at a distance along it. */
  const place = (d: number): { readonly point: Vec3; readonly heading: Vec3 } => {
    let i = 0
    while (i < count - 2 && item(at, i + 1) < d) i += 1
    const span = item(at, i + 1) - item(at, i)
    const t = span > 0 ? Math.min(1, Math.max(0, (d - item(at, i)) / span)) : 0
    return {
      point: along3(item(points, i), item(points, i + 1), t),
      heading: normalize(along3(item(headings, i), item(headings, i + 1), t), item(headings, i)),
    }
  }

  const [startRadius, endRadius] = closed
    ? [0, 0]
    : [Math.min(shape.start ?? 0, total / 2), Math.min(shape.end ?? 0, total / 2)]
  /** One copy of the profile: where along the line, how far moved in, and how far its normals turn toward the line. */
  interface Station {
    readonly d: number
    readonly inset: number
    readonly lean: number
  }
  const stations: Station[] = []
  for (let k = startRadius > 0 ? pieces.edge : 0; k > 0; k -= 1) {
    const lean = ((Math.PI / 2) * k) / pieces.edge
    stations.push({ d: startRadius * (1 - Math.sin(lean)), inset: startRadius * (1 - Math.cos(lean)), lean: -lean })
  }
  stations.push({ d: startRadius, inset: 0, lean: 0 })
  for (let i = 0; i < count; i += 1) {
    const d = item(at, i)
    if (d > startRadius + 1e-9 && d < total - endRadius - 1e-9) stations.push({ d, inset: 0, lean: 0 })
  }
  if (!closed) stations.push({ d: total - endRadius, inset: 0, lean: 0 })
  for (let k = 1; k <= (endRadius > 0 ? pieces.edge : 0); k += 1) {
    const lean = ((Math.PI / 2) * k) / pieces.edge
    stations.push({ d: total - endRadius * (1 - Math.sin(lean)), inset: endRadius * (1 - Math.cos(lean)), lean })
  }

  let upright: Vec3 = [0, 0, 1]
  const frames = stations.map(({ d }) => {
    const { point, heading: forward } = place(d)
    const square = sub(shape.up, scale(forward, dot(shape.up, forward)))
    if (length(square) > 1e-6) upright = normalize(square, upright)
    else upright = normalize(sub(upright, scale(forward, dot(upright, forward))), upright)
    return { point, forward, upright, across: cross(forward, upright), size: 1 + ((shape.endScale - 1) * d) / total }
  })
  const copy = (k: number, inset: number): { readonly flat: P2[]; readonly body: Vec3[] } => {
    const frame = item(frames, k)
    const flat = moved(profile, () => -inset).map(([u, v]): P2 => [u * frame.size, v * frame.size])
    return {
      flat,
      body: flat.map(([u, v]) => add(frame.point, add(scale(frame.across, u), scale(frame.upright, v)))),
    }
  }
  const rings = stations.map(({ inset, lean }, k): Face[number][] => {
    const frame = item(frames, k)
    return copy(k, inset).body.map((position, i) => {
      const [nu, nv] = item(profile.normals, i)
      const outward = add(scale(frame.across, nu), scale(frame.upright, nv))
      return {
        position,
        normal: normalize(add(scale(outward, Math.cos(lean)), scale(frame.forward, Math.sin(lean))), outward),
      }
    })
  })
  const faces: Face[] = []
  const around = profile.points.length
  for (let k = 0; k + (closed ? 0 : 1) < rings.length; k += 1) {
    const [here, there] = [item(rings, k), item(rings, (k + 1) % rings.length)]
    for (let i = 0; i < around; i += 1) {
      const next = (i + 1) % around
      faces.push(
        oriented([item(here, i), item(here, next), item(there, next)]),
        oriented([item(here, i), item(there, next), item(there, i)]),
      )
    }
  }
  const cap = (k: number, inset: number, facing: 1 | -1): Face[] => {
    const frame = item(frames, k)
    const normal = scale(frame.forward, facing)
    return fill(copy(k, inset).flat, pieces.cell).map((piece) =>
      oriented(
        piece.map(([u, v]) => ({
          position: add(frame.point, add(scale(frame.across, u), scale(frame.upright, v))),
          normal,
        })),
      ),
    )
  }
  if (!closed && shape.start !== undefined) faces.push(...cap(0, startRadius, -1))
  if (!closed && shape.end !== undefined) faces.push(...cap(stations.length - 1, endRadius, 1))
  return faces
}

/**
 * A profile turned full circle about an axis. The profile is [radius, distance along the axis] with its normals to
 * the left of it as it runs, which is the outside; a quarter turn is drawn in `quarter` pieces.
 */
export const revolve = (
  profile: { readonly points: readonly P2[]; readonly normals: readonly P2[] },
  axis: { readonly point: Vec3; readonly direction: Vec3 },
  quarter: number,
): Face[] => {
  const forward = normalize(axis.direction, [0, 0, 1])
  // Any direction square to the axis starts the circle; the body axis the axis leans least along is the steadiest.
  const least = [0, 1, 2].reduce((best, k) => (Math.abs(forward[k] ?? 0) < Math.abs(forward[best] ?? 0) ? k : best), 0)
  const seed: Vec3 = [least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0]
  const first = normalize(sub(seed, scale(forward, dot(seed, forward))), seed)
  const second = cross(forward, first)
  const turns = 4 * quarter
  const rings = Array.from({ length: turns }, (_, k) => {
    const angle = (2 * Math.PI * k) / turns
    const radial = add(scale(first, Math.cos(angle)), scale(second, Math.sin(angle)))
    return profile.points.map(([radius, along], i): Face[number] => {
      const [nr, na] = item(profile.normals, i)
      return {
        position: add(axis.point, add(scale(radial, radius), scale(forward, along))),
        normal: normalize(add(scale(radial, nr), scale(forward, na)), radial),
      }
    })
  })
  const faces: Face[] = []
  rings.forEach((here, k) => {
    const there = item(rings, (k + 1) % turns)
    for (let i = 0; i + 1 < here.length; i += 1) {
      faces.push(
        oriented([item(here, i), item(here, i + 1), item(there, i + 1)]),
        oriented([item(here, i), item(there, i + 1), item(there, i)]),
      )
    }
  })
  return faces
}
