import type { RigDefinition } from '@luovi/core'
import type { TurningBlade } from './hull.ts'
import { add, cross, dot, MATERIAL, type Material, normalize, scale, sub, VERTEX_FLOATS, type Vec3 } from './mesh.ts'
import type { RenderShipSettings } from './settings.ts'

// What moves on a ship each frame, written as a plain triangle list in the body frame: the blades the helm turns, the
// spars along the lines the simulation bent them to, the lines through the rig nodes it placed, and the sails through
// the strip corners it placed, each strip bellied along its section's arc. The shapes are the derived buffer's own;
// nothing here moves a node, bends a spar or shapes a sail.

/** A line's path as a run of round segments through rig nodes. */
interface Line {
  /** Indices into the composed rig's nodes. */
  readonly nodes: readonly number[]
}

/** How one ship's moving parts are drawn, fixed at load: the spars, which nodes each line runs through, and the sails. */
export interface RigPlan {
  readonly turning: readonly TurningBlade[]
  /** m, each spar's radius, in the composed rig's order. */
  readonly sparRadii: readonly number[]
  /** Points the derived buffer gives each spar's line. */
  readonly sparPoints: number
  readonly lines: readonly Line[]
  readonly lineRadius: number
  readonly sailCount: number
  readonly stripsPerSail: number
  readonly sides: number
  /** Pieces a strip's arc is drawn in across its chord; the roach past it is one more. */
  readonly sailSegments: number
  /** Vertices the frame writes, the same every frame. */
  readonly vertexCount: number
}

/** The plan for a composed rig whose derived strips number `stripCount` and spar lines `sparWords` words. */
export const rigPlan = (
  rig: RigDefinition,
  stripCount: number,
  sparWords: number,
  turning: readonly TurningBlade[],
  settings: RenderShipSettings,
): RigPlan => {
  const index = new Map(rig.nodes.map((node, i) => [node.id, i]))
  const at = (id: string): number => {
    const found = index.get(id)
    if (found === undefined) throw new RangeError(`The rig has no node ${id}`)
    return found
  }
  const sparPoints = rig.spars.length === 0 ? 0 : sparWords / (3 * rig.spars.length)
  if (!Number.isInteger(sparPoints) || (rig.spars.length > 0 && sparPoints < 2)) {
    throw new RangeError(
      `${String(sparWords)} words are no line of points for each of ${String(rig.spars.length)} spars`,
    )
  }
  const lines: Line[] = rig.lines.map((line) => ({ nodes: line.path.map(at) }))
  const sailCount = rig.sails.length
  const stripsPerSail = sailCount === 0 ? 0 : stripCount / sailCount
  if (!Number.isInteger(stripsPerSail)) {
    throw new RangeError(`${String(stripCount)} strips do not divide among ${String(sailCount)} sails`)
  }
  const segments = rig.spars.length * (sparPoints - 1) + lines.reduce((sum, line) => sum + line.nodes.length - 1, 0)
  const blades = turning.reduce((sum, blade) => sum + blade.mesh.indices.length, 0)
  return {
    turning,
    sparRadii: rig.spars.map((spar) => spar.diameter.value / 2),
    sparPoints,
    lines,
    lineRadius: settings.lineDiameter / 2,
    sailCount,
    stripsPerSail,
    sides: settings.roundSides,
    sailSegments: settings.sailSegments,
    // A sail is two rows of quads a strip, each a quad per piece of its arc and one for its roach.
    vertexCount: blades + 6 * settings.roundSides * segments + 12 * (settings.sailSegments + 1) * stripCount,
  }
}

/** Writes vertices one after another into a caller-owned array. */
interface Writer {
  vertex(position: Vec3, normal: Vec3, material: Material): void
}

const writer = (out: Float32Array): Writer => {
  let at = 0
  return {
    vertex: (position, normal, material) => {
      out[at] = position[0]
      out[at + 1] = position[1]
      out[at + 2] = position[2]
      out[at + 3] = material
      out[at + 4] = normal[0]
      out[at + 5] = normal[1]
      out[at + 6] = normal[2]
      at += VERTEX_FLOATS
    },
  }
}

const point = (values: Float64Array, i: number): Vec3 => [
  values[3 * i] ?? 0,
  values[3 * i + 1] ?? 0,
  values[3 * i + 2] ?? 0,
]

/** An open tube of `sides` facets from a to b, every facet two triangles; a zero-length segment writes it collapsed. */
const writeTube = (write: Writer, a: Vec3, b: Vec3, radius: number, sides: number, material: Material): void => {
  const axis = normalize(sub(b, a), [0, 0, 1])
  // Any direction not along the axis starts the ring.
  const across = normalize(cross(axis, Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), [1, 0, 0])
  const around = cross(axis, across)
  const ring = Array.from({ length: sides + 1 }, (_, j): Vec3 => {
    const angle = (2 * Math.PI * j) / sides
    return add(scale(across, Math.cos(angle)), scale(around, Math.sin(angle)))
  })
  for (let j = 0; j < sides; j += 1) {
    const n0 = ring[j] ?? across
    const n1 = ring[j + 1] ?? across
    const a0 = add(a, scale(n0, radius))
    const a1 = add(a, scale(n1, radius))
    const b0 = add(b, scale(n0, radius))
    const b1 = add(b, scale(n1, radius))
    write.vertex(a0, n0, material)
    write.vertex(b0, n0, material)
    write.vertex(b1, n1, material)
    write.vertex(a0, n0, material)
    write.vertex(b1, n1, material)
    write.vertex(a1, n1, material)
  }
}

/** One section of a sail as drawn: points from edge A along the arc to its end, then the corner on edge B. */
interface Section {
  readonly points: readonly Vec3[]
  /** Unit directions along the cloth from edge A toward edge B, one per point; the last is the roach's. */
  readonly tangents: readonly Vec3[]
}

/**
 * The circular arc of signed camber `camber` (depth over chord) from `a` to `end`, bulging square to its chord toward
 * `facing`, in `segments` pieces of equal arc length, then flat to `b`. An arc whose half angle is theta has camber
 * tan(theta / 2) / 2, the rig model's own arcCamber.
 */
const section = (a: Vec3, end: Vec3, b: Vec3, camber: number, facing: Vec3, segments: number): Section => {
  const chord = sub(end, a)
  const width = Math.hypot(chord[0], chord[1], chord[2])
  const along = normalize(chord, normalize(sub(b, a), [1, 0, 0]))
  const across = normalize(sub(facing, scale(along, dot(facing, along))), facing)
  const half = 2 * Math.atan(2 * camber)
  const points: Vec3[] = []
  const tangents: Vec3[] = []
  for (let j = 0; j <= segments; j += 1) {
    // The angle from the arc's middle runs from -half to half, so equal steps of it are equal lengths of cloth.
    const angle = half * ((2 * j) / segments - 1)
    const flat = Math.abs(half) < 1e-9
    const radius = flat ? 0 : width / (2 * Math.sin(half))
    const x = flat ? (width * j) / segments : width / 2 + radius * Math.sin(angle)
    const y = flat ? 0 : radius * (Math.cos(angle) - Math.cos(half))
    points.push(add(a, add(scale(along, x), scale(across, y))))
    tangents.push(add(scale(along, Math.cos(angle)), scale(across, -Math.sin(angle))))
  }
  points.push(b)
  tangents.push(along)
  return { points, tangents }
}

const mean = (a: Vec3, b: Vec3): Vec3 => scale(add(a, b), 0.5)

/**
 * Writes one sail as rows of sections from foot to head: each strip's own section across its middle, where the rig
 * model takes it, and at each rung between two strips the mean of theirs, so the cloth runs on unbroken from strip to
 * strip; the foot and the head take their one strip's. Each section bows along its arc and its roach stands flat past
 * it. Every point's normal is square to the cloth's run across and up the sail there, so the belly shades as it curves
 * away from the light.
 */
const writeSail = (
  write: Writer,
  strips: Float64Array,
  sections: Float64Array,
  first: number,
  count: number,
  segments: number,
): void => {
  const corner = (s: number, c: number): Vec3 => point(strips, 4 * (first + s) + c)
  // The arc's end on a rung: its share of the way from the corner on edge A to the corner on edge B.
  const arcEnd = (s: number, upper: number): Vec3 => {
    const a = corner(s, 2 * upper)
    return add(a, scale(sub(corner(s, 2 * upper + 1), a), sections[3 * (first + s) + 1 + upper] ?? 1))
  }
  // The side each strip's camber is taken toward: its corners across, crossed with its edges up.
  const facing = Array.from({ length: count }, (_, s): Vec3 =>
    normalize(
      cross(
        add(sub(corner(s, 1), corner(s, 0)), sub(corner(s, 3), corner(s, 2))),
        add(sub(corner(s, 2), corner(s, 0)), sub(corner(s, 3), corner(s, 1))),
      ),
      [0, 1, 0],
    ),
  )
  const camber = (s: number): number => sections[3 * (first + s)] ?? 0
  const rows: Section[] = []
  for (let r = 0; r <= count; r += 1) {
    // Rung r is the lower rung of strip r, and the upper rung of strip r - 1 at the head.
    const own = Math.min(r, count - 1)
    const upper = r === count ? 1 : 0
    const between = r > 0 && r < count
    const bulge = between ? normalize(add(facing[r - 1] ?? [0, 1, 0], facing[r] ?? [0, 1, 0]), [0, 1, 0]) : facing[own]
    rows.push(
      section(
        corner(own, 2 * upper),
        arcEnd(own, upper),
        corner(own, 2 * upper + 1),
        between ? 0.5 * (camber(r - 1) + camber(r)) : camber(own),
        bulge ?? [0, 1, 0],
        segments,
      ),
    )
    if (r === count) break
    rows.push(
      section(
        mean(corner(r, 0), corner(r, 2)),
        mean(arcEnd(r, 0), arcEnd(r, 1)),
        mean(corner(r, 1), corner(r, 3)),
        camber(r),
        facing[r] ?? [0, 1, 0],
        segments,
      ),
    )
  }
  const last = rows.length - 1
  for (let i = 0; i < last; i += 1) {
    for (let j = 0; j <= segments; j += 1) {
      // The last piece is the roach, which runs in its own flat direction at both its ends.
      const roach = j === segments
      const vertex = (row: number, p: number): void => {
        const here = rows[row]
        const span = sub(
          rows[Math.min(row + 1, last)]?.points[p] ?? [0, 0, 1],
          rows[Math.max(row - 1, 0)]?.points[p] ?? [0, 0, 0],
        )
        const tangent = here?.tangents[roach ? segments + 1 : p] ?? [1, 0, 0]
        write.vertex(here?.points[p] ?? [0, 0, 0], normalize(cross(tangent, span), [0, 1, 0]), MATERIAL.sail)
      }
      vertex(i, j)
      vertex(i, j + 1)
      vertex(i + 1, j + 1)
      vertex(i, j)
      vertex(i + 1, j + 1)
      vertex(i + 1, j)
    }
  }
}

/** Writes the hinged blades turned by `helm` (rad, trailing edge to port positive) about their hinges. */
const writeTurning = (write: Writer, blade: TurningBlade, helm: number): void => {
  const { vertices, indices } = blade.mesh
  for (const v of indices) {
    const o = v * VERTEX_FLOATS
    // Trailing edge to port is a turn clockwise seen from above, so the blade turns by minus the helm.
    const angle = -helm * (blade.share[v] ?? 0)
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const x = (vertices[o] ?? 0) - blade.hingeX
    const y = vertices[o + 1] ?? 0
    const nx = vertices[o + 4] ?? 0
    const ny = vertices[o + 5] ?? 0
    write.vertex(
      [blade.hingeX + c * x - s * y, s * x + c * y, vertices[o + 2] ?? 0],
      [c * nx - s * ny, s * nx + c * ny, vertices[o + 6] ?? 0],
      MATERIAL.blade,
    )
  }
}

/** The derived buffer's rig regions of one ship, body frame (core's ShipRegions says what each holds). */
export interface RigShape {
  readonly nodes: Float64Array
  readonly strips: Float64Array
  readonly spars: Float64Array
  readonly sections: Float64Array
}

/**
 * Writes the frame's moving parts into `out`, plan.vertexCount vertices: the helm's blades, then every spar and line,
 * then every sail.
 */
export const writeRig = (plan: RigPlan, helm: number, shape: RigShape, out: Float32Array): void => {
  const write = writer(out)
  for (const blade of plan.turning) writeTurning(write, blade, helm)
  plan.sparRadii.forEach((radius, k) => {
    for (let j = 0; j + 1 < plan.sparPoints; j += 1) {
      const a = point(shape.spars, k * plan.sparPoints + j)
      const b = point(shape.spars, k * plan.sparPoints + j + 1)
      writeTube(write, a, b, radius, plan.sides, MATERIAL.spar)
    }
  })
  for (const line of plan.lines) {
    for (let k = 0; k + 1 < line.nodes.length; k += 1) {
      const a = point(shape.nodes, line.nodes[k] ?? 0)
      const b = point(shape.nodes, line.nodes[k + 1] ?? 0)
      writeTube(write, a, b, plan.lineRadius, plan.sides, MATERIAL.line)
    }
  }
  for (let s = 0; s < plan.sailCount; s += 1) {
    writeSail(write, shape.strips, shape.sections, s * plan.stripsPerSail, plan.stripsPerSail, plan.sailSegments)
  }
}
