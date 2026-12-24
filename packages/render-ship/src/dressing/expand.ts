import type { Dressing, DressingFinish, DressingPart, ShipDefinition } from '@luovi/core'
import { dot, type Mesh, normalize, type Vec3 } from '../mesh.ts'
import { item, type P2 } from './curve.ts'
import { type BuiltLoft, buildLoft, type DressingDetail } from './loft.ts'
import { curveOf, offsetRing, type OutlinePoint, refined, type Ring, ringOf, ringThrough } from './outline.ts'
import { meshOf, type Painted } from './painted.ts'
import { type Frame, frameOf } from './resolve.ts'
import { type Base, baseAt, baseOn, extrude, sink } from './solid.ts'
import { cutByOutline, type Face, heightField, type HeightField, layerOf, mirrorFaces } from './surface.ts'
import { pathThrough, revolve, sweep } from './sweep.ts'
import { type Plane, planeOf, type View } from './view.ts'

// A parsed dressing as triangles in the ship renderer's vertex: every part built in the order its surfaces are needed,
// cut by the openings made in it, and gathered into one mesh that does not move and one for each part that turns with a
// control. Pure and free of the GPU, so the same call serves the renderer at load and a check in Node.

/** Rows a hand's breadth apart, a dozen points across a curved strip, and arcs fine enough to shade as round. */
const defaultDressingDetail: DressingDetail = {
  step: 0.08,
  stripSamples: 12,
  cornerPieces: 5,
  filletPieces: 3,
  sag: 0.0002,
}

/** A part that turns with a pivot control, right-handed about its axis by the control's value. */
export interface TurningPart {
  readonly mesh: Mesh
  readonly control: string
  /** A point of the axis and its direction, body frame. */
  readonly point: Vec3
  readonly direction: Vec3
}

export interface ExpandedDressing {
  /** Everything that does not move. A vertex's material is `materialBase` plus the index of its finish. */
  readonly fixed: Mesh
  readonly turning: readonly TurningPart[]
  /** The finishes in material order, each with the name the dressing gives it. */
  readonly finishes: readonly (DressingFinish & { readonly name: string })[]
  /**
   * What is left of the hull's flat cap: the part abaft this body x, the transom's face, whose forward edge is the
   * dressing's deck's after edge, given from the port sheer across to the starboard one. Undefined where the dressing
   * names no transom and the whole cap goes.
   */
  readonly cap: { readonly abaft: number; readonly edge: readonly Vec3[] } | undefined
  /** Parts not drawn, by id. Every operation is expanded now, so the list is empty; kept for what reads it. */
  readonly notBuilt: readonly string[]
  /**
   * The surface each name stands for, a part's id or a loft's face, as built and never cut: what a pad lies on. A
   * loft's face gives the whole loft, as it does to a part that stands on it.
   */
  readonly surfaces: ReadonlyMap<string, readonly Face[]>
  /**
   * z of a named surface's top over a point of the body's plan, m; undefined where the surface is not under it or is
   * not one of hers. What a rope lying on a surface is laid by; a surface is made ready the first time it is read.
   */
  readonly heightAt: (surface: string, x: number, y: number) => number | undefined
  /**
   * The directions a finish's grain or pattern runs along, unit vectors of the body frame with the ship at rest. A
   * vertex's last float is the index of its own; the first is fore and aft, which every part without a `lay` has. The
   * direction is laid into the surface where it is drawn: what of it lies along the normal is left out.
   */
  readonly lays: readonly Vec3[]
}

/** An outline where it lies: the ring, the side it is seen from, and the surface under it. */
interface Laid {
  readonly ring: Ring
  readonly view: View
  readonly base: Base
}

/** A part as built. */
interface Built {
  readonly part: DressingPart
  /** What is drawn of it, less what later parts cut out of it and with what they repaint in its own list. */
  readonly painted: Painted[]
  /** The surface its name stands for, as built and never cut: what stands on it or is sunk into it reads this. */
  readonly whole: readonly Face[]
  /** What a hole sunk into it is lined with, and the lay of that lining on the written side and on its image. */
  readonly finish: number
  readonly lays: readonly [number, number]
  readonly loft: BuiltLoft | undefined
  readonly laid: Laid | undefined
}

type Outline = Extract<DressingPart, { op: 'region' }>['outline']
type Sweep = Extract<DressingPart, { op: 'sweep' }>
type Written = Parameters<Frame['coordinate']>[0]
type WrittenPoint = readonly [Written, Written] | { readonly at: readonly [Written, Written]; readonly radius: number }

/** A point written as bare coordinates, which a corner or a bend, written with its radius, is not. */
const isBare = <T extends readonly unknown[]>(written: T | { readonly radius: number }): written is T =>
  Array.isArray(written)

/** A loft's foot line on a surface: the edge of each row that lands there. */
const footLine = (loft: BuiltLoft, starts: boolean): Vec3[] =>
  loft.rows.map((row) => item(row.points, starts ? 0 : row.points.length - 1))

/**
 * The plan area a loft's foot lines on a surface enclose: between its two feet where both edges land there, between
 * its one foot and that foot's mirror image where the loft is mirrored.
 */
const footprint = (loft: BuiltLoft, mirror: boolean, starts: boolean, ends: boolean, id: string): P2[] => {
  if (starts && ends) {
    return [...footLine(loft, true), ...footLine(loft, false).reverse()].map(([x, y]): P2 => [x, y])
  }
  if (!mirror) throw new Error(`Expected ${id} to be mirrored or to land both edges, for a footprint`)
  const port = footLine(loft, starts).map(([x, y]): P2 => [x, Math.abs(y)])
  return [...port, ...port.map(([x, y]): P2 => [x, -y]).reverse()]
}

/** The stretches of a line that lie between two body x, each cut where the line passes through one of them. */
const between = (line: readonly Vec3[], low: number, high: number): Vec3[][] => {
  const runs: Vec3[][] = []
  let run: Vec3[] = []
  const inside = (point: Vec3): boolean => point[0] >= low && point[0] <= high
  const crossing = (a: Vec3, b: Vec3, x: number): Vec3 => {
    const t = (x - a[0]) / (b[0] - a[0])
    return [x, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  }
  line.forEach((point, i) => {
    const before = line[i - 1]
    if (before !== undefined && inside(before) !== inside(point)) {
      const edge = (inside(point) ? before : point)[0] < low ? low : high
      run.push(crossing(before, point, edge))
    }
    if (inside(point)) run.push(point)
    else if (run.length > 0) {
      runs.push(run)
      run = []
    }
  })
  if (run.length > 0) runs.push(run)
  return runs.filter((stretch) => stretch.length > 1)
}

export const expandDressing = (
  dressing: Dressing,
  ship: ShipDefinition,
  options: { readonly detail?: DressingDetail; readonly materialBase?: number } = {},
): ExpandedDressing => {
  const detail = options.detail ?? defaultDressingDetail
  const materialBase = options.materialBase ?? 0
  const frame = frameOf(dressing, ship)
  const finishes = Object.entries(dressing.finishes).map(([name, finish]) => ({ ...finish, name }))
  const finishOf = (name: string): number => finishes.findIndex((finish) => finish.name === name)

  // Fore and aft is the lay of every part that names none, so it is always the first.
  const lays: Vec3[] = [[1, 0, 0]]
  const layOf = (direction: Vec3): number => {
    const unit = normalize(direction, [1, 0, 0])
    // A grain runs along a line, not toward one end of it: a direction and its opposite are one lay.
    const known = lays.findIndex((lay) => Math.abs(Math.abs(dot(lay, unit)) - 1) < 1e-9)
    return known >= 0 ? known : lays.push(unit) - 1
  }
  /** A part's lay on its written side and on its mirror image, where the direction is reflected with the part. */
  const laysOf = (written: Vec3 | undefined): readonly [number, number] =>
    written === undefined ? [0, 0] : [layOf(written), layOf([written[0], -written[1], written[2]])]

  /** The part each surface name belongs to: its own id, or a face of a loft. */
  const owner = new Map<string, string>()
  for (const part of dressing.structure) {
    owner.set(part.id, part.id)
    if (part.op === 'loft') for (const face of Object.keys(part.faces)) owner.set(face, part.id)
  }
  const built = new Map<string, Built>()
  const builtAs = (name: string, by: string): Built => {
    const found = built.get(owner.get(name) ?? '')
    if (found === undefined) throw new Error(`Expected ${name} to be built before ${by}, which names it`)
    return found
  }
  /** Each part's surface read from above, made once: every row of a loft that lands on it reads it. */
  const heights = new Map<string, HeightField>()
  const fromAbove = (name: string, by: string): HeightField => {
    const target = builtAs(name, by)
    const known = heights.get(target.part.id)
    if (known !== undefined) return known
    const field = heightField(target.whole)
    heights.set(target.part.id, field)
    return field
  }

  const pointOf = (written: WrittenPoint): OutlinePoint =>
    isBare(written)
      ? { at: [frame.coordinate(written[0]), frame.coordinate(written[1])], radius: undefined }
      : { at: [frame.coordinate(written.at[0]), frame.coordinate(written.at[1])], radius: written.radius }
  const placeOf = (written: readonly [Written, Written, Written]): Vec3 => [
    frame.coordinate(written[0]),
    frame.coordinate(written[1]),
    frame.coordinate(written[2]),
  ]
  const lands = (loft: BuiltLoft, on: string): { readonly starts: boolean; readonly ends: boolean } => ({
    starts: loft.landsOn.start !== undefined && owner.get(loft.landsOn.start) === owner.get(on),
    ends: loft.landsOn.end !== undefined && owner.get(loft.landsOn.end) === owner.get(on),
  })
  const loftOf = (id: string, by: string): { readonly loft: BuiltLoft; readonly mirror: boolean } => {
    const found = builtAs(id, by)
    if (found.loft === undefined) throw new Error(`Expected ${id} to be a loft, for ${by}`)
    return { loft: found.loft, mirror: found.part.mirror }
  }
  /** An outline as a ring and the side it is seen from, before it is laid on anything. */
  const drawn = (outline: Outline, by: string): { readonly ring: Ring; readonly view: View } => {
    if ('from' in outline) return { ring: ringOf(outline.points.map(pointOf), detail.cornerPieces), view: outline.from }
    if ('outlineOf' in outline) {
      const { laid } = builtAs(outline.outlineOf, by)
      if (laid === undefined) throw new Error(`Expected ${outline.outlineOf} to have an outline, for ${by}`)
      return { ring: offsetRing(laid.ring, outline.offset), view: laid.view }
    }
    const { loft, mirror } = loftOf(outline.footprintOf, by)
    const { starts, ends } = lands(loft, outline.on)
    const loop = footprint(loft, mirror, starts, ends, outline.footprintOf)
    return { ring: offsetRing(ringThrough(loop), outline.offset), view: 'above' }
  }

  /**
   * A ring with points enough to lie on its surface: no side longer than a row's step, and none standing further off
   * the surface than the detail allows. The surface is read at three places along a side; a chord stands off an arc
   * by 4 t (1 - t) of its sag at share t, and the sag grows as the square of the length, which gives the pieces.
   */
  const fitted = (ring: Ring, base: Base): Ring =>
    refined(ring, (from, to) => {
      const [low, high] = [base(from).height, base(to).height]
      const sag = Math.max(
        ...[0.25, 0.5, 0.75].map((t) => {
          const at: P2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
          return Math.abs(base(at).height - (low + (high - low) * t)) / (4 * t * (1 - t))
        }),
      )
      const span = Math.hypot(to[0] - from[0], to[1] - from[1])
      return Math.max(Math.ceil(span / detail.step), Math.ceil(Math.sqrt(sag / detail.sag)))
    })

  /** Every part a part must be built after. */
  const needs = (part: DressingPart): string[] => {
    const named: string[] = []
    if (part.op === 'loft') {
      for (const section of part.sections) {
        if ('foot' in section) named.push(section.foot.landsOn)
        else {
          for (const points of Object.values(section.strips)) {
            for (const point of points) if (!Array.isArray(point) && 'landsOn' in point) named.push(point.landsOn)
          }
        }
      }
    }
    if (part.op === 'extrude' || part.op === 'opening' || part.op === 'region') {
      if (typeof part.on === 'string') named.push(part.on)
      if ('outlineOf' in part.outline) named.push(part.outline.outlineOf)
      if ('footprintOf' in part.outline) named.push(part.outline.footprintOf, part.outline.on)
    }
    if (part.op === 'sweep' && 'along' in part.path && typeof part.path.along === 'object') {
      const { along } = part.path
      if ('footOf' in along) named.push(along.footOf, along.on)
      else named.push('outlineOf' in along ? along.outlineOf : along.endOf)
    }
    return named.map((name) => owner.get(name) ?? name)
  }

  /** A part's own faces as the dressing stands them: reflected where it is mirrored, moved where it slides. */
  const stood = (part: DressingPart, faces: readonly Face[]): Face[] => {
    const both = [...faces, ...(part.mirror ? mirrorFaces(faces) : [])]
    if (!('slide' in part) || part.slide === undefined) return both
    // A part that slides stands where its fraction of the travel puts it, once, at load.
    const { travel, at } = part.slide
    return both.map((face) =>
      face.map(({ position, normal }) => ({
        position: [position[0] + travel[0] * at, position[1] + travel[1] * at, position[2] + travel[2] * at],
        normal,
      })),
    )
  }

  /**
   * Cuts a part along an outline, on both sides where the cutting part is mirrored: the starboard cut is the port one
   * made on the part's mirror image. What is cut out goes, or stays in the part's list repainted.
   */
  const cutInto = (
    target: Built,
    outline: readonly P2[],
    plane: Plane,
    mirror: boolean,
    repaint?: { readonly finish: number; readonly lays: readonly [number, number] },
  ): void => {
    const once = (lists: readonly Painted[], whole: readonly Face[], lay: number | undefined): Painted[] => {
      const layer = layerOf(whole, outline, plane, mirror)
      const kept: Painted[] = []
      const taken: Face[] = []
      for (const list of lists) {
        const cut = cutByOutline(list.faces, outline, layer)
        kept.push({ ...list, faces: cut.outside })
        taken.push(...cut.inside)
      }
      return repaint === undefined ? kept : [...kept, { faces: taken, finish: repaint.finish, lay: lay ?? 0 }]
    }
    const turned = (lists: readonly Painted[]): Painted[] =>
      lists.map((list) => ({ ...list, faces: mirrorFaces(list.faces) }))
    const port = once(target.painted, target.whole, repaint?.lays[0])
    const both = mirror ? turned(once(turned(port), mirrorFaces(target.whole), repaint?.lays[1])) : port
    target.painted.splice(0, target.painted.length, ...both)
  }

  /** The lines a sweep runs along, and whether the one line closes on itself. */
  const pathOf = (part: Sweep): { readonly lines: Vec3[][]; readonly closed: boolean } => {
    if ('points' in part.path) {
      const written = part.path.points.map((point) =>
        isBare(point) ? { at: placeOf(point), radius: undefined } : { at: placeOf(point.at), radius: point.radius },
      )
      return { lines: [pathThrough(written, detail.cornerPieces)], closed: false }
    }
    const { along, from, to, gaps } = part.path
    const whole = ((): { readonly line: readonly Vec3[]; readonly closed: boolean } => {
      if (typeof along === 'string') return { line: frame.line(along), closed: false }
      if ('outlineOf' in along) {
        const { laid } = builtAs(along.outlineOf, part.id)
        if (laid === undefined) throw new Error(`Expected ${along.outlineOf} to have an outline, for ${part.id}`)
        const plane = planeOf(laid.view)
        const around = fitted(laid.ring, laid.base).points.map((at) => plane.body(at, laid.base(at).height))
        return { line: laid.ring.asWritten ? around : around.reverse(), closed: true }
      }
      if ('footOf' in along) {
        const { loft } = loftOf(along.footOf, part.id)
        return { line: footLine(loft, lands(loft, along.on).starts), closed: false }
      }
      const { rows } = loftOf(along.endOf, part.id).loft
      return { line: item(rows, along.end === 'aft' ? 0 : rows.length - 1).points, closed: false }
    })()
    if (from === undefined && to === undefined && gaps.length === 0)
      return { lines: [[...whole.line]], closed: whole.closed }
    let lines = between(whole.line, from ?? -Infinity, to ?? Infinity)
    for (const [low, high] of gaps) {
      lines = lines.flatMap((line) => [...between(line, -Infinity, low), ...between(line, high, Infinity)])
    }
    return { lines, closed: false }
  }

  const build = (part: DressingPart): Built => {
    const finish = 'finish' in part ? finishOf(part.finish) : 0
    const lays = laysOf('lay' in part ? part.lay : undefined)
    const solid = (faces: readonly Face[], laid?: Laid, loft?: BuiltLoft): Built => {
      const whole = stood(part, faces)
      // The written side and its mirror image are told apart by where each began, since each has a lay of its own.
      const painted = [
        { faces: whole.slice(0, faces.length), finish, lay: lays[0] },
        { faces: whole.slice(faces.length), finish, lay: lays[1] },
      ]
      return { part, painted, whole, finish, lays, loft, laid }
    }
    if (part.op === 'loft') {
      const loft = buildLoft(part, frame, (name) => fromAbove(name, part.id), detail)
      return solid(loft.faces, undefined, loft)
    }
    if (part.op === 'revolve') {
      const profile = curveOf(part.profile.map(pointOf), detail.cornerPieces)
      const axis = { point: placeOf(part.axis.point), direction: part.axis.direction }
      return solid(revolve(profile, axis, detail.cornerPieces))
    }
    if (part.op === 'sweep') {
      const corners = (across: number, up: number, radius: number): OutlinePoint[] => [
        { at: [-across / 2, -up / 2], radius },
        { at: [across / 2, -up / 2], radius },
        { at: [across / 2, up / 2], radius },
        { at: [-across / 2, up / 2], radius },
      ]
      const profile = ringOf(
        'rect' in part.profile
          ? corners(part.profile.rect[0], part.profile.rect[1], part.profile.radius)
          : part.profile.points.map(pointOf),
        detail.cornerPieces,
      )
      const end = (written: 'open' | { readonly capped: number } | undefined): number | undefined =>
        typeof written === 'object' ? written.capped : undefined
      const shape = { up: part.up, endScale: part.endScale, start: end(part.ends?.start), end: end(part.ends?.end) }
      const { lines, closed } = pathOf(part)
      const pieces = { edge: detail.filletPieces, cell: detail.step }
      return solid(lines.flatMap((line) => sweep(profile, line, closed, shape, pieces)))
    }

    const { ring, view } = drawn(part.outline, part.id)
    const plane = planeOf(view)
    // What the outline lies on is what it meets first, read a little beyond it for a rim or a hollow.
    const reach = part.op === 'opening' ? (part.rim ?? 0) : part.op === 'extrude' ? (part.fillet ?? 0) : 0
    const lying = ((): {
      readonly target?: Built
      readonly under?: Parameters<typeof extrude>[4]
      readonly base: Base
    } => {
      if (typeof part.on !== 'string') return { base: baseAt(plane.level(frame.coordinate(part.on.plane)), plane) }
      const target = builtAs(part.on, part.id)
      const layer = layerOf(target.whole, ring.points, plane, part.mirror, reach)
      return { target, under: { faces: target.whole, layer }, base: baseOn(layer.first, ring, part.id) }
    })()
    const { target, under, base } = lying
    const laid = { ring, view, base }
    const fine = fitted(ring, base)
    if (part.op === 'extrude') {
      const shape = {
        thickness: part.thickness,
        flatTop: part.top === undefined ? undefined : plane.level(frame.coordinate(part.top)),
        edgeRadius: part.edgeRadius,
        fillet: part.fillet,
        draft: part.draft,
      }
      const pieces = { edge: detail.cornerPieces, fillet: detail.filletPieces, cell: detail.step }
      return solid(extrude(fine, shape, plane, base, under, pieces), laid)
    }
    if (target === undefined || under === undefined) throw new Error(`Expected a surface for ${part.id} to lie on`)
    if (part.op === 'region') {
      cutInto(target, ring.points, plane, part.mirror, { finish: finishOf(part.finish), lays: laysOf(part.lay) })
      return { part, painted: [], whole: [], finish: target.finish, lays: target.lays, loft: undefined, laid }
    }
    const shell = target.part.op === 'loft' ? (target.part.thickness ?? 0) : 0
    const hole =
      part.cut === 'through'
        ? { depth: shell, rim: part.rim ?? 0, floored: false }
        : { depth: part.cut.recess, rim: part.rim ?? 0, floored: true }
    const sunk = sink(fine, hole, plane, base, under, detail.filletPieces)
    cutInto(target, sunk.cut, plane, part.mirror)
    const floor = stood(part, sunk.floor)
    const floorFinish = part.cut === 'through' ? target.finish : finishOf(part.cut.floor)
    // A hole is lined as what it is sunk into is laid; its two sides are told apart by where each began.
    const sides = (faces: readonly Face[], finish: number): Painted[] => {
      const all = stood(part, faces)
      return [
        { faces: all.slice(0, faces.length), finish, lay: target.lays[0] },
        { faces: all.slice(faces.length), finish, lay: target.lays[1] },
      ]
    }
    return {
      part,
      painted: [...sides(sunk.walls, target.finish), ...sides(sunk.floor, floorFinish)],
      whole: floor,
      finish: floorFinish,
      lays: target.lays,
      loft: undefined,
      laid,
    }
  }

  // A part is built once every part it names is. The contract has refused a ring, so each pass builds one or more.
  let waiting = [...dressing.structure]
  while (waiting.length > 0) {
    const ready = waiting.filter((part) => needs(part).every((id) => built.has(id)))
    if (ready.length === 0) throw new Error(`Expected the parts ${item(waiting, 0).id} names to be in the dressing`)
    for (const part of ready) built.set(part.id, build(part))
    waiting = waiting.filter((part) => !ready.includes(part))
  }

  const all = [...built.values()]
  // Parts that turn with one control about one axis are one mesh, so a tiller and its fittings are drawn as one.
  const axes = new Map<string, { readonly painted: Painted[]; readonly turn: Omit<TurningPart, 'mesh'> }>()
  for (const { part, painted } of all) {
    if (!('turnsWith' in part) || part.turnsWith === undefined) continue
    const point = placeOf(part.turnsWith.about.point)
    const { direction } = part.turnsWith.about
    const key = [part.turnsWith.control, ...point, ...direction].join(' ')
    const held = axes.get(key)
    if (held === undefined)
      axes.set(key, { painted: [...painted], turn: { control: part.turnsWith.control, point, direction } })
    else held.painted.push(...painted)
  }
  const turning = [...axes.values()].map(({ painted, turn }): TurningPart => ({
    ...turn,
    mesh: meshOf(painted, materialBase),
  }))
  const still = all.filter(({ part }) => !('turnsWith' in part) || part.turnsWith === undefined)

  // The deck is the loft with an edge on the sheer; its first row is where the transom's face begins.
  const onSheer = all.find(
    ({ part }) =>
      part.op === 'loft' &&
      part.sections.some(
        (section) =>
          !('foot' in section) &&
          Object.values(section.strips).some((points) =>
            points.some((p) => !Array.isArray(p) && 'on' in p && p.on === 'hull.sheer'),
          ),
      ),
  )
  const { transom } = dressing.hull
  const aft = onSheer?.loft?.rows[0]?.points ?? []
  const [inner, outer] = [aft[0], aft[aft.length - 1]]
  const outward = inner !== undefined && outer !== undefined && inner[1] <= outer[1] ? [...aft].reverse() : [...aft]
  const surfaces = new Map(
    [...owner].flatMap(([name, id]): [string, readonly Face[]][] => {
      const found = built.get(id)
      return found === undefined ? [] : [[name, found.whole]]
    }),
  )
  return {
    fixed: meshOf(
      still.flatMap(({ painted }) => painted),
      materialBase,
    ),
    turning,
    finishes,
    cap:
      transom === undefined || aft.length === 0
        ? undefined
        : {
            abaft: transom.top[0],
            edge: [
              ...outward,
              ...outward
                .slice(0, -1)
                .reverse()
                .map(([x, y, z]): Vec3 => [x, -y, z]),
            ],
          },
    notBuilt: [],
    lays,
    surfaces,
    heightAt: (surface, x, y) => (surfaces.has(surface) ? fromAbove(surface, surface).heightAt(x, y) : undefined),
  }
}
