import type { DressingFitting } from '@luovi/core'
import { normalize, scale, type Vec3 } from '../mesh.ts'
import type { P2 } from './curve.ts'
import { type Drawn, type FittingDetail, oblong, quarterOf, raised, rod, slab, spaced } from './hardware.ts'
import { ringOf, ringThrough } from './outline.ts'
import { type Face, sizeable } from './surface.ts'
import { pathThrough, sweep } from './sweep.ts'

// The plain fixtures: a plate of hooks, a tube and a lamp.

type HookPlate = Extract<DressingFitting, { kind: 'hookPlate' }>
type Tube = Extract<DressingFitting, { kind: 'tube' }>
type Lamp = Extract<DressingFitting, { kind: 'lamp' }>

/**
 * A plate with its hooks. A rope's eye sits at a hook's port, so the hook is drawn round that place: a rod that
 * stands out of the plate on the load's side of the port, aft of it, turns a quarter round about the port and runs on
 * forward over it, open toward +x. The contract gives the rod no size: it is as thick as twice the plate, and leaves
 * its own thickness for the eye that sits in it.
 */
export const hookPlateOf = (plate: HookPlate, detail: FittingDetail): Drawn => {
  const { length, width, thickness, hooks, pitch = 0, reach, edgeRadius = 0 } = plate
  const body: Face[] = slab(
    oblong([0, 0], [1, 0], [length, width], edgeRadius),
    'above',
    [0, thickness],
    edgeRadius,
    detail,
  )
  const round = 2 * thickness
  for (let i = 0; i < hooks; i += 1) {
    const x = -spaced(hooks, pitch, i)
    // The bend takes half of the run over the port, so the run is twice the bend's radius and the bend's centre the port.
    const line = pathThrough(
      [
        { at: [x - round, 0, thickness], radius: undefined },
        { at: [x - round, 0, reach + round], radius: round },
        { at: [x + round, 0, reach + round], radius: undefined },
      ],
      quarterOf(round, detail),
    )
    body.push(...rod(line, false, thickness, [0, 1, 0], detail))
  }
  return { body, metal: [] }
}

/**
 * A tube of an oval section from the origin to `to`: the section's first axis lies level and its second upright, both
 * square to the tube. Its end cap is its last length, of the fitting's metal, with the same section.
 */
export const tubeOf = (tube: Tube, detail: FittingDetail): Drawn => {
  const { section, to, tip = 0, edgeRadius = 0 } = tube
  const [broad, deep] = [section[0] / 2, section[1] / 2]
  const along = normalize(to, [1, 0, 0])
  // A tube that stands along z has no upright of its own to lay its section by, and takes the fitting's x.
  const up: Vec3 = Math.hypot(along[0], along[1]) > 1e-6 ? [0, 0, 1] : [1, 0, 0]
  const around = 4 * quarterOf(Math.max(broad, deep), detail)
  const oval = ringThrough(
    Array.from({ length: around }, (_, k): P2 => {
      const angle = (2 * Math.PI * k) / around
      return [broad * Math.cos(angle), deep * Math.sin(angle)]
    }),
  )
  const total = Math.hypot(to[0], to[1], to[2])
  const join = scale(along, Math.max(0, total - tip))
  const pieces = { edge: detail.edgePieces, cell: 2 * Math.max(broad, deep) }
  const capped = tip > 0
  const body = sweep(
    oval,
    [[0, 0, 0], join],
    false,
    { up, endScale: 1, start: 0, end: capped ? undefined : edgeRadius },
    pieces,
  )
  const cap = capped
    ? sweep(oval, [join, to], false, { up, endScale: 1, start: undefined, end: edgeRadius }, pieces)
    : []
  return { body: body.filter(sizeable), metal: cap.filter(sizeable) }
}

/**
 * A lamp is a housing with its lens over it, both of the oblong the lamp's length and width make, its ends round. The
 * contract gives neither a height of its own: the housing has the lower half and the lens the upper, domed as far as
 * its height and its ends allow. The lens is of the finish the lamp names for it.
 */
export const lampOf = (lamp: Lamp, detail: FittingDetail): Drawn => {
  const { length, width, height, edgeRadius = 0 } = lamp
  const round = Math.min(length, width) / 2
  const outline = oblong([0, 0], [1, 0], [length, width], round)
  const ring = ringOf(outline, quarterOf(round, detail))
  const dome = Math.min(height / 2, round)
  return {
    body: slab(outline, 'above', [0, height / 2], edgeRadius, detail),
    metal: [],
    named: [{ finish: lamp.lens, faces: raised(ring, 'above', [height / 2, height], dome, detail, true) }],
  }
}
