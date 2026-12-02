import type { RigDefinition } from '@luovi/core'
import type { TurningBlade } from './hull.ts'
import { add, cross, MATERIAL, type Material, normalize, scale, sub, VERTEX_FLOATS, type Vec3 } from './mesh.ts'
import type { RenderShipSettings } from './settings.ts'

// What moves on a ship each frame, written as a plain triangle list in the body frame: the blades the helm turns, the
// spars and lines through the rig nodes the simulation placed, and the sails through the strip corners it placed. The
// positions are the derived buffer's own; nothing here moves a node or shapes a sail.

/** A run of round segments through rig nodes: a spar's heel, the nodes on it in order, its tip; or a line's path. */
interface Round {
  /** Indices into the composed rig's nodes. */
  readonly nodes: readonly number[]
  readonly radius: number
  readonly material: Material
}

/** How one ship's moving parts are drawn, fixed at load: which nodes each round part runs through, and the sails. */
export interface RigPlan {
  readonly turning: readonly TurningBlade[]
  readonly rounds: readonly Round[]
  readonly sailCount: number
  readonly stripsPerSail: number
  readonly sides: number
  /** Vertices the frame writes, the same every frame. */
  readonly vertexCount: number
}

/**
 * The plan for a composed rig whose derived strips number `stripCount`, sail by sail. A spar is drawn through every node
 * that sits on it, in order from heel to tip, so a mast bent by the rig shows its bend where the rig puts its nodes.
 */
export const rigPlan = (
  rig: RigDefinition,
  stripCount: number,
  turning: readonly TurningBlade[],
  settings: RenderShipSettings,
): RigPlan => {
  const index = new Map(rig.nodes.map((node, i) => [node.id, i]))
  const at = (id: string): number => {
    const found = index.get(id)
    if (found === undefined) throw new RangeError(`The rig has no node ${id}`)
    return found
  }
  const spars: Round[] = rig.spars.map((spar) => {
    const along = rig.nodes
      .flatMap((node) => (node.kind === 'spar' && node.spar === spar.id ? [{ id: node.id, at: node.at }] : []))
      .sort((a, b) => a.at - b.at)
      .map((node) => at(node.id))
    return { nodes: [at(spar.heel), ...along, at(spar.tip)], radius: spar.diameter.value / 2, material: MATERIAL.spar }
  })
  const lines: Round[] = rig.lines.map((line) => ({
    nodes: line.path.map(at),
    radius: settings.lineDiameter / 2,
    material: MATERIAL.line,
  }))
  const sailCount = rig.sails.length
  const stripsPerSail = sailCount === 0 ? 0 : stripCount / sailCount
  if (!Number.isInteger(stripsPerSail)) {
    throw new RangeError(`${String(stripCount)} strips do not divide among ${String(sailCount)} sails`)
  }
  const rounds = [...spars, ...lines]
  const segments = rounds.reduce((sum, round) => sum + round.nodes.length - 1, 0)
  const blades = turning.reduce((sum, blade) => sum + blade.mesh.indices.length, 0)
  return {
    turning,
    rounds,
    sailCount,
    stripsPerSail,
    sides: settings.roundSides,
    vertexCount: blades + 6 * settings.roundSides * segments + 6 * stripCount,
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

/**
 * Writes one sail's strips: each strip its own four corners, two triangles, with a normal at each rung that the strips
 * either side of it share, so the cloth shades smoothly up its height as its twist turns it.
 */
const writeSail = (write: Writer, strips: Float64Array, first: number, count: number): void => {
  const corner = (strip: number, c: number): Vec3 => point(strips, 4 * strip + c)
  // Each strip's normal from its chord along the two rungs and its span along the two edges.
  const normals = Array.from({ length: count }, (_, s): Vec3 => {
    const strip = first + s
    const chord = add(sub(corner(strip, 1), corner(strip, 0)), sub(corner(strip, 3), corner(strip, 2)))
    const span = add(sub(corner(strip, 2), corner(strip, 0)), sub(corner(strip, 3), corner(strip, 1)))
    return normalize(cross(chord, span), [0, 1, 0])
  })
  const rung = (r: number): Vec3 => {
    const below = normals[r - 1]
    const above = normals[r]
    if (below === undefined) return above ?? [0, 1, 0]
    if (above === undefined) return below
    return normalize(add(below, above), above)
  }
  for (let s = 0; s < count; s += 1) {
    const strip = first + s
    const lower = rung(s)
    const upper = rung(s + 1)
    const a0 = corner(strip, 0)
    const b0 = corner(strip, 1)
    const a1 = corner(strip, 2)
    const b1 = corner(strip, 3)
    write.vertex(a0, lower, MATERIAL.sail)
    write.vertex(b0, lower, MATERIAL.sail)
    write.vertex(b1, upper, MATERIAL.sail)
    write.vertex(a0, lower, MATERIAL.sail)
    write.vertex(b1, upper, MATERIAL.sail)
    write.vertex(a1, upper, MATERIAL.sail)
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

/**
 * Writes the frame's moving parts into `out`, plan.vertexCount vertices: the helm's blades, then every spar and line,
 * then every sail. `nodes` is the derived buffer's rig node positions and `strips` its strip corners, both body frame.
 */
export const writeRig = (
  plan: RigPlan,
  helm: number,
  nodes: Float64Array,
  strips: Float64Array,
  out: Float32Array,
): void => {
  const write = writer(out)
  for (const blade of plan.turning) writeTurning(write, blade, helm)
  for (const round of plan.rounds) {
    for (let k = 0; k + 1 < round.nodes.length; k += 1) {
      const a = point(nodes, round.nodes[k] ?? 0)
      const b = point(nodes, round.nodes[k + 1] ?? 0)
      writeTube(write, a, b, round.radius, plan.sides, round.material)
    }
  }
  for (let s = 0; s < plan.sailCount; s += 1) writeSail(write, strips, s * plan.stripsPerSail, plan.stripsPerSail)
}
