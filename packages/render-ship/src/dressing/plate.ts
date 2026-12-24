import type { DressingFitting } from '@luovi/core'
import type { Vec3 } from '../mesh.ts'
import type { P2 } from './curve.ts'
import { circle, disc, type Drawn, type FittingDetail, pierced, quarterOf, slab } from './hardware.ts'
import type { OutlinePoint } from './outline.ts'
import { type Corner, type Face, sizeable, split } from './surface.ts'
import { planeOf } from './view.ts'

// A plate: its outline drawn flat with the outer face at z 0, then folded. Each bend's line lies across the plate, and
// what lies beyond it from the origin turns toward -z round the bend's radius, which is the inner face's; the outer
// face keeps its lengths from line to line, as the designer's sums take them. A bend of a negative angle turns toward
// +z, and there the face at z 0 is the inner one.

type Plate = Extract<DressingFitting, { kind: 'plate' }>

/** One bend as the face at z 0 makes it, on one side of the origin. */
interface Fold {
  /** m from the origin to the bend's line, and from the line to where the arc starts and ends. */
  readonly at: number
  readonly cut: number
  readonly angle: number
  /** m, the radius of the face at z 0, with the angle's sign: the arc's centre lies toward -z of a positive one. */
  readonly radius: number
  readonly pieces: number
}

/** The bends across one axis on one side of the origin, nearest first. An arc takes at most half the flat on either side of its line. */
const foldsOf = (plate: Plate, across: 'x' | 'y', side: 1 | -1, detail: FittingDetail): Fold[] => {
  const written = plate.bends
    .filter((bend) => bend.across === across && (Math.sign(bend.at) === side || (bend.at === 0 && side === 1)))
    .map((bend) => ({ ...bend, at: Math.abs(bend.at) }))
    .sort((a, b) => a.at - b.at)
  return written.map((bend, k): Fold => {
    const before = written[k - 1]?.at ?? 0
    const after = written[k + 1]?.at ?? Infinity
    const outer = bend.radius + plate.thickness
    // The face at z 0 is the outside of a bend toward -z and the inside of one toward +z.
    const face = bend.angle > 0 ? outer : bend.radius
    const reach = Math.tan(Math.abs(bend.angle) / 2)
    const cut = Math.min(face * reach, (bend.at - before) / 2, (after - bend.at) / 2)
    // Signed, since the arc's length is the radius times the angle swept: a positive radius with a negative angle
    // would run the arc back toward the origin and turn the plate inside out there.
    const radius = reach > 0 ? (Math.sign(bend.angle) * cut) / reach : 0
    const pieces = Math.max(1, Math.ceil((quarterOf(outer, detail) * Math.abs(bend.angle)) / (Math.PI / 2)))
    return { at: bend.at, cut, angle: bend.angle, radius, pieces }
  })
}

/** Where the outer face's point `s` from the origin lies once folded: along the flat, off it, and how far turned. */
const placed = (
  folds: readonly Fold[],
  s: number,
): { readonly u: number; readonly w: number; readonly turn: number } => {
  let [u, w, turn, from] = [0, 0, 0, 0]
  for (const fold of folds) {
    const start = fold.at - fold.cut
    if (s <= start) break
    u += (start - from) * Math.cos(turn)
    w -= (start - from) * Math.sin(turn)
    // Across the arc the flat's length is shared out evenly over the angle.
    const share = fold.cut > 0 ? Math.min(1, (s - start) / (2 * fold.cut)) : 1
    const swept = fold.angle * share
    u += fold.radius * (Math.sin(turn + swept) - Math.sin(turn))
    w += fold.radius * (Math.cos(turn + swept) - Math.cos(turn))
    turn += swept
    from = start + 2 * fold.cut
    if (share < 1) return { u, w, turn }
  }
  const rest = Math.max(0, s - from)
  return { u: u + rest * Math.cos(turn), w: w - rest * Math.sin(turn), turn }
}

/** The folds across one axis: the frame's axis the plate folds along, and the bends on either side of the origin. */
interface Folding {
  readonly along: 0 | 1
  readonly folds: { readonly [1]: readonly Fold[]; readonly [-1]: readonly Fold[] }
}

/** A point and a direction there, carried to where one axis' folds put them: its z is its height off the flat. */
const turned = ({ position, normal }: Corner, { along, folds }: Folding): Corner => {
  const side = position[along] < 0 ? -1 : 1
  const { u, w, turn } = placed(folds[side], Math.abs(position[along]))
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  const [z, ns, nz] = [position[2], side * normal[along], normal[2]]
  const set = (v: Vec3, s: number, up: number): Vec3 => (along === 1 ? [v[0], s, up] : [s, v[1], up])
  return {
    position: set(position, side * (u + z * sin), w + z * cos),
    normal: set(normal, side * (ns * cos + nz * sin), nz * cos - ns * sin),
  }
}

export const plateOf = (plate: Plate, detail: FittingDetail): Drawn => {
  const { thickness, bends, fixings, edgeRadius = 0 } = plate
  const outline = plate.outline.map((point): OutlinePoint =>
    Array.isArray(point) ? { at: point, radius: undefined } : point,
  )
  // A hole is drilled through the plate before it is folded, so the folds carry it wherever it lies.
  const flat = Object.values(plate.holes).reduce(
    (faces, hole) => pierced(faces, circle(hole.at, hole.radius, detail), 0, thickness),
    slab(outline, 'above', [-thickness, 0], edgeRadius, detail),
  )
  // A plate folded across both its axes is folded across one and then across the other, in the order its bends first
  // name them. The second folding keeps what the first has turned at the height it stands off the flat, so the order
  // tells only where the plate lies beyond a line of each, which a sheet cut to be folded both ways does not.
  const foldings = [...new Set(bends.map((bend) => bend.across))].map((across): Folding => ({
    // A bend across x is a line of constant y, so the plate folds along y, and the other way about.
    along: across === 'x' ? 1 : 0,
    folds: { [1]: foldsOf(plate, across, 1, detail), [-1]: foldsOf(plate, across, -1, detail) },
  }))
  const plane = planeOf('above')
  const lineAt = (along: 0 | 1, s: number): readonly [P2, P2] =>
    along === 1
      ? [
          [0, s],
          [1, s],
        ]
      : [
          [s, 0],
          [s, 1],
        ]
  let faces: Face[] = flat
  for (const { along, folds } of foldings) {
    for (const side of [1, -1] as const) {
      for (const fold of folds[side]) {
        for (let k = 0; k <= fold.pieces; k += 1) {
          const [from, to] = lineAt(along, side * (fold.at - fold.cut + (2 * fold.cut * k) / fold.pieces))
          faces = faces.flatMap((face) => {
            const cut = split(face, from, to, plane)
            return [cut.inside, cut.outside].filter(sizeable)
          })
        }
      }
    }
  }
  /** A point of the flat plate and a direction there, carried to where the folds put them. */
  const folded = (corner: Corner): Corner => foldings.reduce(turned, corner)
  const body = foldings.length === 0 ? flat : faces.map((face) => face.map(folded))
  // A rivet's or a bolt's head is a button on the outer face, wherever the folds have carried its place.
  const heads =
    fixings === undefined
      ? []
      : fixings.at.flatMap(([x, y]) => {
          const { position, normal } = folded({ position: [x, y, 0], normal: [0, 0, 1] })
          const axis = { point: position, direction: normal }
          return disc(axis, fixings.radius, [0, fixings.height], fixings.height, detail, false)
        })
  return { body, metal: heads }
}
