import type { DressingFitting } from '@luovi/core'
import { add, normalize, scale } from '../mesh.ts'
import { type P2, unit2 } from './curve.ts'
import { type Drawn, type FittingDetail, oblong, pierced, quarterOf, sheave, slab, spaced } from './hardware.ts'
import { ringOf } from './outline.ts'
import type { Face } from './surface.ts'

// Sheaves let into a spar or a deck. What shows of the box is its sheaves and, where it has one, the plate round its
// slot; the slot's walls are inside what the box is let into, whose surface is the structure's to cut.

type SheaveBox = Extract<DressingFitting, { kind: 'sheaveBox' }>

export const sheaveBoxOf = (box: SheaveBox, detail: FittingDetail): Drawn => {
  const { sheaves, pitch = 0, sheaveDiameter, grooveRadius, sheaveAt, slotLength, slotWidth, plate } = box
  const axis = normalize(box.axis, [0, 1, 0])
  // The sheaves fill the slot from wall to wall, each with what their pitch leaves it of the slot's width.
  const room = slotWidth - (sheaves - 1) * pitch
  const thickness = room > 0 ? room : 2 * (sheaveDiameter / 2 - grooveRadius)
  const body: Face[] = []
  for (let i = 0; i < sheaves; i += 1) {
    const at = { point: add(sheaveAt, scale(axis, spaced(sheaves, pitch, i))), direction: axis }
    body.push(...sheave(at, sheaveDiameter / 2, grooveRadius, thickness, detail, true))
  }
  if (plate === undefined) return { body, metal: [] }
  const { thickness: high } = plate
  const { edgeRadius = 0 } = box
  // The slot runs the way the rope does, square to the sheaves' axis, and its ends are round as a cutter leaves them.
  const along: P2 = unit2([axis[1], -axis[0]], [1, 0])
  const slot = oblong([sheaveAt[0], sheaveAt[1]], along, [slotLength, slotWidth], slotWidth / 2)
  const cover = slab(oblong([0, 0], [1, 0], plate.size, edgeRadius), 'above', [0, high], edgeRadius, detail)
  body.push(...pierced(cover, ringOf(slot, quarterOf(slotWidth / 2, detail)), high, high))
  return { body, metal: [] }
}
