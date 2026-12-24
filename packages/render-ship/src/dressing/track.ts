import type { DressingFitting } from '@luovi/core'
import type { Vec3 } from '../mesh.ts'
import { bar, circle, type Drawn, type FittingDetail, rod, sheave, slab } from './hardware.ts'
import { type OutlinePoint, ringOf } from './outline.ts'
import { baseAt, sink } from './solid.ts'
import { cutByOutline, type Face, layerOf, sizeable } from './surface.ts'
import { sweep } from './sweep.ts'
import { planeOf } from './view.ts'

// A track and the car that rides it. The track is its section carried along its own +y, with the heads of its bolts
// sunk into its top. The car is a body over the track, the toggle whose pin a block hangs on, and a sheave beyond
// each end between two ears.

type Track = Extract<DressingFitting, { kind: 'track' }>
type Car = Extract<DressingFitting, { kind: 'car' }>

/** The track's section, [x, z] from its foot: a bar, or with a waist the flange, the web and the head it rides on. */
const sectionOf = (track: Track): OutlinePoint[] => {
  const { width, height, waist, edgeRadius = 0 } = track
  const half = width / 2
  if (waist === undefined) {
    return [
      { at: [-half, 0], radius: 0 },
      { at: [half, 0], radius: 0 },
      { at: [half, height], radius: edgeRadius },
      { at: [-half, height], radius: edgeRadius },
    ]
  }
  const web = waist.width / 2
  const starboard: OutlinePoint[] = [
    { at: [half, 0], radius: 0 },
    { at: [half, waist.from], radius: edgeRadius },
    { at: [web, waist.from], radius: waist.radius },
    { at: [web, waist.to], radius: waist.radius },
    { at: [half, waist.to], radius: edgeRadius },
    { at: [half, height], radius: edgeRadius },
  ]
  return [...starboard, ...starboard.map(({ at, radius }): OutlinePoint => ({ at: [-at[0], at[1]], radius })).reverse()]
}

export const trackOf = (track: Track, detail: FittingDetail): Drawn => {
  const { width, height, length, holePitch, hole } = track
  const line: Vec3[] = [
    [0, -length / 2, 0],
    [0, length / 2, 0],
  ]
  let body: Face[] = sweep(
    ringOf(sectionOf(track), detail.edgePieces),
    line,
    false,
    { up: [0, 0, 1], endScale: 1, start: 0, end: 0 },
    { edge: 1, cell: Math.max(width, height) },
  ).filter(sizeable)
  if (hole === undefined) return { body, metal: [] }
  // With no first hole written the holes lie evenly about the track's middle.
  const first = track.firstHole ?? (length - Math.floor(length / holePitch) * holePitch) / 2
  const plane = planeOf('above')
  const walls: Face[] = []
  const heads: Face[] = []
  // A hole's last place may land on the track's end by the rounding of the sum, where half a hole is still drawn.
  for (let y = -length / 2 + first; y <= length / 2 - hole.radius; y += holePitch) {
    const ring = circle([0, y], hole.radius, detail)
    const layer = layerOf(body, ring.points, plane, false)
    const sunk = sink(
      ring,
      { depth: hole.depth, rim: 0, floored: true },
      plane,
      baseAt(height, plane),
      { faces: body, layer },
      1,
    )
    body = cutByOutline(body, sunk.cut, layer).outside
    walls.push(...sunk.walls.filter(sizeable))
    heads.push(...sunk.floor)
  }
  return { body: [...body, ...walls], metal: heads }
}

export const carOf = (car: Car, detail: FittingDetail): Drawn => {
  const { length, width, height, pinHeight, endSheaves, toggle, ears, edgeRadius = 0 } = car
  // A car with no figure for it stands wholly over its track.
  const over = car.overTrack ?? height
  const middle = over - height / 2
  // The body is a plain bar the track passes through: a slot would lie face to face with the track's own sides.
  const body: Face[] = bar(
    [
      [0, -length / 2, middle],
      [0, length / 2, middle],
    ],
    [width, height],
    [0, 0, 1],
    edgeRadius,
    detail,
  )
  const metal: Face[] = []
  if (toggle !== undefined && toggle.width > toggle.pin && toggle.length > toggle.pin) {
    // A link of the pin's own rod, round at both ends, standing across the car: its top bar is the pin.
    const reach = (toggle.width - toggle.pin) / 2
    const foot = pinHeight - (toggle.length - toggle.pin)
    // Begun on a short side, so that the ring closes on a long one and no point of it is drawn twice there.
    const link = ringOf(
      [
        { at: [reach, pinHeight], radius: reach },
        { at: [-reach, pinHeight], radius: reach },
        { at: [-reach, foot], radius: reach },
        { at: [reach, foot], radius: reach },
      ],
      detail.edgePieces,
    )
    metal.push(
      ...rod(
        link.points.map(([y, z]): Vec3 => [0, y, z]),
        true,
        toggle.pin / 2,
        [1, 0, 0],
        detail,
      ),
    )
  }
  if (endSheaves !== undefined) {
    const { at, diameter, grooveRadius, thickness } = endSheaves
    for (const side of [1, -1]) {
      const axis = { point: [0, side * at, endSheaves.height], direction: [0, 0, 1] } as const
      body.push(...sheave(axis, diameter / 2, grooveRadius, thickness, detail, true))
      if (ears === undefined) continue
      // An ear under the sheave and one over it, each a tongue from the car's end to a round end about the axle.
      const half = ears.width / 2
      const tongue: OutlinePoint[] = [
        { at: [-half, (side * length) / 2], radius: 0 },
        { at: [half, (side * length) / 2], radius: 0 },
        { at: [half, side * (at + half)], radius: half },
        { at: [-half, side * (at + half)], radius: half },
      ]
      const [under, above] = [endSheaves.height - thickness / 2, endSheaves.height + thickness / 2]
      body.push(
        ...slab(tongue, 'above', [under - ears.thickness, under], 0, detail),
        ...slab(tongue, 'above', [above, above + ears.thickness], 0, detail),
      )
    }
  }
  return { body, metal }
}
