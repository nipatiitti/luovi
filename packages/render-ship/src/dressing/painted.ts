import { type Mesh, VERTEX_FLOATS } from '../mesh.ts'
import { item } from './curve.ts'
import type { Face } from './surface.ts'

// Faces with the finish they are painted in, and the ship renderer's mesh made of them: what the structure's parts
// and the fittings both end as.

export interface Painted {
  readonly faces: readonly Face[]
  /** The index of the finish among the dressing's, in the order the dressing names them. */
  readonly finish: number
  /**
   * The index of the direction the finish's grain or pattern runs along here, among the dressing's lays; the first,
   * fore and aft, where absent.
   */
  readonly lay?: number
}

/**
 * The faces as triangles in the ship's vertex, a corner shared wherever position, finish, normal and lay agree. A
 * vertex's material is `materialBase` plus the index of its finish, and its last float the index of its lay.
 */
export const meshOf = (painted: readonly Painted[], materialBase: number): Mesh => {
  const vertices: number[] = []
  const indices: number[] = []
  const seen = new Map<string, number>()
  const key = (values: readonly number[]): string => values.map((value) => Math.round(value * 1e6)).join(',')
  for (const { faces, finish, lay } of painted) {
    for (const face of faces) {
      const corners = face.map(({ position, normal }) => {
        const packed = [...position, materialBase + finish, ...normal, lay ?? 0]
        const id = key(packed)
        const known = seen.get(id)
        if (known !== undefined) return known
        const index = vertices.length / VERTEX_FLOATS
        vertices.push(...packed)
        seen.set(id, index)
        return index
      })
      for (let k = 1; k + 1 < corners.length; k += 1) {
        indices.push(item(corners, 0), item(corners, k), item(corners, k + 1))
      }
    }
  }
  return { vertices: Float32Array.from(vertices), indices: Uint32Array.from(indices) }
}
