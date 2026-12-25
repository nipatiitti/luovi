import { add, normalize, scale, type Vec3 } from '../mesh.ts'
import { item, type P2 } from './curve.ts'
import { moved, type Ring } from './outline.ts'
import { cutByOutline, type Face, type Field, fill, type Layer, oriented } from './surface.ts'
import type { Plane } from './view.ts'

// What stands on an outline or is sunk into one: the wall that follows the outline, drawn as bands between copies of
// the ring at one height after another, and the top or floor that closes it. Heights are measured toward the eye from
// the surface the outline lies on, so a lid on a cambered deck and a pocket in a leaning coaming are the same shape.

/** The surface an outline lies on, read at a point of the view's plane: its height toward the eye and its normal. */
export type Base = (at: P2) => { readonly height: number; readonly normal: Vec3 }

/**
 * The base a surface gives under a ring. A point the ring reaches past the surface's edge takes the surface where it
 * is last found on the way in to the ring's middle, so an outline may overhang what it stands on.
 */
export const baseOn = (field: Field, ring: Ring, what: string): Base => {
  const middle = ring.points.reduce<P2>(
    (sum, point) => [sum[0] + point[0] / ring.points.length, sum[1] + point[1] / ring.points.length],
    [0, 0],
  )
  /** How many places between the point and the middle of the ring are tried, evenly apart. */
  const tries = 12
  return (at) => {
    for (let k = 0; k <= tries; k += 1) {
      const t = k / tries
      const found = field.at([at[0] + (middle[0] - at[0]) * t, at[1] + (middle[1] - at[1]) * t])
      if (found !== undefined) return found
    }
    throw new Error(`Expected a surface under ${what} at ${at[0].toFixed(3)}, ${at[1].toFixed(3)}`)
  }
}

export const baseAt = (height: number, plane: Plane): Base => {
  const flat = { height, normal: plane.eye }
  return () => flat
}

/** One copy of the ring in a wall: how far out of the outline, how far toward the eye, and which way it faces. */
interface Station {
  readonly out: number
  readonly lift: number
  /** rad, the normal's angle from straight out of the outline (0) through toward the eye (a quarter turn) to in. */
  readonly lean: number
}

/** The bands between one station and the next, around the ring, for stations that may differ from point to point. */
const wall = (ring: Ring, stations: (i: number) => readonly Station[], plane: Plane, base: Base): Face[] => {
  const count = ring.points.length
  const all = Array.from({ length: count }, (_, i) => stations(i))
  const levels = item(all, 0).length
  const rings = Array.from({ length: levels }, (_, level) => {
    const places = moved(ring, (i) => item(item(all, i), level).out)
    return places.map((at, i): Face[number] => {
      const station = item(item(all, i), level)
      const under = base(at)
      const outward = plane.body(item(ring.normals, i), 0)
      return {
        position: plane.body(at, under.height + station.lift),
        normal: normalize(
          add(scale(outward, Math.cos(station.lean)), scale(under.normal, Math.sin(station.lean))),
          outward,
        ),
      }
    })
  })
  const faces: Face[] = []
  for (let level = 0; level + 1 < levels; level += 1) {
    for (let i = 0; i < count; i += 1) {
      const next = (i + 1) % count
      const [a, b, c, d] = [
        item(item(rings, level), i),
        item(item(rings, level), next),
        item(item(rings, level + 1), next),
        item(item(rings, level + 1), i),
      ]
      faces.push(oriented([a, b, c]), oriented([a, c, d]))
    }
  }
  return faces
}

const QUARTER = Math.PI / 2

export interface Extruded {
  /** m, the outline's own height toward the eye. This or `flatTop`. */
  readonly thickness: number | undefined
  /** The flat top's height toward the eye. */
  readonly flatTop: number | undefined
  readonly edgeRadius: number
  readonly fillet: number | undefined
  readonly draft: number
}

/**
 * An outline raised toward the eye: a hollow where it meets the surface, sides that lean in by the draft, a rounded
 * edge and a top. A top that follows the surface is that surface's own faces inside the outline, lifted, so it keeps
 * every curve of what it stands on; a flat one is filled level.
 */
export const extrude = (
  ring: Ring,
  shape: Extruded,
  plane: Plane,
  base: Base,
  under: { readonly faces: readonly Face[]; readonly layer: Layer } | undefined,
  pieces: { readonly edge: number; readonly fillet: number; readonly cell: number },
): Face[] => {
  const { draft } = shape
  const [sin, cos, tan] = [Math.sin(draft), Math.cos(draft), Math.tan(draft)]
  const stationsAt = (i: number): Station[] => {
    const height = shape.thickness ?? (shape.flatTop ?? 0) - base(item(ring.points, i)).height
    const hollow = Math.min(shape.fillet ?? 0, Math.max(0, height) / 2)
    const edge = Math.min(shape.edgeRadius, Math.max(0, height - hollow))
    const stations: Station[] = []
    // The hollow touches the surface and the side; its centre lies its own radius off both.
    const touch = hollow * (1 - sin)
    for (let k = 0; k < (hollow > 0 ? pieces.fillet : 0); k += 1) {
      const lean = QUARTER + ((draft - QUARTER) * k) / pieces.fillet
      stations.push({
        out: -touch * tan + hollow * cos - hollow * Math.cos(lean),
        lift: hollow - hollow * Math.sin(lean),
        lean,
      })
    }
    stations.push({ out: -touch * tan, lift: touch, lean: draft })
    // The edge's arc runs from the side's own lean to level; its centre is found from where the side ends.
    const centre = -(height - edge + edge * sin) * tan - edge * cos
    for (let k = 0; k <= pieces.edge; k += 1) {
      const lean = draft + ((QUARTER - draft) * k) / pieces.edge
      stations.push({ out: centre + edge * Math.cos(lean), lift: height - edge + edge * Math.sin(lean), lean })
    }
    return stations
  }
  const sides = wall(ring, stationsAt, plane, base)
  const rim = moved(ring, (i) => item(stationsAt(i), stationsAt(i).length - 1).out)
  const { thickness } = shape
  if (thickness !== undefined && under !== undefined) {
    const lifted = cutByOutline(under.faces, rim, under.layer).inside.map((face) =>
      face.map(({ position, normal }) => ({ position: add(position, scale(plane.eye, thickness)), normal })),
    )
    return [...sides, ...lifted]
  }
  const level = shape.flatTop ?? base(item(ring.points, 0)).height + (thickness ?? 0)
  const top = fill(rim, pieces.cell).map((piece) =>
    oriented(piece.map((at) => ({ position: plane.body(at, level), normal: plane.eye }))),
  )
  return [...sides, ...top]
}

/**
 * A hole sunk into a surface along an outline: the mouth rounded to `rim`, a wall `depth` deep along the view's axis,
 * and for a recess the floor, which is the surface's own faces inside the outline carried down. `cut` is the outline
 * the surface itself is cut away along, the mouth's outer edge.
 */
export const sink = (
  ring: Ring,
  hole: { readonly depth: number; readonly rim: number; readonly floored: boolean },
  plane: Plane,
  base: Base,
  under: { readonly faces: readonly Face[]; readonly layer: Layer },
  pieces: number,
): { readonly cut: P2[]; readonly walls: Face[]; readonly floor: Face[] } => {
  const rim = Math.min(hole.rim, hole.depth)
  const stations: Station[] = []
  // A mouth with no rounding is a square edge: the wall starts at the surface, facing in from its first point.
  if (rim === 0) stations.push({ out: 0, lift: 0, lean: Math.PI })
  for (let k = 0; k <= (rim > 0 ? pieces : -1); k += 1) {
    const lean = QUARTER + (QUARTER * k) / Math.max(1, pieces)
    stations.push({ out: rim + rim * Math.cos(lean), lift: -rim + rim * Math.sin(lean), lean })
  }
  stations.push({ out: 0, lift: -hole.depth, lean: Math.PI })
  const floor = hole.floored
    ? cutByOutline(under.faces, ring.points, under.layer).inside.map((face) =>
        face.map(({ position, normal }) => ({ position: add(position, scale(plane.eye, -hole.depth)), normal })),
      )
    : []
  return {
    cut: moved(ring, () => rim),
    walls: hole.depth > 0 ? wall(ring, () => stations, plane, base) : [],
    floor,
  }
}
