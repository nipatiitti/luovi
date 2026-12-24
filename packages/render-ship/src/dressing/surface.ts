import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { cross2, item, type P2, plus } from './curve.ts'
import { insideLoop } from './outline.ts'
import { type Plane, planeOf } from './view.ts'

// A part's surface as loose triangles, each corner with its own normal, so that parts can be cut by one another before
// anything is indexed: a height read off it from any side for a part that stands on it, and areas of it cut away or
// repainted along an outline seen from that side.

export interface Corner {
  readonly position: Vec3
  readonly normal: Vec3
}

/** A flat convex face: a triangle as built, or what is left of one after a cut. */
export type Face = readonly Corner[]

const mirrored = (v: Vec3): Vec3 => [v[0], -v[1], v[2]]

/** The faces reflected in the centreplane, each turned over so that it still faces out. */
export const mirrorFaces = (faces: readonly Face[]): Face[] =>
  faces.map((face) =>
    face.map(({ position, normal }) => ({ position: mirrored(position), normal: mirrored(normal) })).reverse(),
  )

/** m, the side of the squares triangles are sorted into for a lookup. */
const CELL = 0.1

/** A surface read from one side: where a line from the eye first meets it. */
export interface Field {
  /** The surface's height toward the eye over a point of the view's plane, and its normal there. */
  readonly at: (at: P2) => { readonly height: number; readonly normal: Vec3 } | undefined
}

const fieldOf = (faces: readonly Face[], plane: Plane): Field => {
  const cells = new Map<string, { readonly flat: readonly P2[]; readonly face: Face }[]>()
  for (const face of faces) {
    const flat = face.map((corner) => plane.flat(corner.position))
    const us = flat.map((point) => point[0])
    const vs = flat.map((point) => point[1])
    for (let i = Math.floor(Math.min(...us) / CELL); i <= Math.floor(Math.max(...us) / CELL); i += 1) {
      for (let j = Math.floor(Math.min(...vs) / CELL); j <= Math.floor(Math.max(...vs) / CELL); j += 1) {
        const key = `${String(i)},${String(j)}`
        const held = cells.get(key)
        if (held === undefined) cells.set(key, [{ flat, face }])
        else held.push({ flat, face })
      }
    }
  }
  return {
    at: (at) => {
      let found: { readonly height: number; readonly normal: Vec3 } | undefined
      const held = cells.get(`${String(Math.floor(at[0] / CELL))},${String(Math.floor(at[1] / CELL))}`) ?? []
      for (const { flat, face } of held) {
        const a = item(flat, 0)
        // A convex face as a fan of triangles from its first corner.
        for (let k = 1; k + 1 < face.length; k += 1) {
          const [b, c] = [item(flat, k), item(flat, k + 1)]
          const area = cross2(plus(b, a, -1), plus(c, a, -1))
          if (Math.abs(area) < 1e-14) continue
          const u = cross2(plus(at, a, -1), plus(c, a, -1)) / area
          const v = cross2(plus(b, a, -1), plus(at, a, -1)) / area
          // A point on an edge belongs to both faces along it, within the rounding of the division.
          if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue
          const [p, q, r] = [item(face, 0), item(face, k), item(face, k + 1)]
          const height =
            plane.height(p.position) * (1 - u - v) + plane.height(q.position) * u + plane.height(r.position) * v
          if (found !== undefined && height <= found.height) continue
          const normal = add(add(scale(p.normal, 1 - u - v), scale(q.normal, u)), scale(r.normal, v))
          found = { height, normal: normalize(normal, p.normal) }
        }
      }
      return found
    },
  }
}

/** Reads a surface's height from above. */
export interface HeightField {
  /** z of the highest point of the surface over (x, y); undefined where it has none. */
  readonly heightAt: (x: number, y: number) => number | undefined
}

/** Numbers kept for each triangle of a height field: a corner, the two sides from it, 1 / twice its area in plan, its box. */
const STRIDE = 14

/** m, how far outside a triangle's box a point may lie and still be on its edge, within rounding. */
const ON_EDGE = 1e-9

/**
 * A surface's height from above, made to be read often: a rope lying on a deck reads it a thousand times a frame. Every
 * triangle is laid out once as plain numbers, sorted into the squares it reaches, and a read walks the one square's
 * triangles without making anything: a box test, then the two shares of the point in the triangle.
 */
export const heightField = (faces: readonly Face[]): HeightField => {
  const laid: number[] = []
  const reached = new Map<number, number[]>()
  const squareOf = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768)
  for (const face of faces) {
    const a = item(face, 0).position
    // A convex face as a fan of triangles from its first corner.
    for (let k = 1; k + 1 < face.length; k += 1) {
      const [b, c] = [item(face, k).position, item(face, k + 1).position]
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      if (Math.abs(area) < 1e-14) continue
      const [x0, x1] = [Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0])]
      const [y0, y1] = [Math.min(a[1], b[1], c[1]), Math.max(a[1], b[1], c[1])]
      const index = laid.length / STRIDE
      laid.push(a[0], a[1], a[2], b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2])
      laid.push(1 / area, x0 - ON_EDGE, x1 + ON_EDGE, y0 - ON_EDGE, y1 + ON_EDGE)
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i += 1) {
        for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j += 1) {
          const held = reached.get(squareOf(i, j))
          if (held === undefined) reached.set(squareOf(i, j), [index])
          else held.push(index)
        }
      }
    }
  }
  const t = Float64Array.from(laid)
  const squares = new Map([...reached].map(([square, held]) => [square, Int32Array.from(held)] as const))
  return {
    heightAt: (x, y) => {
      const held = squares.get(squareOf(Math.floor(x / CELL), Math.floor(y / CELL)))
      if (held === undefined) return undefined
      let height: number | undefined
      for (const index of held) {
        const o = index * STRIDE
        if (x < (t[o + 10] ?? 0) || x > (t[o + 11] ?? 0) || y < (t[o + 12] ?? 0) || y > (t[o + 13] ?? 0)) continue
        const [px, py] = [x - (t[o] ?? 0), y - (t[o + 1] ?? 0)]
        const inverse = t[o + 9] ?? 0
        const u = (px * (t[o + 7] ?? 0) - py * (t[o + 6] ?? 0)) * inverse
        const v = ((t[o + 3] ?? 0) * py - (t[o + 4] ?? 0) * px) * inverse
        // A point on an edge belongs to both faces along it, within the rounding of the division.
        if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue
        const z = (t[o + 2] ?? 0) + u * (t[o + 5] ?? 0) + v * (t[o + 8] ?? 0)
        if (height === undefined || z > height) height = z
      }
      return height
    },
  }
}

const between = (a: Corner, b: Corner, t: number): Corner => ({
  position: add(a.position, scale(sub(b.position, a.position), t)),
  normal: normalize(add(a.normal, scale(sub(b.normal, a.normal), t)), a.normal),
})

/** The face on either side of the line from `from` to `to` in the plane: `inside` to its left, `outside` to its right. */
export const split = (
  face: Face,
  from: P2,
  to: P2,
  plane: Plane,
): { readonly inside: Face; readonly outside: Face } => {
  const sides = face.map((corner) => cross2(plus(to, from, -1), plus(plane.flat(corner.position), from, -1)))
  if (sides.every((s) => s >= 0)) return { inside: face, outside: [] }
  if (sides.every((s) => s <= 0)) return { inside: [], outside: face }
  const inside: Corner[] = []
  const outside: Corner[] = []
  face.forEach((corner, i) => {
    const next = item(face, (i + 1) % face.length)
    const [s, sNext] = [item(sides, i), item(sides, (i + 1) % face.length)]
    if (s >= 0) inside.push(corner)
    if (s <= 0) outside.push(corner)
    if ((s > 0 && sNext < 0) || (s < 0 && sNext > 0)) {
      const crossing = between(corner, next, s / (s - sNext))
      inside.push(crossing)
      outside.push(crossing)
    }
  })
  return { inside, outside }
}

/** m^2, the least area of a face worth keeping: what a cut along a shared edge leaves behind is smaller. */
const LEAST_AREA = 1e-10

/** Twice a face's area as a vector along the side it is wound to face. */
const facing = (face: Face): Vec3 => {
  const a = item(face, 0).position
  let sum: Vec3 = [0, 0, 0]
  for (let k = 1; k + 1 < face.length; k += 1) {
    sum = add(sum, cross(sub(item(face, k).position, a), sub(item(face, k + 1).position, a)))
  }
  return sum
}

export const sizeable = (face: Face): boolean => {
  if (face.length < 3) return false
  const twice = facing(face)
  return Math.sqrt(dot(twice, twice)) / 2 > LEAST_AREA
}

/** A face wound so that it faces the way its corners' normals do. */
export const oriented = (face: Face): Face => {
  const normal = face.reduce<Vec3>((sum, corner) => add(sum, corner.normal), [0, 0, 0])
  return dot(facing(face), normal) < 0 ? [...face].reverse() : face
}

const centreOf = (face: Face): Vec3 =>
  scale(
    face.reduce<Vec3>((sum, corner) => add(sum, corner.position), [0, 0, 0]),
    1 / face.length,
  )

interface Box {
  readonly low: P2
  readonly high: P2
}
const boxOf = (points: readonly P2[]): Box => ({
  low: [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))],
  high: [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))],
})
const apart = (a: Box, b: Box): boolean =>
  a.high[0] <= b.low[0] || a.low[0] >= b.high[0] || a.high[1] <= b.low[1] || a.low[1] >= b.high[1]

/** Whether the line from `from` to `to` passes through a convex face as drawn, and not merely along its edge. */
const reaches = (flat: readonly P2[], from: P2, to: P2): boolean => {
  const turn = Math.sign(flat.reduce((sum, point, i) => sum + cross2(point, item(flat, (i + 1) % flat.length)), 0))
  let [enter, leave] = [0, 1]
  flat.forEach((a, i) => {
    const edge = plus(item(flat, (i + 1) % flat.length), a, -1)
    const [start, end] = [turn * cross2(edge, plus(from, a, -1)), turn * cross2(edge, plus(to, a, -1))]
    if (start < 0 && end < 0) leave = -1
    else if (start < 0) enter = Math.max(enter, start / (start - end))
    else if (end < 0) leave = Math.min(leave, start / (start - end))
  })
  return leave - enter > 1e-9
}

/**
 * What an outline seen from one side meets first. Only a face turned toward the eye can be met, and for a part
 * written to port with a mirror image, only a face on the port side: seen from a side the two halves of a ship lie one
 * behind the other, and the half the part is written in is the one it is on.
 */
export interface Layer {
  readonly plane: Plane
  readonly meets: (face: Face) => boolean
  readonly first: Field
}

export const layerOf = (
  faces: readonly Face[],
  outline: readonly P2[],
  plane: Plane,
  port: boolean,
  /** m, how far beyond the outline the layer is still read, for a rim or a hollow that reaches out of it. */
  reach = 0,
): Layer => {
  const tight = boxOf(outline)
  const box = { low: plus(tight.low, [reach, reach], -1), high: plus(tight.high, [reach, reach]) }
  const meets = (face: Face): boolean =>
    dot(facing(face), plane.eye) > 0 &&
    (!port || centreOf(face)[1] >= 0) &&
    !apart(boxOf(face.map((corner) => plane.flat(corner.position))), box)
  return { plane, meets, first: fieldOf(faces.filter(meets), plane) }
}

/** m, how far behind the first face a piece of it may be found by the rounding of two interpolations. */
const SAME_FACE = 1e-6

/**
 * The faces cut along an outline seen from one side: what the outline meets first, and the rest. A face is cut only
 * along the sides of the outline that pass through it, so a face wholly inside comes back whole and a surface far from
 * the outline as it went in.
 */
export const cutByOutline = (
  faces: readonly Face[],
  outline: readonly P2[],
  layer: Layer,
): { readonly inside: Face[]; readonly outside: Face[] } => {
  const { plane } = layer
  const sides = outline.map((from, i) => {
    const to = item(outline, (i + 1) % outline.length)
    return { from, to, box: boxOf([from, to]) }
  })
  const inside: Face[] = []
  const outside: Face[] = []
  for (const face of faces) {
    if (!layer.meets(face)) {
      outside.push(face)
      continue
    }
    const box = boxOf(face.map((corner) => plane.flat(corner.position)))
    let pieces: Face[] = [face]
    for (const { from, to, box: sideBox } of sides) {
      // A side can lie along the box of a face without overlapping it, which only the closer look tells.
      if (sideBox.high[0] < box.low[0] || sideBox.low[0] > box.high[0]) continue
      if (sideBox.high[1] < box.low[1] || sideBox.low[1] > box.high[1]) continue
      pieces = pieces.flatMap((piece) => {
        if (
          !reaches(
            piece.map((corner) => plane.flat(corner.position)),
            from,
            to,
          )
        ) {
          return [piece]
        }
        const cut = split(piece, from, to, plane)
        return [cut.inside, cut.outside].filter(sizeable)
      })
    }
    for (const piece of pieces) {
      const centre = centreOf(piece)
      const at = plane.flat(centre)
      const first = layer.first.at(at)
      const met = insideLoop(outline, at) && (first === undefined || plane.height(centre) >= first.height - SAME_FACE)
      ;(met ? inside : outside).push(piece)
    }
  }
  return { inside, outside }
}

/** A flat area inside an outline as convex pieces, none wider than `cell`, so that it can be drawn and cut again. */
export const fill = (outline: readonly P2[], cell: number): P2[][] => {
  const { low, high } = boxOf(outline)
  const [columns, rows] = [Math.ceil((high[0] - low[0]) / cell), Math.ceil((high[1] - low[1]) / cell)]
  const up: Vec3 = [0, 0, 1]
  const corner = (i: number, j: number): Corner => ({
    position: [low[0] + ((high[0] - low[0]) * i) / columns, low[1] + ((high[1] - low[1]) * j) / rows, 0],
    normal: up,
  })
  const squares = Array.from({ length: columns * rows }, (_, k): Face => {
    const [i, j] = [k % columns, Math.floor(k / columns)]
    return [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]
  })
  const plane = planeOf('above')
  return cutByOutline(squares, outline, layerOf(squares, outline, plane, false)).inside.map((face) =>
    face.map((point) => plane.flat(point.position)),
  )
}
