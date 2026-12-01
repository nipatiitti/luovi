import type { Blade, HullBlock, HullStation } from '@luovi/core'
import {
  addFan,
  addGrid,
  finishMesh,
  MATERIAL,
  type Mesh,
  type MeshBuilder,
  meshBuilder,
  VERTEX_FLOATS,
  type Vec3,
} from './mesh.ts'
import type { RenderShipSettings } from './settings.ts'

// The hull block as triangles, in the drawing's body frame: the canoe body from its stations, both sides, closed across
// the top of the side and at both ends as the contract closes it (ADR 0016), and the blades as thin foils under it.
// There is no cabin trunk or cockpit in the contract, so she is drawn flush-decked.

/** A blade that turns about its hinge, kept apart so its vertices can be turned by the helm every frame. */
export interface TurningBlade {
  /** Unturned, body frame. */
  readonly mesh: Mesh
  /** m, body x of the vertical axis it turns about. */
  readonly hingeX: number
  /** Per vertex, the share of the helm's angle it turns by: 1 aft of the hinge, rising across it where it is spread. */
  readonly share: Float32Array
}

export interface HullMeshes {
  /** The canoe body and every blade that does not turn. */
  readonly fixed: Mesh
  readonly turning: readonly TurningBlade[]
}

/** The station's half outline, keel first, resampled to `count` points by its own index so stations of any count pair up. */
const resampled = (station: HullStation, count: number): readonly (readonly [number, number])[] => {
  const outline = station.outline
  if (outline.length === count) return outline
  return Array.from({ length: count }, (_, k) => {
    const t = (k * (outline.length - 1)) / (count - 1)
    const i = Math.min(Math.floor(t), outline.length - 2)
    const f = t - i
    const [y0, z0] = outline[i] ?? [0, 0]
    const [y1, z1] = outline[i + 1] ?? [0, 0]
    return [y0 + f * (y1 - y0), z0 + f * (z1 - z0)]
  })
}

/** z of the station's outline where it first reaches `y` out from the keel; its top where it never does. */
const outlineZ = (station: HullStation, y: number): number => {
  const outline = station.outline
  for (let k = 1; k < outline.length; k += 1) {
    const [y0, z0] = outline[k - 1] ?? [0, 0]
    const [y1, z1] = outline[k] ?? [0, 0]
    if (y1 >= y) return y1 === y0 ? z1 : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0)
  }
  return outline[outline.length - 1]?.[1] ?? 0
}

/** The canoe body's surface height at body (x, y), between the stations either side of x, so a blade's root meets it. */
const canoeZ = (stations: readonly HullStation[], x: number, y: number): number => {
  const aft = stations.findIndex((station) => station.x <= x)
  const after = stations[aft < 0 ? stations.length - 1 : aft]
  const before = stations[aft <= 0 ? 0 : aft - 1]
  if (after === undefined || before === undefined) return 0
  const zAfter = outlineZ(after, y)
  if (before.x === after.x) return zAfter
  return zAfter + ((outlineZ(before, y) - zAfter) * (x - after.x)) / (before.x - after.x)
}

/** z of the blade's lower edge at x, which runs forward to aft with x falling. */
const lowerEdgeZ = (blade: Blade, x: number): number => {
  const edge = blade.lowerEdge
  for (let k = 1; k < edge.length; k += 1) {
    const [x0, z0] = edge[k - 1] ?? [0, 0]
    const [x1, z1] = edge[k] ?? [0, 0]
    if (x >= x1) return x0 === x1 ? z1 : z0 + ((z1 - z0) * (x0 - x)) / (x0 - x1)
  }
  return edge[edge.length - 1]?.[1] ?? 0
}

/**
 * The picture's thickness form along a blade's chord, c from the leading edge 0 to the trailing edge 1: a blunt nose
 * and a fine tail, greatest a third of the way aft. The contract leaves the form to the hull law; this is the same
 * family, sqrt(c) (1 - c) scaled to peak at 1.
 */
const thicknessForm = (c: number): number => (c <= 0 || c >= 1 ? 0 : ((3 * Math.sqrt(3)) / 2) * Math.sqrt(c) * (1 - c))

/** The x the blade is drawn at: the corners of its lower edge and `samples` more spread evenly along its chord. */
const bladeStations = (blade: Blade, samples: number): readonly number[] => {
  const forward = blade.lowerEdge[0]?.[0] ?? 0
  const aft = blade.lowerEdge[blade.lowerEdge.length - 1]?.[0] ?? 0
  const even = Array.from({ length: samples + 1 }, (_, i) => forward + ((aft - forward) * i) / samples)
  const all = [...blade.lowerEdge.map(([x]) => x), ...even].sort((a, b) => b - a)
  return all.filter((x, i) => i === 0 || (all[i - 1] ?? x) - x > 1e-6)
}

/** The share of a hinged blade that turns at body x, as the contract has it: whole aft of `whole`, none forward of `from`. */
const turnShare = (hinge: NonNullable<Blade['hinge']>, x: number): number => {
  const span = hinge.whole - hinge.from
  if (span === 0) return x < hinge.from ? 1 : 0
  return Math.min(1, Math.max(0, (x - hinge.from) / span))
}

const addBlade = (builder: MeshBuilder, blade: Blade, stations: readonly HullStation[], samples: number): void => {
  const xs = bladeStations(blade, samples)
  const forward = xs[0] ?? 0
  const chord = forward - (xs[xs.length - 1] ?? 0)
  const sections = xs.map((x) => {
    const half = blade.halfThickness * thicknessForm(chord > 0 ? (forward - x) / chord : 0)
    const bottom = lowerEdgeZ(blade, x)
    // Up to the canoe body where the foil's own face meets it, so no gap shows at the root.
    return { x, half, bottom, top: Math.max(bottom, canoeZ(stations, x, half)) }
  })
  const side = (sign: number): Vec3[][] =>
    sections.map(({ x, half, bottom, top }) => [
      [x, sign * half, bottom],
      [x, sign * half, top],
    ])
  addGrid(builder, side(1), MATERIAL.blade, [0, 1, 0])
  addGrid(builder, side(-1), MATERIAL.blade, [0, -1, 0])
  addGrid(
    builder,
    sections.map(({ x, half, bottom }) => [
      [x, half, bottom],
      [x, -half, bottom],
    ]),
    MATERIAL.blade,
    [0, 0, -1],
  )
}

export const hullMeshes = (hull: HullBlock, settings: RenderShipSettings): HullMeshes => {
  const { stations } = hull
  const count = Math.max(...stations.map((station) => station.outline.length))
  const outlines = stations.map((station) => resampled(station, count))
  const side = (sign: number): Vec3[][] =>
    stations.map((station, i) => (outlines[i] ?? []).map(([y, z]): Vec3 => [station.x, sign * y, z]))

  const fixed = meshBuilder()
  addGrid(fixed, side(1), MATERIAL.hull, [0, 1, 0])
  addGrid(fixed, side(-1), MATERIAL.hull, [0, -1, 0])
  // Closed across the top of the side: a flat deck from sheer to sheer.
  addGrid(
    fixed,
    stations.map((station, i) => {
      const [y, z] = outlines[i]?.[count - 1] ?? [0, 0]
      return [
        [station.x, y, z],
        [station.x, -y, z],
      ]
    }),
    MATERIAL.deck,
    [0, 0, 1],
  )
  // The stem and transom ends: each end station's whole section, port up and starboard back down.
  const end = (index: number, normal: Vec3): void => {
    const station = stations[index]
    const outline = outlines[index]
    if (station === undefined || outline === undefined) return
    const ring: Vec3[] = [
      ...outline.map(([y, z]): Vec3 => [station.x, y, z]),
      ...outline
        .slice(1, -1)
        .reverse()
        .map(([y, z]): Vec3 => [station.x, -y, z]),
    ]
    const keel = outline[0]?.[1] ?? 0
    const top = outline[count - 1]?.[1] ?? 0
    addFan(fixed, ring, [station.x, 0, (keel + top) / 2], normal, MATERIAL.hull)
  }
  end(0, [1, 0, 0])
  end(stations.length - 1, [-1, 0, 0])

  const turning: TurningBlade[] = []
  for (const blade of hull.blades) {
    if (blade.hinge === undefined) {
      addBlade(fixed, blade, stations, settings.bladeSamples)
      continue
    }
    const own = meshBuilder()
    addBlade(own, blade, stations, settings.bladeSamples)
    const mesh = finishMesh(own)
    const { hinge } = blade
    const share = Float32Array.from({ length: mesh.vertices.length / VERTEX_FLOATS }, (_, v) =>
      turnShare(hinge, mesh.vertices[v * VERTEX_FLOATS] ?? 0),
    )
    turning.push({ mesh, hingeX: hinge.from, share })
  }
  return { fixed: finishMesh(fixed), turning }
}
