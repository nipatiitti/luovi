// The one vertex every part of a ship is drawn with, in the body frame of the drawing (x forward, y port, z up, m), and
// the two ways a surface becomes triangles: a grid of rows and columns, and a fan closing a ring. Normals are found
// from the triangles, area weighted, so every surface shades smoothly across its own vertices and creases where two
// surfaces meet.

export type Vec3 = readonly [number, number, number]

/** What a vertex is painted with; the shader turns each into an albedo from the render settings. */
export const MATERIAL = { hull: 0, deck: 1, blade: 2, spar: 3, sail: 4 } as const
export type Material = (typeof MATERIAL)[keyof typeof MATERIAL]

/** Floats per vertex: position and material, then normal and one unused float, as the WGSL `Vertex` lays them out. */
export const VERTEX_FLOATS = 8

/** A triangle mesh in the body frame: VERTEX_FLOATS per vertex, three indices a triangle. */
export interface Mesh {
  readonly vertices: Float32Array<ArrayBuffer>
  readonly indices: Uint32Array<ArrayBuffer>
}

/** A mesh being built: growing lists, finished into typed arrays once. */
export interface MeshBuilder {
  readonly vertices: number[]
  readonly indices: number[]
}

export const meshBuilder = (): MeshBuilder => ({ vertices: [], indices: [] })

export const finishMesh = (builder: MeshBuilder): Mesh => ({
  vertices: Float32Array.from(builder.vertices),
  indices: Uint32Array.from(builder.indices),
})

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** The unit vector along `a`, or `fallback` where `a` has no length (a degenerate triangle, a point of a sail's head). */
export const normalize = (a: Vec3, fallback: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length > 0 ? scale(a, 1 / length) : fallback
}

const pushVertex = (builder: MeshBuilder, position: Vec3, normal: Vec3, material: Material): number => {
  const index = builder.vertices.length / VERTEX_FLOATS
  builder.vertices.push(position[0], position[1], position[2], material, normal[0], normal[1], normal[2], 0)
  return index
}

/**
 * A surface through `rows` of points, every row as long: quads between neighbouring rows and columns, two triangles
 * each. Its normals face the side `outward` points to (the surface's whole vector area is turned that way), which keeps
 * a hull side's normals out of the hull whichever way its stations and outlines run.
 */
export const addGrid = (
  builder: MeshBuilder,
  rows: readonly (readonly Vec3[])[],
  material: Material,
  outward: Vec3,
): void => {
  const columns = rows[0]?.length ?? 0
  const at = (i: number, k: number): Vec3 => rows[i]?.[k] ?? [0, 0, 0]
  const sums = rows.map(() => Array.from({ length: columns }, (): Vec3 => [0, 0, 0]))
  const accumulate = (i: number, k: number, normal: Vec3): void => {
    const row = sums[i]
    if (row !== undefined) row[k] = add(row[k] ?? [0, 0, 0], normal)
  }
  let area: Vec3 = [0, 0, 0]
  for (let i = 0; i + 1 < rows.length; i += 1) {
    for (let k = 0; k + 1 < columns; k += 1) {
      // Twice the quad's vector area, from its diagonals.
      const normal = cross(sub(at(i + 1, k + 1), at(i, k)), sub(at(i, k + 1), at(i + 1, k)))
      area = add(area, normal)
      for (const [di, dk] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ] as const)
        accumulate(i + di, k + dk, normal)
    }
  }
  const sense = dot(area, outward) < 0 ? -1 : 1
  const first = builder.vertices.length / VERTEX_FLOATS
  rows.forEach((row, i) => {
    row.forEach((point, k) => {
      pushVertex(builder, point, normalize(scale(sums[i]?.[k] ?? [0, 0, 0], sense), outward), material)
    })
  })
  for (let i = 0; i + 1 < rows.length; i += 1) {
    for (let k = 0; k + 1 < columns; k += 1) {
      const a = first + i * columns + k
      const b = a + columns
      builder.indices.push(a, b, b + 1, a, b + 1, a + 1)
    }
  }
}

/** A flat ring closed by a fan of triangles from `centre`, every vertex with the one normal. */
export const addFan = (
  builder: MeshBuilder,
  ring: readonly Vec3[],
  centre: Vec3,
  normal: Vec3,
  material: Material,
): void => {
  const middle = pushVertex(builder, centre, normal, material)
  const first = middle + 1
  for (const point of ring) pushVertex(builder, point, normal, material)
  ring.forEach((_, k) => {
    builder.indices.push(middle, first + k, first + ((k + 1) % ring.length))
  })
}

/**
 * `mesh` with no triangle's edge longer than `longest`, m: every triangle that has a longer one is cut in two through
 * the middle of its longest edge, and so on. What is found at the corners of a mesh and drawn evenly between them,
 * such as the sky each corner sees, then follows the surface as closely as that length. A new corner takes its place
 * and its normal half way between the edge's two and the rest from the first of them; two triangles that share an
 * edge both cut it at its middle, so no gap opens between them.
 */
export const refined = (mesh: Mesh, longest: number): Mesh => {
  const vertices = [...mesh.vertices]
  const indices: number[] = []
  const middles = new Map<string, number>()
  const at = (index: number, k: number): number => vertices[index * VERTEX_FLOATS + k] ?? 0
  const lengthOf = (a: number, b: number): number =>
    Math.hypot(at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2))
  const middleOf = (a: number, b: number): number => {
    const key = a < b ? `${String(a)} ${String(b)}` : `${String(b)} ${String(a)}`
    const known = middles.get(key)
    if (known !== undefined) return known
    const normal = normalize(
      [at(a, 4) + at(b, 4), at(a, 5) + at(b, 5), at(a, 6) + at(b, 6)],
      [at(a, 4), at(a, 5), at(a, 6)],
    )
    const index = vertices.length / VERTEX_FLOATS
    vertices.push(
      (at(a, 0) + at(b, 0)) / 2,
      (at(a, 1) + at(b, 1)) / 2,
      (at(a, 2) + at(b, 2)) / 2,
      at(a, 3),
      ...normal,
      at(a, 7),
    )
    middles.set(key, index)
    return index
  }
  const waiting: [number, number, number][] = []
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    waiting.push([mesh.indices[i] ?? 0, mesh.indices[i + 1] ?? 0, mesh.indices[i + 2] ?? 0])
  }
  for (let triangle = waiting.pop(); triangle !== undefined; triangle = waiting.pop()) {
    const [a, b, c] = triangle
    const lengths = [lengthOf(a, b), lengthOf(b, c), lengthOf(c, a)]
    const most = Math.max(...lengths)
    if (most <= longest) {
      indices.push(a, b, c)
      continue
    }
    // Turned so that its longest edge runs from `from` to `to`, the way round kept.
    const [from, to, apex] = most === lengths[0] ? [a, b, c] : most === lengths[1] ? [b, c, a] : [c, a, b]
    const middle = middleOf(from, to)
    waiting.push([from, middle, apex], [middle, to, apex])
  }
  return { vertices: Float32Array.from(vertices), indices: Uint32Array.from(indices) }
}
