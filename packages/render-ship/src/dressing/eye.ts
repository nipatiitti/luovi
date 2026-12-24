import type { DressingFitting } from '@luovi/core'
import { add, cross, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { item, unit2 } from './curve.ts'
import { disc, type Drawn, type FittingDetail, oblong, quarterOf, rod, slab } from './hardware.ts'
import { ringOf } from './outline.ts'
import { type Face, sizeable } from './surface.ts'
import { sweep } from './sweep.ts'

// The two rings: an eye, which a rope ends on, and a bullseye, which a rope passes through and bends on.

type Eye = Extract<DressingFitting, { kind: 'eye' }>
type Bullseye = Extract<DressingFitting, { kind: 'bullseye' }>

/**
 * An eye is a link of rod whose inside is as wide and as high as written, upright in the plane square to its normal,
 * the inside's foot at the origin. With no base it is the bare ring, as a shackle is. On a plate or a bolt the rod's
 * lower run lies under what the eye stands on, as a strap's legs and a bolt's shank do, and what shows is the bow;
 * the base takes its own thickness out of the eye's height.
 */
export const eyeOf = (eye: Eye, detail: FittingDetail): Drawn => {
  const { rodRadius, width, height, edgeRadius = 0 } = eye
  const normal = normalize(eye.normal, [0, 1, 0])
  // The link's own up is the fitting's made square to the normal; an eye that lies flat has its height along x.
  const up = normalize(sub([0, 0, 1], scale(normal, normal[2])), [1, 0, 0])
  const side = cross(up, normal)
  const inner = Math.min(width, height) / 2
  const link = ringOf(
    oblong([0, 0], [1, 0], [width + 2 * rodRadius, height + 2 * rodRadius], inner + rodRadius),
    quarterOf(inner + rodRadius, detail),
  ).points
  // Where two corners' arcs meet, each ends on the same point, which a rod's line may hold only once.
  const line = link
    .filter((point, i) => {
      const before = item(link, (i + link.length - 1) % link.length)
      return Math.hypot(point[0] - before[0], point[1] - before[1]) > 1e-9
    })
    .map(([u, v]): Vec3 => add([0, 0, height / 2], add(scale(side, u), scale(up, v))))
  const body: Face[] = rod(line, true, rodRadius, normal, detail)
  // The contract names the base and gives it no size, so it follows from the rod: a plate or a collar as thick as the
  // rod's radius, and screws whose heads are as broad as the rod.
  if (eye.base === 'bolt') {
    const axis = { point: [0, 0, 0], direction: [0, 0, 1] } as const
    body.push(...disc(axis, 3 * rodRadius, [0, rodRadius], edgeRadius, detail, false))
  }
  if (eye.base !== 'plate') return { body, metal: [] }
  // An oval plate under the link, a screw beyond each foot: each end is round about its screw and stands a head's
  // breadth clear of it all round, and a head lies its own breadth from the link's foot.
  const across = unit2([side[0], side[1]], [1, 0])
  const screwAt = width / 2 + 2 * rodRadius + 2 * rodRadius
  const plate = oblong([0, 0], across, [2 * screwAt + 4 * rodRadius, 4 * rodRadius], 2 * rodRadius)
  body.push(...slab(plate, 'above', [0, rodRadius], edgeRadius, detail))
  const heads = [1, -1].flatMap((end) => {
    const axis = { point: [end * across[0] * screwAt, end * across[1] * screwAt, 0], direction: [0, 0, 1] } as const
    // A head is a button half as high as its radius, rounded over its whole height, as a plate's rivets are drawn.
    return disc(axis, rodRadius, [rodRadius, (3 * rodRadius) / 2], rodRadius / 2, detail, false)
  })
  return { body, metal: heads }
}

/**
 * A bullseye is a ring about its axis: the bore inside, its mouths rounded to the lip, the outer diameter outside.
 * Lying flat it is as thick as it is high; standing, the contract gives it no thickness and it has the least that
 * holds its two lips. One that stands clear of its base is carried on a post. A ring with nothing between its bore
 * and its outside has no shape.
 */
export const bullseyeOf = (eye: Bullseye, detail: FittingDetail): Drawn | undefined => {
  const { bore, outerDiameter, height, lipRadius, opening, edgeRadius = 0 } = eye
  const wall = (outerDiameter - bore) / 2
  if (!(wall > 0)) return undefined
  const axis = normalize(eye.axis, [0, 0, 1])
  const centre = eye.at ?? [0, 0, height / 2]
  const thick = Math.max(2 * lipRadius, Math.abs(axis[2]) * height)
  const middle = (outerDiameter + bore) / 4
  // Toward the base in the ring's own plane; a ring that lies flat has no such way, and opens forward.
  const down = normalize(sub(scale(axis, axis[2]), [0, 0, 1]), [-1, 0, 0])
  const beside = cross(axis, down)
  const section = ringOf(
    [
      { at: [-wall / 2, -thick / 2], radius: lipRadius },
      { at: [wall / 2, -thick / 2], radius: edgeRadius },
      { at: [wall / 2, thick / 2], radius: edgeRadius },
      { at: [-wall / 2, thick / 2], radius: lipRadius },
    ],
    quarterOf(lipRadius, detail),
  )
  // An open fairlead's gap is measured across the bore and faces away from the base.
  const gap = opening > 0 ? 2 * Math.asin(Math.min(1, opening / bore)) : 0
  const pieces = 4 * quarterOf(outerDiameter / 2, detail)
  const line = Array.from({ length: gap > 0 ? pieces + 1 : pieces }, (_, k): Vec3 => {
    const angle = gap / 2 + ((2 * Math.PI - gap) * k) / pieces
    return add(centre, scale(add(scale(down, -Math.cos(angle)), scale(beside, -Math.sin(angle))), middle))
  })
  const end = gap > 0 ? edgeRadius : undefined
  const body: Face[] = sweep(
    section,
    line,
    gap === 0,
    { up: axis, endScale: 1, start: end, end },
    { edge: detail.edgePieces, cell: Math.max(wall, thick) },
  ).filter(sizeable)
  const lowest = centre[2] + (down[2] * outerDiameter) / 2 - (Math.abs(axis[2]) * thick) / 2
  if (lowest > 0) {
    const foot = add(centre, scale(down, middle))
    body.push(...rod([[foot[0], foot[1], 0], foot], false, thick / 2, beside, detail))
  }
  return { body, metal: [] }
}
