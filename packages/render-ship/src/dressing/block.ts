import type { DressingFitting } from '@luovi/core'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import { type Axis, bar, disc, type Drawn, type FittingDetail, loop, rod, sheave, slab } from './hardware.ts'
import type { Face } from './surface.ts'
import { pathThrough } from './sweep.ts'

// A block as its figures draw it. One that hangs or stands upright is a row of sheaves between cheeks, each cheek a
// disc round the sheaves' axle, joined by a neck that runs up to the head, where the ring it hangs by stands half out
// of the neck's end. One that lies on its base is a sheave under one cheek. A becket is a ring on a lug, and a cam
// cleat sits on an arm from the block.

type Block = Extract<DressingFitting, { kind: 'block' }>
type Cam = NonNullable<Block['cam']>

/** Where the i-th of several lies along their line, `pitch` apart and centred, the first on the positive side. */
const spaced = (of: number, pitch: number, i: number): number => ((of - 1) / 2 - i) * pitch

/** A sheave's thickness where nothing bounds it: a groove of a half circle, which is twice as wide as it is deep. */
const bareSheave = (block: Block): number => 2 * (block.sheaveDiameter / 2 - block.grooveRadius)

/**
 * A cam cleat on a block. Its foot lies `jawHeight` under the jaw on the side its `up` says, a bed carries the two
 * cams as high as the largest rope's underside, and the cams leave the least rope between them and fill the body's
 * breadth, which gives their radius. The arm runs from the block's axis at the foot's level to the cleat's far end.
 */
const camOf = (cam: Cam, sheaveAxis: Vec3, lies: boolean, edge: number, detail: FittingDetail): Drawn => {
  if (cam.body === undefined) return { body: [], metal: [] }
  const [length, width, high] = cam.body
  const along = normalize(cam.direction, [1, 0, 0])
  // On a block that lies, the cleat stands on the base as the sheave does. On one that hangs, the cams lie side by
  // side along the sheaves' axis and the foot is on the head's side of the rope, where the arm comes from.
  const side = cross(along, sheaveAxis)
  const up = lies
    ? normalize(sub(sheaveAxis, scale(along, dot(sheaveAxis, along))), sheaveAxis)
    : normalize(scale(side, dot(side, cam.at) < 0 ? -1 : 1), [0, 0, 1])
  const across = cross(up, along)
  // With no jaw height written the jaw is taken at the middle of the cleat's height.
  const foot = sub(cam.at, scale(up, cam.jawHeight ?? high / 2))
  const bed = Math.max(0, (cam.jawHeight ?? high / 2) - cam.rope[1] / 2)
  const lifted = (point: Vec3, by: number): Vec3 => add(point, scale(up, by))
  const [near, far] = [sub(foot, scale(along, length / 2)), add(foot, scale(along, length / 2))]
  const radius = Math.min((width - cam.rope[0]) / 4, length / 2)
  const cams = [1, -1].flatMap((hand) =>
    disc(
      { point: add(foot, scale(across, hand * (cam.rope[0] / 2 + radius))), direction: up },
      radius,
      [bed, high],
      edge,
      detail,
      false,
    ),
  )
  const body = [
    ...(bed > 0 ? bar([lifted(near, bed / 2), lifted(far, bed / 2)], [width, bed], up, edge, detail) : []),
    ...cams,
  ]
  if (cam.arm === undefined) return { body, metal: [] }
  const { thickness } = cam.arm
  const root = scale(sheaveAxis, dot(foot, sheaveAxis))
  const line = pathThrough(
    [
      { at: lifted(root, -thickness / 2), radius: undefined },
      { at: lifted(foot, -thickness / 2), radius: thickness },
      { at: lifted(far, -thickness / 2), radius: undefined },
    ],
    detail.edgePieces,
  )
  const arm = bar(line, [cam.arm.width, thickness], up, 0, detail)
  // A lying block's arm is its own base carried on under the cleat; a hanging block's is a strap of its metal.
  return lies ? { body: [...body, ...arm], metal: [] } : { body, metal: arm }
}

/** A block that hangs from its head, or stands on it: `toward` is the way from the head to the sheaves along z. */
const hung = (block: Block, toward: 1 | -1, detail: FittingDetail): Drawn => {
  const { sheaves, pitch = 0, sheaveDiameter, grooveRadius, cheek, head, becket, cam, edgeRadius = 0 } = block
  const drop = toward * (block.headToSheave ?? 0)
  const wall = cheek?.thickness ?? 0
  // Between two cheeks a sheave has what the pitch leaves of them.
  const thickness = pitch > wall ? pitch - wall : bareSheave(block)
  const gap = thickness + wall
  const axle: Axis = { point: [0, 0, drop], direction: [0, 1, 0] }
  const body: Face[] = []
  const metal: Face[] = []
  for (let i = 0; i < sheaves; i += 1) {
    const at: Axis = { point: [0, spaced(sheaves, gap, i), drop], direction: [0, 1, 0] }
    body.push(...sheave(at, sheaveDiameter / 2, grooveRadius, thickness, detail, false))
  }
  /** The middle of each cheek along the axle: one outside each end sheave and one between every two. */
  const cheeks = Array.from({ length: sheaves + 1 }, (_, j) => (sheaves / 2 - j) * gap)
  if (cheek !== undefined && wall > 0) {
    cheeks.forEach((y, j) => {
      // Only the two outer cheeks show an edge; one between two sheaves is seen by its rim alone.
      const edge = j === 0 || j === sheaves ? edgeRadius : 0
      body.push(...disc(axle, cheek.radius, [y - wall / 2, y + wall / 2], edge, detail))
    })
    // The contract gives a hub its radius alone; it is drawn standing as proud of the cheek as the cheek is thick.
    const outer = (sheaves * gap) / 2 + wall / 2
    body.push(
      ...disc(axle, cheek.hubRadius, [outer, outer + wall], edgeRadius, detail, false),
      ...disc(
        { point: axle.point, direction: [0, -1, 0] },
        cheek.hubRadius,
        [outer, outer + wall],
        edgeRadius,
        detail,
        false,
      ),
    )
    if (cheek.neck > 0) {
      // The neck is as broad as written from the head to where its edges meet the cheeks' rims.
      const half = cheek.neck / 2
      const join = drop - toward * Math.sqrt(Math.max(0, cheek.radius * cheek.radius - half * half))
      body.push(
        ...slab(
          [
            { at: [-half, 0], radius: half },
            { at: [half, 0], radius: half },
            { at: [half, join], radius: 0 },
            { at: [-half, join], radius: 0 },
          ],
          'port',
          [-outer, outer],
          edgeRadius,
          detail,
        ),
      )
    }
  }
  // The ring the eye port is: what the block hangs by, through its parent's pin or hole.
  if (head !== undefined && block.body === 'open') {
    metal.push(...loop([0, 0, 0], [0, 1, 0], (head.width + head.bow) / 2, head.bow / 2, detail))
  }
  if (becket !== undefined) {
    const reach = becket.inner + becket.rod
    metal.push(...loop(becket.at, [0, 1, 0], reach, becket.rod, detail))
    if (wall > 0) {
      // Its lug is the cheek nearest it carried on from the axle to the ring's near side.
      const y = cheeks.reduce((best, at) => (Math.abs(at - becket.at[1]) < Math.abs(best - becket.at[1]) ? at : best))
      const [x, , z] = becket.at
      const near = z + Math.sign(drop - z) * reach
      body.push(
        ...slab(
          [
            { at: [x - reach, drop], radius: 0 },
            { at: [x + reach, drop], radius: 0 },
            { at: [x + reach, near], radius: 0 },
            { at: [x - reach, near], radius: 0 },
          ],
          'port',
          [y - wall / 2, y + wall / 2],
          edgeRadius,
          detail,
        ),
      )
    }
  }
  const cleat = cam === undefined ? undefined : camOf(cam, [0, 1, 0], false, edgeRadius, detail)
  return { body: [...body, ...(cleat?.body ?? [])], metal: [...metal, ...(cleat?.metal ?? [])] }
}

/** A cheek block: a base, its sheaves stacked on their upright axle, and one cheek over them. */
const lying = (block: Block, detail: FittingDetail): Drawn => {
  const { sheaves, pitch = 0, sheaveDiameter, grooveRadius, base, cheek, becket, cam, edgeRadius = 0 } = block
  const [x, y, z] = block.sheaveAt ?? [0, 0, 0]
  const floor = base?.thickness ?? 0
  const lid = cheek?.thickness ?? 0
  const top = block.height
  const body: Face[] = []
  const metal: Face[] = []
  if (base !== undefined) {
    const [long, broad] = [base.size[0] / 2, base.size[1] / 2]
    body.push(
      ...slab(
        [
          { at: [-long, -broad], radius: base.corner },
          { at: [long, -broad], radius: base.corner },
          { at: [long, broad], radius: base.corner },
          { at: [-long, broad], radius: base.corner },
        ],
        'above',
        [0, floor],
        edgeRadius,
        detail,
      ),
    )
  }
  // A single sheave fills what lies between the base and the cheek, as far as it does so evenly about its middle.
  const room = top === undefined ? 0 : 2 * Math.min(z - floor, top - lid - z)
  const thickness = pitch > lid ? pitch - lid : room > 0 ? room : bareSheave(block)
  for (let i = 0; i < sheaves; i += 1) {
    const at: Axis = { point: [x, y, z + spaced(sheaves, pitch, i)], direction: [0, 0, 1] }
    body.push(...sheave(at, sheaveDiameter / 2, grooveRadius, thickness, detail, false))
  }
  if (cheek !== undefined && top !== undefined) {
    body.push(...disc({ point: [x, y, 0], direction: [0, 0, 1] }, cheek.radius, [top - lid, top], edgeRadius, detail))
  }
  if (becket !== undefined) {
    const reach = becket.inner + becket.rod
    metal.push(...loop(becket.at, [0, 0, 1], reach, becket.rod, detail))
    // The ring stands on a post under its rim, on the side away from the sheave, where a dead end pulls it least.
    const away = normalize([becket.at[0] - x, becket.at[1] - y, 0], [1, 0, 0])
    const under = add(becket.at, scale(away, reach))
    metal.push(...rod([[under[0], under[1], floor], under], false, becket.rod, away, detail))
  }
  const cleat = cam === undefined ? undefined : camOf(cam, [0, 0, 1], true, edgeRadius, detail)
  return { body: [...body, ...(cleat?.body ?? [])], metal: [...metal, ...(cleat?.metal ?? [])] }
}

export const blockOf = (block: Block, detail: FittingDetail): Drawn =>
  block.body === 'cheek' ? lying(block, detail) : hung(block, block.body === 'upright' ? 1 : -1, detail)
