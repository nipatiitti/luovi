import type { DressingFitting } from '@luovi/core'
import type { Vec3 } from '../mesh.ts'
import { dot2, left, type P2, plus, unit2 } from './curve.ts'
import { circle, type Drawn, type FittingDetail, oblong, quarterOf, raised, rod, slab } from './hardware.ts'
import { ringOf } from './outline.ts'
import { type Face, sizeable } from './surface.ts'
import { pathThrough, sweep } from './sweep.ts'

// The two cleats. A cam cleat is a bed with two cams on it, each a heel round its pivot drawn out to a toothed nose,
// the noses meeting at the jaw and pointing the way the rope is hauled, so that a rope pulled back draws them shut.
// A horn cleat is a round bar with domed ends on a foot.

type CamCleat = Extract<DressingFitting, { kind: 'camCleat' }>
type HornCleat = Extract<DressingFitting, { kind: 'hornCleat' }>

export const camCleatOf = (cleat: CamCleat, detail: FittingDetail): Drawn => {
  const { length, width, height, jawHeight, edgeRadius = 0 } = cleat
  const [least, greatest] = cleat.rope
  // The cleat stands on its base, so the cams close on the rope's way as it lies in the base.
  const way = unit2([cleat.direction[0], cleat.direction[1]], [1, 0])
  /** A point along the rope's way and across it, to port of a rope hauled forward, in the fitting's own x and y. */
  const flat = ([along, across]: P2): P2 => plus(plus([0, 0], way, along), left(way), across)
  const lifted = (at: P2, z: number): Vec3 => [...flat(at), z]
  // As on a block's cam cleat, a bed carries the cams as high as the largest rope's underside.
  const bed = Math.max(0, jawHeight - greatest / 2)
  const body: Face[] =
    bed > 0
      ? slab(
          oblong([0, 0], left(way), [length, width], Math.min(length, width) / 2),
          'above',
          [0, bed],
          edgeRadius,
          detail,
        )
      : []

  // The contract gives a cam no shape of its own, so it follows from the cleat's size and its ropes. The heel fills
  // the half of the body behind the jaw; the nose is as round as the largest rope it bears on; a tooth is a right
  // angle, two to the least rope's breadth, so that the least rope is bitten by more than one.
  const heel = Math.min(width, length - least) / 4
  const nose = Math.min(greatest / 2, heel)
  const pitch = least / 2
  const stand = pitch / 2
  // The teeth's tips, not the nose they stand on, leave the least rope between the two cams.
  const noseAt: P2 = [0, least / 2 + stand + nose]
  const heelAt: P2 = [heel - width / 2, Math.max(length / 2 - heel, noseAt[1])]
  const span = Math.hypot(noseAt[0] - heelAt[0], noseAt[1] - heelAt[1])
  const tooth = ringOf(
    [
      { at: [-pitch / 2, -stand], radius: 0 },
      { at: [pitch / 2, -stand], radius: 0 },
      { at: [0, stand], radius: 0 },
    ],
    1,
  )
  for (const hand of [1, -1] as const) {
    const handed = ([along, across]: P2): P2 => [along, hand * across]
    if (span <= heel - nose) {
      // A cleat too narrow to draw a nose out of the heel has the heel alone.
      body.push(...raised(circle(flat(handed(heelAt)), heel, detail), 'above', [bed, height], edgeRadius, detail))
      continue
    }
    // The cam's outline is the two rounds and the lines that touch both: a tapered oblong whose corners are rounded
    // to the round each end is, so that each end's two arcs meet and make it whole.
    const toNose = unit2(plus(noseAt, heelAt, -1))
    const taper = Math.asin((heel - nose) / span)
    const [broad, narrow] = [heel * Math.tan(Math.PI / 4 + taper / 2), nose * Math.tan(Math.PI / 4 - taper / 2)]
    const [back, front] = [plus(heelAt, toNose, -heel), plus(noseAt, toNose, nose)]
    const outline = [
      { at: plus(back, left(toNose), broad), radius: heel },
      { at: plus(back, left(toNose), -broad), radius: heel },
      { at: plus(front, left(toNose), -narrow), radius: nose },
      { at: plus(front, left(toNose), narrow), radius: nose },
    ].map(({ at, radius }) => ({ at: flat(handed(at)), radius }))
    body.push(...raised(ringOf(outline, quarterOf(heel, detail)), 'above', [bed, height], edgeRadius, detail))
    // Teeth stand on the quarter of the nose that faces the rope, each a ridge from the bed to the cam's top edge.
    const reach = Math.floor(((Math.PI / 4) * nose) / pitch)
    for (let k = -reach; k <= reach; k += 1) {
      const angle = (k * pitch) / nose
      const out: P2 = [Math.sin(angle), -Math.cos(angle)]
      // Where the nose's round has given way to the cam's side there is nothing for a tooth to stand on.
      if (dot2(out, toNose) < Math.sin(taper)) continue
      const foot = handed(plus(noseAt, out, nose))
      const ridge = sweep(
        tooth,
        [lifted(foot, bed), lifted(foot, height - edgeRadius)],
        false,
        { up: [...flat(handed(out)), 0], endScale: 1, start: undefined, end: 0 },
        { edge: 1, cell: pitch },
      )
      body.push(...ridge.filter(sizeable))
    }
  }
  if (cleat.fairlead !== 'wire') return { body, metal: [] }
  // A wire fairlead is a hoop over the rope where it leaves toward the hand. The contract gives it no figure: it is
  // drawn of wire as thick as the least rope, clear of the largest rope by half that rope on either side and above.
  const wire = least / 2
  const half = greatest + wire
  const front = width / 2 - wire
  const top = jawHeight + greatest + wire
  const hoop = pathThrough(
    [
      { at: lifted([front, half], bed), radius: undefined },
      { at: lifted([front, half], top), radius: half },
      { at: lifted([front, -half], top), radius: half },
      { at: lifted([front, -half], bed), radius: undefined },
    ],
    quarterOf(half, detail),
  )
  return { body, metal: rod(hoop, false, wire, [way[0], way[1], 0], detail) }
}

/**
 * A horn cleat lies along x. The contract gives its horns a radius and its foot a size, so it is drawn as the plainest
 * cleat they make: one round bar the cleat's whole length, its ends domed, its top at the cleat's height, on a foot
 * that stands as high as the bar's middle.
 */
export const hornCleatOf = (cleat: HornCleat, detail: FittingDetail): Drawn => {
  const { length, height, hornRadius, edgeRadius = 0 } = cleat
  const axis = height - hornRadius
  const foot = slab(
    oblong([0, 0], [1, 0], cleat.base, Math.min(...cleat.base) / 2),
    'above',
    [0, axis],
    edgeRadius,
    detail,
  )
  const horns = sweep(
    circle([0, 0], hornRadius, detail),
    [
      [-length / 2, 0, axis],
      [length / 2, 0, axis],
    ],
    false,
    { up: [0, 0, 1], endScale: 1, start: hornRadius, end: hornRadius },
    { edge: quarterOf(hornRadius, detail), cell: 2 * hornRadius },
  )
  return { body: [...foot, ...horns.filter(sizeable)], metal: [] }
}
