import type { RigDefinition } from '@luovi/core'
import type { TurningBlade } from './hull.ts'
import { add, cross, dot, MATERIAL, type Material, normalize, scale, sub, VERTEX_FLOATS, type Vec3 } from './mesh.ts'
import type { RopeStyle, RopeWriter } from './ropes.ts'
import type { RenderShipSettings } from './settings.ts'

// What moves on a ship each frame, in the body frame. The blades the helm turns, the spars along the lines the
// simulation bent them to and the sails through the strip corners it placed, each strip bellied along its section's
// arc, are written as a plain triangle list. The lines no rope of the dressing is led for are written as ropes through
// the rig nodes it placed, for the rope renderer to draw. The shapes are the derived buffer's own; nothing here moves a
// node, bends a spar or shapes a sail.

/** A line's path as a rope straight from each rig node to the next. */
interface Line {
  /** Indices into the composed rig's nodes. */
  readonly nodes: readonly number[]
}

/**
 * A spar's section as it is drawn: an oval, which is a circle where its two widths are one. The spar carries the
 * section by the least turn that takes its axis at rest to its axis now, as it carries the fittings on its faces, so
 * an oval swings and bends with its spar and never rolls about it.
 */
export interface SparSection {
  /** m, half the section's width along `reference` and half its width square to that. */
  readonly halfWidths: readonly [number, number]
  /** Unit vectors in the body frame with the rig at rest: along the spar from heel to tip, and square to that. */
  readonly restAxis: Vec3
  readonly reference: Vec3
  /** m, how far short of its heel and of its tip the drawn tube stops; it is closed at both. */
  readonly ends: readonly [number, number]
}

/** How one ship's moving parts are drawn, fixed at load: the spars, which nodes each line runs through, and the sails. */
export interface RigPlan {
  readonly turning: readonly TurningBlade[]
  /** Each spar's section, in the composed rig's order. */
  readonly sparSections: readonly SparSection[]
  /** Points the derived buffer gives each spar's line. */
  readonly sparPoints: number
  /** The lines drawn straight from node to node: every line of the rig but those a rope of the dressing is led for. */
  readonly lines: readonly Line[]
  readonly sailCount: number
  readonly stripsPerSail: number
  readonly sides: number
  /** Pieces a strip's arc is drawn in across its chord; the roach past it is one more. */
  readonly sailSegments: number
  /** Vertices `writeRig` writes, the same every frame. */
  readonly vertexCount: number
}

/**
 * The plan for a composed rig whose derived strips number `stripCount` and spar lines `sparWords` words. `routed`
 * names the lines a rope of the dressing is led for (the route solver's `lines`): each is drawn by its rope with its
 * real parts, so the plan leaves it out and it does not show a second time as a straight rope from node to node.
 * `sections` gives the section of a spar that is not round, by its id; any other is a tube of the width its wind sees.
 */
export const rigPlan = (
  rig: RigDefinition,
  stripCount: number,
  sparWords: number,
  turning: readonly TurningBlade[],
  settings: RenderShipSettings,
  routed: readonly string[] = [],
  sections: ReadonlyMap<string, SparSection> = new Map(),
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
  const lines: Line[] = rig.lines
    .filter((line) => !routed.includes(line.id))
    .map((line) => ({ nodes: line.path.map(at) }))
  const sailCount = rig.sails.length
  const stripsPerSail = sailCount === 0 ? 0 : stripCount / sailCount
  if (!Number.isInteger(stripsPerSail)) {
    throw new RangeError(`${String(stripCount)} strips do not divide among ${String(sailCount)} sails`)
  }
  const segments = rig.spars.length * (sparPoints - 1)
  const blades = turning.reduce((sum, part) => sum + part.mesh.indices.length, 0)
  return {
    turning,
    sparSections: rig.spars.map((spar): SparSection => {
      const radius = spar.diameter.value / 2
      // A round section looks the same however it is turned, so any axes do for it.
      return (
        sections.get(spar.id) ?? {
          halfWidths: [radius, radius],
          restAxis: [0, 0, 1],
          reference: [1, 0, 0],
          ends: [0, 0],
        }
      )
    }),
    sparPoints,
    lines,
    sailCount,
    stripsPerSail,
    sides: settings.roundSides,
    sailSegments: settings.sailSegments,
    // A spar is a quad a facet a segment and a fan of triangles closing each end. A sail is two rows of quads a
    // strip, each a quad per piece of its arc and one for its roach.
    vertexCount:
      blades +
      6 * settings.roundSides * segments +
      2 * CAP_VERTICES(settings.roundSides) * rig.spars.length +
      12 * (settings.sailSegments + 1) * stripCount,
  }
}

/** Writes vertices one after another into a caller-owned array. */
interface Writer {
  vertex(position: Vec3, normal: Vec3, material: number): void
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

/** The least 1 + cosine a spar's turn is divided by, as the dressing's own carrying of a spar's fittings has it. */
const LEAST_TURN_DIVISOR = 1e-9

/** What stands in for a point an index does not reach, which nothing read within its own bounds ever needs. */
const ORIGIN: Vec3 = [0, 0, 0]

/** Vertices of the fan that closes one end of a tube of `sides` facets: a triangle for every corner but two. */
const CAP_VERTICES = (sides: number): number => 3 * Math.max(sides - 2, 0)

/** A point of a section's oval, from the spar's line, and the normal of the spar's surface there. */
interface Corner {
  readonly out: Vec3
  readonly normal: Vec3
}

/** The corners of `section` where the spar runs along `axis`, by their number round it. */
const ovalOf = (section: SparSection, axis: Vec3, sides: number): ((j: number) => Corner) => {
  const { restAxis, reference } = section
  const [along, square] = section.halfWidths
  // Rodrigues' turn about restAxis x axis, the least that takes one to the other. A segment laid back along its
  // spar at rest has no least turn; the bound keeps its section finite there.
  const about = cross(restAxis, axis)
  const cos = dot(restAxis, axis)
  const across = add(
    add(scale(reference, cos), cross(about, reference)),
    scale(about, dot(about, reference) / Math.max(1 + cos, LEAST_TURN_DIVISOR)),
  )
  const around = cross(axis, across)
  // The normal leans toward the narrow way as the oval's side flattens.
  return (j) => {
    const angle = (2 * Math.PI * j) / sides
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    return {
      out: add(scale(across, along * c), scale(around, square * s)),
      normal: normalize(add(scale(across, square * c), scale(around, along * s)), across),
    }
  }
}

/**
 * An open tube of `sides` facets from a to b with the oval `section`, every facet two triangles; a zero-length segment
 * writes it collapsed.
 */
const writeTube = (write: Writer, a: Vec3, b: Vec3, section: SparSection, sides: number, material: Material): void => {
  const corner = ovalOf(section, normalize(sub(b, a), section.restAxis), sides)
  let from = corner(0)
  for (let j = 0; j < sides; j += 1) {
    const to = corner(j + 1)
    const n0 = from.normal
    const n1 = to.normal
    const a0 = add(a, from.out)
    const a1 = add(a, to.out)
    const b0 = add(b, from.out)
    const b1 = add(b, to.out)
    write.vertex(a0, n0, material)
    write.vertex(b0, n0, material)
    write.vertex(b1, n1, material)
    write.vertex(a0, n0, material)
    write.vertex(b1, n1, material)
    write.vertex(a1, n1, material)
    from = to
  }
}

/** The flat end of a tube at `at`, facing along `outward`, a unit vector: a fan over the section's corners. */
const writeCap = (
  write: Writer,
  at: Vec3,
  outward: Vec3,
  section: SparSection,
  sides: number,
  material: Material,
): void => {
  const corner = ovalOf(section, outward, sides)
  const first = add(at, corner(0).out)
  for (let j = 1; j + 1 < sides; j += 1) {
    write.vertex(first, outward, material)
    write.vertex(add(at, corner(j).out), outward, material)
    write.vertex(add(at, corner(j + 1).out), outward, material)
  }
}

/**
 * A spar's line with `ends` m taken off its heel and its tip: as many points as it had, those within an end moved
 * along the line to where the end stops, so that the segments there have no length.
 */
const trimmed = (line: readonly Vec3[], ends: readonly [number, number]): Vec3[] => {
  const reached = [0]
  for (let j = 1; j < line.length; j += 1) {
    const [from, to] = [line[j - 1] ?? ORIGIN, line[j] ?? ORIGIN]
    reached.push((reached[j - 1] ?? 0) + Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]))
  }
  const length = reached[reached.length - 1] ?? 0
  // Ends that meet or pass each other leave nothing of the spar: both stop at their middle.
  const low = Math.min(ends[0], (length + ends[0] - ends[1]) / 2)
  const high = Math.max(length - ends[1], low)
  const at = (arc: number): Vec3 => {
    const after = Math.max(
      1,
      reached.findIndex((r) => r >= arc),
    )
    const [from, to] = [line[after - 1] ?? ORIGIN, line[after] ?? ORIGIN]
    const [r0, r1] = [reached[after - 1] ?? 0, reached[after] ?? 0]
    return add(from, scale(sub(to, from), r1 > r0 ? (arc - r0) / (r1 - r0) : 0))
  }
  return line.map((p, j) => {
    const arc = reached[j] ?? 0
    return arc < low ? at(low) : arc > high ? at(high) : p
  })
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
          rows[Math.max(row - 1, 0)]?.points[p] ?? ORIGIN,
        )
        const tangent = here?.tangents[roach ? segments + 1 : p] ?? [1, 0, 0]
        write.vertex(here?.points[p] ?? ORIGIN, normalize(cross(tangent, span), [0, 1, 0]), MATERIAL.sail)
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
 * Writes the frame's moving parts but the lines into `out`, plan.vertexCount vertices: the helm's blades, then every
 * spar, then every sail.
 */
export const writeRig = (plan: RigPlan, helm: number, shape: RigShape, out: Float32Array): void => {
  const write = writer(out)
  for (const blade of plan.turning) writeTurning(write, blade, helm)
  plan.sparSections.forEach((section, k) => {
    const whole = Array.from({ length: plan.sparPoints }, (_, j) => point(shape.spars, k * plan.sparPoints + j))
    const line = trimmed(whole, section.ends)
    for (let j = 0; j + 1 < line.length; j += 1) {
      writeTube(write, line[j] ?? ORIGIN, line[j + 1] ?? ORIGIN, section, plan.sides, MATERIAL.spar)
    }
    // Each end faces the way the spar's own line runs out of it there, which a trimmed end's flat segments have lost.
    const [heel, next] = [whole[0] ?? ORIGIN, whole[1] ?? ORIGIN]
    const [tip, last] = [whole[whole.length - 1] ?? ORIGIN, whole[whole.length - 2] ?? ORIGIN]
    const sides = plan.sides
    writeCap(write, line[0] ?? heel, normalize(sub(heel, next), section.restAxis), section, sides, MATERIAL.spar)
    writeCap(
      write,
      line[line.length - 1] ?? tip,
      normalize(sub(tip, last), section.restAxis),
      section,
      sides,
      MATERIAL.spar,
    )
  })
  for (let s = 0; s < plan.sailCount; s += 1) {
    writeSail(write, shape.strips, shape.sections, s * plan.stripsPerSail, plan.stripsPerSail, plan.sailSegments)
  }
}

/**
 * Writes every line of the plan as a rope through the rig nodes its path names, all of one `style`. A line carries no
 * haul in the derived buffer yet, so its pattern stays where it is on the rope.
 */
export const writeLines = (plan: RigPlan, nodes: Float64Array, style: RopeStyle, ropes: RopeWriter): void => {
  for (const line of plan.lines) {
    ropes.begin(style, 0)
    for (const node of line.nodes) ropes.point(nodes[3 * node] ?? 0, nodes[3 * node + 1] ?? 0, nodes[3 * node + 2] ?? 0)
  }
}
