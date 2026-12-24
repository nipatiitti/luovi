import type { Dressing, DressingFitting } from '@luovi/core'
import type { Mesh } from '../mesh.ts'
import { blockOf } from './block.ts'
import { camCleatOf, hornCleatOf } from './cleat.ts'
import { bullseyeOf, eyeOf } from './eye.ts'
import { hookPlateOf, lampOf, tubeOf } from './fixtures.ts'
import { defaultFittingDetail, type Drawn, type FittingDetail } from './hardware.ts'
import { meshOf } from './painted.ts'
import { plateOf } from './plate.ts'
import { sheaveBoxOf } from './sheavebox.ts'
import type { Hand } from './solved.ts'
import { mirrorFaces } from './surface.ts'
import { carOf, trackOf } from './track.ts'
import { winchOf } from './winch.ts'

// A dressing's fittings as meshes, each in its own frame: the origin at its mount point, +x forward, +y to port, +z
// up out of what it stands on. No pose is in a vertex, so one mesh serves wherever the fitting stands this frame.
// Pure and free of the GPU, as the structure's expander is.

export interface FittingMesh {
  readonly id: string
  readonly kind: DressingFitting['kind']
  /** 1 as written; -1 the mirror image, whose mesh is the written one reflected in its own frame's y. */
  readonly hand: Hand
  /** The sail set it is rigged with, drawn when that set is bent on; undefined when it is always there. */
  readonly sailSet: string | undefined
  readonly mesh: Mesh
}

export interface ExpandedFittings {
  readonly meshes: readonly FittingMesh[]
  /** Fittings of a kind, or of a shape of their kind, that is not drawn yet, by id. Their ports and poses still hold. */
  readonly notBuilt: readonly string[]
}

const drawn = (fitting: DressingFitting, detail: FittingDetail): Drawn | undefined => {
  switch (fitting.kind) {
    case 'block':
      return blockOf(fitting, detail)
    case 'track':
      return trackOf(fitting, detail)
    case 'car':
      return carOf(fitting, detail)
    case 'plate':
      return plateOf(fitting, detail)
    case 'camCleat':
      return camCleatOf(fitting, detail)
    case 'sheaveBox':
      return sheaveBoxOf(fitting, detail)
    case 'bullseye':
      return bullseyeOf(fitting, detail)
    case 'eye':
      return eyeOf(fitting, detail)
    case 'winch':
      return winchOf(fitting, detail)
    case 'hookPlate':
      return hookPlateOf(fitting, detail)
    case 'tube':
      return tubeOf(fitting, detail)
    case 'hornCleat':
      return hornCleatOf(fitting, detail)
    case 'lamp':
      return lampOf(fitting, detail)
  }
}

/**
 * One mesh for each fitting and hand. `finishes` is the expanded structure's list, so that a fitting's material is
 * the same index its finish has on the structure: `materialBase` plus the finish's place in the dressing.
 */
export const expandFittings = (
  dressing: Dressing,
  finishes: readonly { readonly name: string }[],
  options: { readonly detail?: FittingDetail; readonly materialBase?: number } = {},
): ExpandedFittings => {
  const detail = options.detail ?? defaultFittingDetail
  const materialBase = options.materialBase ?? 0
  const finishOf = (name: string, id: string): number => {
    const index = finishes.findIndex((finish) => finish.name === name)
    if (index < 0) throw new Error(`Expected the finish ${name} of ${id} among the dressing's finishes`)
    return index
  }
  const meshes: FittingMesh[] = []
  const notBuilt: string[] = []
  for (const fitting of dressing.fittings) {
    const shape = drawn(fitting, detail)
    if (shape === undefined) {
      notBuilt.push(fitting.id)
      continue
    }
    const [body, metal] = [finishOf(fitting.finish, fitting.id), finishOf(fitting.metal ?? fitting.finish, fitting.id)]
    const { id, kind, sailSet } = fitting
    const hands: readonly Hand[] = fitting.mirror ? [1, -1] : [1]
    for (const hand of hands) {
      // A winch's turn and a drum's sense belong to its ports and its rope, which the reflection of a mesh leaves alone.
      const faces = hand === 1 ? shape : { body: mirrorFaces(shape.body), metal: mirrorFaces(shape.metal) }
      const named = (shape.named ?? []).map((part) => ({
        faces: hand === 1 ? part.faces : mirrorFaces(part.faces),
        finish: finishOf(part.finish, id),
      }))
      const painted = [{ faces: faces.body, finish: body }, { faces: faces.metal, finish: metal }, ...named]
      meshes.push({ id, kind, hand, sailSet, mesh: meshOf(painted, materialBase) })
    }
  }
  return { meshes, notBuilt }
}
