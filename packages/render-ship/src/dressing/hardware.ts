import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import type { P2 } from './curve.ts'
import { curveOf, type OutlinePoint, type Ring, ringOf } from './outline.ts'
import { baseAt, extrude, sink } from './solid.ts'
import { cutByOutline, type Face, layerOf, sizeable } from './surface.ts'
import { revolve, sweep } from './sweep.ts'
import { planeOf, type View } from './view.ts'

// The shapes hardware is made of, each one of the structure's own operations given a fitting's figures: a turned part
// is a revolve, a plate an outline raised both ways, a rod or a bar a section swept along a line. Everything is in the
// frame of whatever fitting calls it, m.

/** How finely a fitting's round parts are drawn. */
export interface FittingDetail {
  /** m, the most the straight side of a round part may stand off its circle, which sets the pieces round it. */
  readonly sag: number
  /** The least pieces a quarter turn of a round part is drawn in, however small the part. */
  readonly roundLeast: number
  /** The most pieces the quarter turn of a rounded edge is drawn in; a fine edge takes fewer, by its sag. */
  readonly edgePieces: number
  /** Pieces a sheave's groove is drawn in from rim to rim. */
  readonly groovePieces: number
}

/** Round to a quarter of a millimetre, which a sheave held in the hand does not show; edges and grooves in a few pieces. */
export const defaultFittingDetail: FittingDetail = { sag: 0.00025, roundLeast: 2, edgePieces: 2, groovePieces: 3 }

/**
 * What a fitting is drawn as: its body, and its pins, shackles and rivets, which may be of another finish. A part that
 * is of neither names its own finish among the dressing's, as a lamp's lens does.
 */
export interface Drawn {
  readonly body: readonly Face[]
  readonly metal: readonly Face[]
  readonly named?: readonly { readonly finish: string; readonly faces: readonly Face[] }[]
}

export interface Axis {
  readonly point: Vec3
  readonly direction: Vec3
}

/** Where the i-th of several lies along their line, `pitch` apart and centred, the first on the positive side. */
export const spaced = (of: number, pitch: number, i: number): number => ((of - 1) / 2 - i) * pitch

/** The faces worth drawing: a hard corner and a profile's point on its axis leave faces of no area behind. */
const kept = (faces: readonly Face[]): Face[] => faces.filter(sizeable)

/** Pieces for a quarter turn at this radius: a chord that turns through an angle stands radius (1 - cos half of it) off its arc. */
export const quarterOf = (radius: number, detail: FittingDetail): number => {
  const turn = 2 * Math.acos(Math.max(0, 1 - detail.sag / radius))
  return Math.max(detail.roundLeast, Math.ceil(Math.PI / 2 / turn))
}

/** Pieces for the quarter turn of an edge rounded to this radius: as a round its size asks, never more than the detail's. */
const edgeOf = (radius: number, detail: FittingDetail): number => {
  if (!(radius > 0)) return 1
  const turn = 2 * Math.acos(Math.max(0, 1 - detail.sag / radius))
  return Math.max(1, Math.min(detail.edgePieces, Math.ceil(Math.PI / 2 / turn)))
}

/** Two unit vectors square to a direction and to each other, the three right-handed in the order first, second, direction. */
const squareTo = (direction: Vec3): readonly [Vec3, Vec3] => {
  const forward = normalize(direction, [0, 0, 1])
  // The body axis the direction leans least along is the steadiest to start from, as a revolve takes it.
  const least = [0, 1, 2].reduce((best, k) => (Math.abs(forward[k] ?? 0) < Math.abs(forward[best] ?? 0) ? k : best), 0)
  const seed: Vec3 = [least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0]
  const first = normalize(sub(seed, scale(forward, dot(seed, forward))), seed)
  return [first, cross(forward, first)]
}

/**
 * A turned solid from `from` to `to` along its axis, `to` the further: a pin, a cheek's disc, a cam, a rivet's head.
 * Its edges are rounded to `edge`. Without a `foot` the face at `from` is left out, for a part that stands on another.
 */
export const disc = (
  axis: Axis,
  radius: number,
  [from, to]: readonly [number, number],
  edge: number,
  detail: FittingDetail,
  foot = true,
): Face[] => {
  // From the axis out over the far face and back along the side, so that the outside lies to the left of the profile.
  const side: OutlinePoint[] = foot
    ? [
        { at: [radius, from], radius: edge },
        { at: [0, from], radius: undefined },
      ]
    : [{ at: [radius, from], radius: undefined }]
  const written: OutlinePoint[] = [{ at: [0, to], radius: undefined }, { at: [radius, to], radius: edge }, ...side]
  return kept(revolve(curveOf(written, edgeOf(edge, detail)), axis, quarterOf(radius, detail)))
}

/**
 * A sheave about its axis, centred on the axis' point. Its groove is the arc through both rims and the groove's
 * bottom, so the rope's seat is as deep as the two radii say and as wide as the sheave. Its `sides` are drawn where no
 * cheek covers them.
 */
export const sheave = (
  axis: Axis,
  radius: number,
  groove: number,
  thickness: number,
  detail: FittingDetail,
  sides: boolean,
): Face[] => {
  const half = thickness / 2
  // A groove deeper than half the sheave's thickness would be more than a half circle, which no sheave has.
  const depth = Math.min(Math.max(radius - groove, 0), half)
  const points: P2[] = []
  const normals: P2[] = []
  if (sides) {
    points.push([0, half], [radius, half])
    normals.push([0, 1], [0, 1])
  }
  if (depth > 0) {
    const arc = (half * half + depth * depth) / (2 * depth)
    const reach = Math.asin(Math.min(1, half / arc))
    for (let k = 0; k <= detail.groovePieces; k += 1) {
      const angle = reach * (1 - (2 * k) / detail.groovePieces)
      points.push([radius - depth + arc * (1 - Math.cos(angle)), arc * Math.sin(angle)])
      // The groove is hollow, so its outside is toward the arc's centre.
      normals.push([Math.cos(angle), -Math.sin(angle)])
    }
  } else {
    points.push([radius, half], [radius, -half])
    normals.push([1, 0], [1, 0])
  }
  if (sides) {
    points.push([radius, -half], [0, -half])
    normals.push([0, -1], [0, -1])
  }
  return kept(revolve({ points, normals }, axis, quarterOf(radius, detail)))
}

/** A circle as a ring: the square whose corners are rounded to half its side. */
export const circle = (centre: P2, radius: number, detail: FittingDetail): Ring =>
  ringOf(
    [
      { at: [centre[0] - radius, centre[1] - radius], radius },
      { at: [centre[0] + radius, centre[1] - radius], radius },
      { at: [centre[0] + radius, centre[1] + radius], radius },
      { at: [centre[0] - radius, centre[1] + radius], radius },
    ],
    quarterOf(radius, detail),
  )

/** A round rod along a line, its ends closed flat, or a ring of rod where the line closes on itself. */
export const rod = (
  line: readonly Vec3[],
  closed: boolean,
  radius: number,
  up: Vec3,
  detail: FittingDetail,
): Face[] => {
  const end = closed ? undefined : 0
  return kept(
    sweep(
      circle([0, 0], radius, detail),
      line,
      closed,
      { up, endScale: 1, start: end, end },
      { edge: 1, cell: 2 * radius },
    ),
  )
}

/** A ring of rod: the circle of `radius` to the rod's middle about `centre`, in the plane square to `normal`. */
export const loop = (centre: Vec3, normal: Vec3, radius: number, rodRadius: number, detail: FittingDetail): Face[] => {
  const [first, second] = squareTo(normal)
  const turns = 4 * quarterOf(radius, detail)
  const line = Array.from({ length: turns }, (_, k): Vec3 => {
    const angle = (2 * Math.PI * k) / turns
    return add(centre, add(scale(first, radius * Math.cos(angle)), scale(second, radius * Math.sin(angle))))
  })
  return rod(line, true, rodRadius, normalize(normal, [0, 0, 1]), detail)
}

const OPPOSITE = {
  above: 'below',
  below: 'above',
  port: 'starboard',
  starboard: 'port',
  ahead: 'astern',
  astern: 'ahead',
} as const

/** One cell over a whole ring: a flat face needs no more pieces than its outline cuts it into. */
const cellOf = (ring: Ring): number => {
  const [us, vs] = [ring.points.map((point) => point[0]), ring.points.map((point) => point[1])]
  return Math.max(Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs))
}

/**
 * A ring, drawn in the view's plane, raised from `from` to `to` along the view's own axis, with no face at `from`:
 * what stands on another part. Its far edge is rounded to `edge`, in as many pieces as a round of that radius takes
 * where the edge is the `round` shape of the part itself, a dome or a lens, and not the softening of a corner.
 */
export const raised = (
  ring: Ring,
  view: View,
  [from, to]: readonly [number, number],
  edge: number,
  detail: FittingDetail,
  round = false,
): Face[] => {
  const plane = planeOf(view)
  const thickness = Math.abs(to - from)
  const shape = { thickness, flatTop: undefined, edgeRadius: Math.min(edge, thickness), fillet: undefined, draft: 0 }
  const pieces = {
    edge: round && edge > 0 ? quarterOf(edge, detail) : edgeOf(edge, detail),
    fillet: 0,
    cell: cellOf(ring),
  }
  return kept(extrude(ring, shape, plane, baseAt(plane.level(from), plane), undefined, pieces))
}

/**
 * A plate with both its faces: the ring, drawn in the view's plane, from `low` to `high` along the view's own axis,
 * its edges rounded to `edge`. It is the ring raised from the plate's middle toward the eye and again away from it,
 * since a raised outline has no underside of its own.
 */
const slabOf = (
  ring: Ring,
  view: View,
  [low, high]: readonly [number, number],
  edge: number,
  detail: FittingDetail,
): Face[] => {
  const middle = (low + high) / 2
  return [
    ...raised(ring, view, [middle, high], edge, detail),
    ...raised(ring, OPPOSITE[view], [middle, low], edge, detail),
  ]
}

/** A plate as `slabOf` draws it, from its outline as written. */
export const slab = (
  outline: readonly OutlinePoint[],
  view: View,
  range: readonly [number, number],
  edge: number,
  detail: FittingDetail,
): Face[] => {
  const corner = Math.max(0, ...outline.map((point) => point.radius ?? 0))
  return slabOf(ringOf(outline, corner > 0 ? quarterOf(corner, detail) : 1), view, range, edge, detail)
}

/** An oblong `long` by `broad` about `centre`, its length along the unit vector `along`, corners rounded to `corner`. */
export const oblong = (
  centre: P2,
  along: P2,
  [long, broad]: readonly [number, number],
  corner: number,
): OutlinePoint[] =>
  (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([s, t]) => ({
    at: [
      centre[0] + (s * along[0] * long) / 2 - (t * along[1] * broad) / 2,
      centre[1] + (s * along[1] * long) / 2 + (t * along[0] * broad) / 2,
    ],
    radius: corner,
  }))

/**
 * Faces drawn from above with a hole through them along a ring, from the level `top` down through `depth`: what the
 * ring meets first from above and from below is cut away, and the hole's wall is drawn between the two.
 */
export const pierced = (faces: readonly Face[], ring: Ring, top: number, depth: number): Face[] => {
  const [above, below] = [planeOf('above'), planeOf('below')]
  const upper = layerOf(faces, ring.points, above, false)
  const sunk = sink(ring, { depth, rim: 0, floored: false }, above, baseAt(top, above), { faces, layer: upper }, 1)
  const open = cutByOutline(faces, sunk.cut, upper).outside
  return [...cutByOutline(open, ring.points, layerOf(open, ring.points, below, false)).outside, ...kept(sunk.walls)]
}

/** A bar of a rounded oblong section along a line, `across` wide and `high` along `up`, its ends closed flat. */
export const bar = (
  line: readonly Vec3[],
  [across, high]: readonly [number, number],
  up: Vec3,
  edge: number,
  detail: FittingDetail,
): Face[] => {
  const corners: OutlinePoint[] = [
    { at: [-across / 2, -high / 2], radius: edge },
    { at: [across / 2, -high / 2], radius: edge },
    { at: [across / 2, high / 2], radius: edge },
    { at: [-across / 2, high / 2], radius: edge },
  ]
  return kept(
    sweep(
      ringOf(corners, edgeOf(edge, detail)),
      line,
      false,
      { up, endScale: 1, start: 0, end: 0 },
      { edge: 1, cell: Math.max(across, high) },
    ),
  )
}
