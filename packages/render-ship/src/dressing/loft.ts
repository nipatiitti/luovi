import type { DressingPart } from '@luovi/core'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import {
  cross2,
  directionAt,
  dot2,
  fillet,
  type Fillet,
  hermite,
  item,
  left,
  measured,
  type Measured,
  mix,
  monotoneSlopes,
  onFillet,
  type P2,
  plus,
  sampled,
  smooth,
  unit2,
} from './curve.ts'
import type { Frame } from './resolve.ts'
import type { Face, HeightField } from './surface.ts'

// A loft as rows of points: the outline of the surface at one x after another, every row with the same points in the
// same order, so that the surface is the quads between neighbouring rows. A row is made from the sections either side
// of it: each strip's curve is carried from section to section by a cubic that never overshoots, and the row's corners
// are rounded and its feet run into the surfaces they land on at that x, not at the sections. Along the loft a break is
// turned through by rows of its own: the arc of a rounded crease, the hollow a vanishing end runs into the surface it
// lands on with, and the quarter round a capped end draws in to its cap by.

export type Loft = Extract<DressingPart, { op: 'loft' }>
type Section = Loft['sections'][number]
type StripPoint = Extract<Section, { strips: unknown }>['strips'][string][number]

/** How finely a dressing's round parts are drawn. */
export interface DressingDetail {
  /** m, the most a loft's rows lie apart along x. */
  readonly step: number
  /** Points a curved strip is drawn with across. */
  readonly stripSamples: number
  /** Pieces the arc of a corner between two strips is drawn in. */
  readonly cornerPieces: number
  /** Pieces the hollow where a loft lands on a surface is drawn in. */
  readonly filletPieces: number
  /** m, the most the straight edge of an outline may stand off the curved surface it is laid on. */
  readonly sag: number
}

/**
 * The share of a line an arc at one end of it may take: a little under half, so that the arc at its other end never
 * meets it.
 */
const ROOM = 0.48

/** m, how far either side of a point the surface under it is read for its slope there. */
const REACH = 0.005

/** What a loft's first or last point is held to along the loft, besides its sections. */
type Hold =
  | { readonly kind: 'free' }
  | { readonly kind: 'curve'; readonly curve: 'hull.sheer' | 'hull.deckCentreline' }
  | { readonly kind: 'land'; readonly surface: string }

const sameHold = (a: Hold, b: Hold): boolean =>
  a.kind === b.kind &&
  (a.kind !== 'curve' || (b.kind === 'curve' && a.curve === b.curve)) &&
  (a.kind !== 'land' || (b.kind === 'land' && a.surface === b.surface))

/** One section as numbers that can be carried from section to section, value by value. */
interface Resolved {
  readonly x: number
  /** m, the radius the break here is rounded to; undefined where the loft passes smoothly through. */
  readonly crease: number | undefined
  /**
   * The corners, then each strip's points, then the corner radii, then the two feet's fillets. A strip's points are
   * places [y, z], or for a strip written in shares, the shares themselves.
   */
  readonly values: readonly number[]
  readonly start: Hold
  readonly end: Hold
}

/** One row of the loft: its points across, and the outline's direction at each in the plane it was drawn in. */
export interface Row {
  readonly x: number
  readonly points: readonly Vec3[]
  readonly directions: readonly P2[]
  /**
   * The way along the loft at each point, toward the next row, where the rows either side do not give it: in the arc
   * of a rounded crease or of a hollow, whose points may all be one where the edge is hard, and at the rim of a cap.
   */
  readonly lengthwise?: readonly Vec3[]
}

export interface BuiltLoft {
  /** The surface as written, to port where the loft has a side; the mirror image is the caller's to add. */
  readonly faces: Face[]
  /**
   * Every row, aft to forward. A hard crease's row comes twice, once for each side; a rounded crease, a vanishing
   * end's hollow and a capped end's edge are the rows of their arcs.
   */
  readonly rows: readonly Row[]
  /** The surface the first point of the outline lands on, and the last. */
  readonly landsOn: { readonly start: string | undefined; readonly end: string | undefined }
}

const isPair = (point: StripPoint): point is Extract<StripPoint, readonly unknown[]> => Array.isArray(point)

export const buildLoft = (
  loft: Loft,
  frame: Frame,
  surface: (name: string) => HeightField,
  detail: DressingDetail,
): BuiltLoft => {
  const strips = loft.strips
  const count = strips.length
  const stripOf = (section: Extract<Section, { strips: unknown }>, s: number): readonly StripPoint[] => {
    const name = item(strips, s)
    const points = Object.hasOwn(section.strips, name) ? section.strips[name] : undefined
    if (points === undefined) throw new Error(`Expected the strip ${name} in every section of ${loft.id}`)
    return points
  }
  const whole = loft.sections.flatMap((section) => ('foot' in section ? [] : [section]))
  const interior = (section: (typeof whole)[number], s: number): readonly StripPoint[] =>
    stripOf(section, s).slice(s === 0 ? 1 : 0, -1)
  /**
   * A strip no section bends is two points, unless it lies at a vanishing end (below); one written in shares
   * everywhere is carried as shares.
   */
  const curved = strips.map((_, s) => whole.some((section) => interior(section, s).length > 0))
  const shared = strips.map(
    (_, s) =>
      item(curved, s) && whole.every((section) => interior(section, s).every((p) => !isPair(p) && 'between' in p)),
  )
  /**
   * The strip that lies along the surface at each vanishing end, the one away from the foot. It is drawn with a
   * curved strip's points however straight it is, since the hollow the end runs into the surface with differs from
   * point to point across it.
   */
  const lying = loft.sections.flatMap((section, i) => {
    const beside = loft.sections[i === 0 ? 1 : i - 1]
    if (!('foot' in section) || beside === undefined || 'foot' in beside) return []
    const first = item(stripOf(beside, 0), 0)
    return [!isPair(first) && 'landsOn' in first ? count - 1 : 0]
  })
  const samples = curved.map((bent, s) => (bent || lying.includes(s) ? detail.stripSamples : 2))
  const offsets = samples.map((_, s) => 2 * (count + 1) + 2 * samples.slice(0, s).reduce((sum, n) => sum + n, 0))
  const radiiAt = 2 * (count + 1) + 2 * samples.reduce((sum, n) => sum + n, 0)
  const filletsAt = radiiAt + count - 1

  const height = (name: string, x: number, y: number): number => {
    const z = surface(name).heightAt(x, y)
    if (z === undefined) {
      throw new Error(`Expected ${name} under ${loft.id} at x ${x.toFixed(3)}, y ${y.toFixed(3)}, where it lands`)
    }
    return z
  }
  const holdOf = (point: StripPoint): Hold => {
    if (isPair(point) || 'between' in point) return { kind: 'free' }
    return 'on' in point ? { kind: 'curve', curve: point.on } : { kind: 'land', surface: point.landsOn }
  }
  const placeOf = (point: StripPoint, x: number): P2 => {
    if (isPair(point)) return [frame.coordinate(point[0]), frame.coordinate(point[1])]
    if ('on' in point) return frame.curveAt(point.on, x)
    if ('landsOn' in point) {
      const y = frame.coordinate(point.y)
      return [y, height(point.landsOn, x, y)]
    }
    throw new Error(`Expected a place for the end of a strip of ${loft.id}`)
  }

  const resolveWhole = (section: (typeof whole)[number]): Resolved => {
    const { x } = section
    const corners: P2[] = [placeOf(item(stripOf(section, 0), 0), x)]
    const points: number[] = []
    strips.forEach((_, s) => {
      const written = stripOf(section, s)
      const from = item(corners, s)
      const to = placeOf(item(written, written.length - 1), x)
      corners.push(to)
      const share = (point: StripPoint): P2 | undefined =>
        !isPair(point) && 'between' in point ? point.between : undefined
      const level = {
        start: loft.mirror && s === 0 && Math.abs(from[0]) < 1e-9,
        end: loft.mirror && s === count - 1 && Math.abs(to[0]) < 1e-9,
      }
      const through = item(shared, s)
        ? [[0, 0] as const, ...interior(section, s).map((point) => share(point) ?? ([0, 0] as const)), [1, 1] as const]
        : [
            from,
            ...interior(section, s).map((point): P2 => {
              const [fy, fz] = share(point) ?? [0, 0]
              return share(point) === undefined
                ? placeOf(point, x)
                : [from[0] + fy * (to[0] - from[0]), from[1] + fz * (to[1] - from[1])]
            }),
            to,
          ]
      // A strip no section bends is straight however many points it is drawn with: it is never taken through the
      // curve that would carry it level across the centreplane.
      const curve = measured(
        item(curved, s) ? smooth(through, item(shared, s) ? { start: level.start, end: false } : level) : through,
      )
      for (const [a, b] of sampled(curve, 0, curve.length, item(samples, s)).points) points.push(a, b)
    })
    const first = item(stripOf(section, 0), 0)
    const final = stripOf(section, count - 1)
    const last = item(final, final.length - 1)
    const filletOf = (point: StripPoint): number => (!isPair(point) && 'landsOn' in point ? point.fillet : 0)
    return {
      x,
      crease: section.crease,
      values: [...corners.flat(), ...points, ...(section.corners ?? loft.corners), filletOf(first), filletOf(last)],
      start: holdOf(first),
      end: holdOf(last),
    }
  }

  /** The section of a vanishing end: the strip on the centreplane lies along the surface out to the foot, the rest at the foot. */
  const resolveVanishing = (section: Extract<Section, { foot: unknown }>, neighbour: Resolved): Resolved => {
    const { x, foot } = section
    const y = frame.coordinate(foot.y)
    const at = (share: number): P2 => [y * share, height(foot.landsOn, x, y * share)]
    const footFirst = neighbour.start.kind === 'land'
    const corners = strips.map((_, s): P2 => (footFirst ? at(1) : at(s === 0 ? 0 : 1)))
    corners.push(footFirst ? at(0) : at(1))
    const points = strips.flatMap((_, s) => {
      const lying = s === (footFirst ? count - 1 : 0)
      return Array.from({ length: item(samples, s) }, (__, k): P2 => {
        const share = k / (item(samples, s) - 1)
        if (item(shared, s)) return [share, share]
        return lying ? at(footFirst ? 1 - share : share) : at(1)
      })
    })
    const land: Hold = { kind: 'land', surface: foot.landsOn }
    return {
      x,
      crease: undefined,
      values: [
        ...corners.flat(),
        ...points.flat(),
        ...strips.slice(1).map(() => 0),
        footFirst ? foot.fillet : 0,
        footFirst ? 0 : foot.fillet,
      ],
      start: footFirst ? land : { kind: 'free' },
      end: footFirst ? { kind: 'free' } : land,
    }
  }

  const resolvedWhole = new Map(whole.map((section) => [section, resolveWhole(section)]))
  const sections = loft.sections.map((section, i): Resolved => {
    const beside = loft.sections[i === 0 ? 1 : i - 1]
    const known = 'foot' in section ? undefined : resolvedWhole.get(section)
    const neighbour = beside === undefined || 'foot' in beside ? undefined : resolvedWhole.get(beside)
    if (known !== undefined) return known
    if (!('foot' in section) || neighbour === undefined) {
      throw new Error(`Expected a whole section beside the vanishing end of ${loft.id}`)
    }
    return resolveVanishing(section, neighbour)
  })
  const landsStart = sections.some((section) => section.start.kind === 'land')
  const landsEnd = sections.some((section) => section.end.kind === 'land')

  /**
   * The row's outline from one section's worth of values: strips joined, corners rounded, feet run into their surfaces.
   * `inset` draws the whole outline in by so much, m, as the rounded edge of a cap does on the way to the cap.
   */
  const outline = (values: readonly number[], x: number, start: Hold, end: Hold, inset = 0): Omit<Row, 'x'> => {
    const pair = (at: number): P2 => [item(values, at), item(values, at + 1)]
    const held = (hold: Hold, written: P2): P2 => {
      if (hold.kind === 'curve') return frame.curveAt(hold.curve, x)
      return hold.kind === 'land' ? [written[0], surface(hold.surface).heightAt(x, written[0]) ?? written[1]] : written
    }
    /** The line along the surface a foot stands on, in the section's plane, to the outside of the loft. */
    const ground = (hold: Hold, at: P2, strip: P2): P2 => {
      const field = hold.kind === 'land' ? surface(hold.surface) : undefined
      const [inner, outer] = [field?.heightAt(x, at[0] - REACH), field?.heightAt(x, at[0] + REACH)]
      const along = unit2([2 * REACH, inner === undefined || outer === undefined ? 0 : outer - inner])
      return cross2(strip, along) > 0 ? along : [-along[0], -along[1]]
    }
    const placed = Array.from({ length: count + 1 }, (_, k) => pair(2 * k))
    placed[0] = held(start, item(placed, 0))
    placed[count] = held(end, item(placed, count))
    const strung = strips.map((_, s): Measured => {
      const [from, to] = [item(placed, s), item(placed, s + 1)]
      const n = item(samples, s)
      const written = Array.from({ length: n }, (__, k) => pair(item(offsets, s) + 2 * k))
      if (item(shared, s)) {
        return measured(
          written.map(([fy, fz]): P2 => [from[0] + fy * (to[0] - from[0]), from[1] + fz * (to[1] - from[1])]),
        )
      }
      // The ends are where the row holds them, so the strip between is moved with them, each point by its share.
      const [off0, off1] = [plus(from, item(written, 0), -1), plus(to, item(written, n - 1), -1)]
      return measured(written.map((point, k) => plus(plus(point, off0, 1 - k / (n - 1)), off1, k / (n - 1))))
    })
    const rounded = (lines: readonly Measured[], radii: readonly number[]): Fillet[] =>
      lines.slice(1).map((next, s) => {
        const before = item(lines, s)
        return fillet(before, next, item(radii, s), ROOM * before.length, ROOM * next.length)
      })
    const asked = strips.slice(1).map((_, s) => Math.max(0, item(values, radiiAt + s)))

    /**
     * The outline drawn in: every strip moved to its right, which is the inside, each of its points square to it. A
     * corner goes to where the two strips moved in meet, a foot along the surface it stands on to where its strip
     * moved in meets that, and a strip's ends go with them as its ends go to where a row holds them. A corner's arc
     * keeps its centre: smaller by the inset where it bulges out, down to a hard edge, and larger where it is hollow.
     */
    const drawnIn = (): { corners: P2[]; curves: Measured[]; radii: number[] } => {
      const ways = strung.map((curve) => [directionAt(curve, 0), directionAt(curve, curve.length)] as const)
      const foot = (hold: Hold, at: P2, way: P2): P2 => {
        if (hold.kind !== 'land') {
          // An end on the centreplane of a mirrored loft meets its own image there, and the outline crosses level:
          // it moves in along the centreplane and never off it, which a sampled strip's first span would take it.
          const meets = loft.mirror && Math.abs(at[0]) < 1e-9
          return plus(at, left(meets ? unit2([way[0], 0], way) : way), -inset)
        }
        const out = ground(hold, at, way)
        const sine = cross2(way, out)
        // A strip that lies along the surface never meets it again however far it is moved in.
        return sine > 1e-6 ? held(hold, plus(at, out, -inset / sine)) : at
      }
      const corners = placed.map((corner, k): P2 => {
        if (k === 0) return foot(start, corner, item(ways, 0)[0])
        if (k === count) return foot(end, corner, item(ways, count - 1)[1])
        const [before, after] = [left(item(ways, k - 1)[1]), left(item(ways, k)[0])]
        const spread = 1 + dot2(before, after)
        // Two strips that double back on each other never meet once moved in.
        return spread > 1e-6 ? plus(corner, plus(before, after), -inset / spread) : plus(corner, before, -inset)
      })
      const curves = strung.map((curve, s): Measured => {
        const n = curve.points.length
        const moved = curve.points.map((point, k) =>
          plus(point, left(directionAt(curve, item(curve.along, k))), -inset),
        )
        const [off0, off1] = [
          plus(item(corners, s), item(moved, 0), -1),
          plus(item(corners, s + 1), item(moved, n - 1), -1),
        ]
        return measured(moved.map((point, k) => plus(plus(point, off0, 1 - k / (n - 1)), off1, k / (n - 1))))
      })
      // An arc that turns to the right bulges out, the outside being on the outline's left.
      const radii = rounded(strung, asked).map((arc) => Math.max(0, arc.radius + Math.sign(arc.sweep) * inset))
      return { corners, curves, radii }
    }
    const { corners, curves, radii } = inset > 0 ? drawnIn() : { corners: placed, curves: strung, radii: asked }
    const joints = rounded(curves, radii)
    const snapped = (hold: Hold, point: P2): P2 =>
      hold.kind === 'land' ? [point[0], surface(hold.surface).heightAt(x, point[0]) ?? point[1]] : point

    const firstCurve = item(curves, 0)
    const lastCurve = item(curves, count - 1)
    const fillets = [Math.max(0, item(values, filletsAt)), Math.max(0, item(values, filletsAt + 1))] as const
    const room = (radius: number): number => 6 * radius + 0.01
    // A foot at the start arrives along the surface from outside; one at the end leaves along it.
    const arriving = measured([
      plus(item(corners, 0), ground(start, item(corners, 0), directionAt(firstCurve, 0)), room(fillets[0])),
      item(corners, 0),
    ])
    const leaving = measured([
      item(corners, count),
      plus(
        item(corners, count),
        ground(end, item(corners, count), directionAt(lastCurve, lastCurve.length)),
        room(fillets[1]),
      ),
    ])
    const footStart = fillet(
      arriving,
      firstCurve,
      start.kind === 'land' ? fillets[0] : 0,
      arriving.length,
      ROOM * firstCurve.length,
    )
    const footEnd = fillet(
      lastCurve,
      leaving,
      end.kind === 'land' ? fillets[1] : 0,
      ROOM * lastCurve.length,
      leaving.length,
    )

    const points: P2[] = []
    const directions: P2[] = []
    const arc = (round: Fillet, from: number, to: number, pieces: number, hold?: Hold): void => {
      for (let q = from; q <= to; q += 1) {
        const { point, direction } = onFillet(round, q / pieces)
        points.push(hold === undefined ? point : snapped(hold, point))
        directions.push(direction)
      }
    }
    if (landsStart) {
      arc(footStart, 0, 0, detail.filletPieces, start)
      arc(footStart, 1, detail.filletPieces - 1, detail.filletPieces)
    }
    curves.forEach((curve, s) => {
      const cutStart = s === 0 ? footStart.b : item(joints, s - 1).b
      const cutEnd = s === count - 1 ? footEnd.a : item(joints, s).a
      const piece = sampled(curve, cutStart, curve.length - cutEnd, item(samples, s))
      points.push(...piece.points)
      directions.push(...piece.directions)
      if (s < count - 1) arc(item(joints, s), 1, detail.cornerPieces - 1, detail.cornerPieces)
    })
    if (landsEnd) {
      arc(footEnd, 1, detail.filletPieces - 1, detail.filletPieces)
      arc(footEnd, detail.filletPieces, detail.filletPieces, detail.filletPieces, end)
    }
    return { points: points.map(([y, z]): Vec3 => [x, y, z]), directions }
  }

  // A run is a stretch the loft passes smoothly through: from one crease, or one end, to the next. Two sections at one
  // x are a run of their own, ruled straight from the one to the other.
  const groups: Row[][] = []
  /** m, the radius the break between each group and the one before it is rounded to. */
  const breaks: number[] = []
  const trimZone = (end: Loft['ends']['aft']): readonly [number, number] | undefined => {
    if (typeof end !== 'object' || !('trimmed' in end)) return undefined
    const xs = end.trimmed.map(([x]) => x)
    return [Math.min(...xs) - detail.step, Math.max(...xs) + detail.step]
  }
  const fine = [trimZone(loft.ends.aft), trimZone(loft.ends.forward)].flatMap((zone) =>
    zone === undefined ? [] : [zone],
  )
  const curveKnots = (['hull.sheer', 'hull.deckCentreline'] as const).flatMap((curve) =>
    sections.some((section) =>
      [section.start, section.end].some((hold) => hold.kind === 'curve' && hold.curve === curve),
    )
      ? frame.knots(curve)
      : [],
  )
  /** One row of a run: where it lies, how far its outline is drawn in, and the cap it is the rim of, if of either. */
  interface Station {
    readonly x: number
    readonly inset: number
    readonly rim: -1 | 0 | 1
  }
  /**
   * The rows of a capped end's rounded edge, from the last whole outline to the cap: a quarter round of `radius` that
   * ends at `at`, the outline drawn in by as much as the round has come in toward the cap that faces along `facing`.
   */
  const edge = (at: number, radius: number, facing: -1 | 1): Station[] =>
    Array.from({ length: radius > 0 ? detail.filletPieces : 0 }, (_, k): Station => {
      const lean = ((Math.PI / 2) * (k + 1)) / detail.filletPieces
      return {
        x: at + facing * radius * (Math.sin(lean) - 1),
        inset: radius * (1 - Math.cos(lean)),
        rim: k + 1 === detail.filletPieces ? facing : 0,
      }
    })
  const cappedTo = (end: Loft['ends']['aft']): number => (typeof end === 'object' && 'capped' in end ? end.capped : 0)

  let from = 0
  while (from < sections.length - 1) {
    const first = item(sections, from)
    if (from > 0) breaks.push(first.crease ?? 0)
    if (item(sections, from + 1).x === first.x) {
      const second = item(sections, from + 1)
      const apart = Math.max(...first.values.map((value, k) => Math.abs(value - item(second.values, k))))
      const pieces = Math.max(1, Math.ceil(apart / detail.step))
      groups.push(
        Array.from({ length: pieces + 1 }, (_, k): Row => {
          const values = first.values.map((value, c) => value + ((item(second.values, c) - value) * k) / pieces)
          const [start, end] =
            sameHold(first.start, second.start) && sameHold(first.end, second.end)
              ? [first.start, first.end]
              : [{ kind: 'free' } as const, { kind: 'free' } as const]
          return { x: first.x, ...outline(values, first.x, start, end) }
        }),
      )
      from += 1
      continue
    }
    let to = from + 1
    while (
      to < sections.length - 1 &&
      item(sections, to).crease === undefined &&
      item(sections, to + 1).x > item(sections, to).x
    )
      to += 1
    const run = sections.slice(from, to + 1)
    const xs = run.map((section) => section.x)
    const slopes = item(run, 0).values.map((_, c) =>
      monotoneSlopes(
        xs,
        run.map((section) => item(section.values, c)),
      ),
    )
    const [x0, x1] = [item(xs, 0), item(xs, xs.length - 1)]
    const wanted = new Set<number>(xs)
    xs.slice(1).forEach((x, i) => {
      const before = item(xs, i)
      const pieces = Math.ceil((x - before) / detail.step)
      for (let k = 1; k < pieces; k += 1) wanted.add(before + ((x - before) * k) / pieces)
    })
    for (const knot of curveKnots) if (knot > x0 && knot < x1) wanted.add(knot)
    for (const [low, high] of fine) {
      for (let x = Math.max(x0, low); x <= Math.min(x1, high); x += detail.step / 4) wanted.add(x)
    }
    // A capped end is rounded over the last of the run, and over no more than half of a run shorter than two radii.
    const round = {
      aft: from === 0 ? Math.min(cappedTo(loft.ends.aft), (x1 - x0) / 2) : 0,
      forward: to === sections.length - 1 ? Math.min(cappedTo(loft.ends.forward), (x1 - x0) / 2) : 0,
    }
    const [whole0, whole1] = [x0 + round.aft, x1 - round.forward]
    wanted.add(whole0).add(whole1)
    const sorted = [...wanted]
      .filter((x) => x > whole0 - 1e-7 && x < whole1 + 1e-7)
      .sort((a, b) => a - b)
      .filter((x, i, all) => i === 0 || x - item(all, i - 1) > 1e-7)
    const stations: Station[] = [
      ...edge(x0, round.aft, -1).reverse(),
      ...sorted.map((x): Station => ({ x, inset: 0, rim: 0 })),
      ...edge(x1, round.forward, 1),
    ]
    groups.push(
      stations.map(({ x, inset, rim }): Row => {
        const i = Math.max(0, Math.min(run.length - 2, run.findIndex((section) => section.x > x) - 1))
        const at = x >= x1 ? run.length - 2 : i
        const [a, b] = [item(run, at), item(run, at + 1)]
        const values = a.values.map((value, c) =>
          hermite(a.x, b.x, value, item(b.values, c), item(item(slopes, c), at), item(item(slopes, c), at + 1), x),
        )
        const start: Hold = sameHold(a.start, b.start)
          ? a.start
          : x === a.x
            ? a.start
            : x === b.x
              ? b.start
              : { kind: 'free' }
        const end: Hold = sameHold(a.end, b.end) ? a.end : x === a.x ? a.end : x === b.x ? b.end : { kind: 'free' }
        const drawn = outline(values, x, start, end, inset)
        if (rim === 0) return { x, ...drawn }
        // At the rim the round has turned square to the loft and runs in across the cap, so the rim faces as the cap.
        const lengthwise = drawn.directions.map((direction): Vec3 => {
          const [ny, nz] = left(direction)
          return [0, -rim * ny, -rim * nz]
        })
        return { x, ...drawn, lengthwise }
      }),
    )
    from = to
  }

  // Where an end vanishes, every strip but the one lying on the surface is one point, the foot, and has no direction
  // of its own there: it faces as it does a row away, which is what it tends to as it closes.
  const vanished = (rows: Row[], at: number, beside: number, footFirst: boolean): void => {
    const [row, neighbour] = [rows[at], rows[beside]]
    if (row === undefined || neighbour === undefined) return
    const foot = item(row.points, footFirst ? 0 : row.points.length - 1)
    const atFoot = (point: Vec3): boolean => Math.hypot(point[1] - foot[1], point[2] - foot[2]) < 1e-9
    rows[at] = {
      ...row,
      directions: row.directions.map((direction, c) =>
        atFoot(item(row.points, c)) ? item(neighbour.directions, c) : direction,
      ),
    }
  }
  const [firstGroup, lastGroup] = [item(groups, 0), item(groups, groups.length - 1)]
  if (loft.ends.aft === 'vanishing') vanished(firstGroup, 0, 1, item(sections, 0).start.kind === 'land')
  if (loft.ends.forward === 'vanishing') {
    const footFirst = item(sections, sections.length - 1).start.kind === 'land'
    vanished(lastGroup, lastGroup.length - 1, lastGroup.length - 2, footFirst)
  }

  // Every break along the loft is turned through column by column, each by an arc of its own, and the rows of the
  // arcs take the place of the row at the break and of any the arcs have reached past.
  const columns = item(firstGroup, 0).points.length
  const column = (rows: readonly Row[], c: number): Vec3[] => rows.map((row) => item(row.points, c))
  const creases = groups.slice(1).map((next, i): Bend[] | undefined => {
    const before = item(groups, i)
    const [last, first] = [item(before, before.length - 1), item(next, 0)]
    // Two rows at a break are one line unless their ends are held differently; those stay the hard edge they were.
    const meets = last.points.every((point, c) => distance3(point, item(first.points, c)) < 1e-9)
    if (item(breaks, i) <= 0 || !meets) return undefined
    return Array.from({ length: columns }, (_, c) =>
      bend(column(before, c), column(next, c), item(breaks, i), detail.cornerPieces),
    )
  })
  /**
   * The hollow a vanishing end runs into the surface it lands on with: each column's line turned into the line along
   * the surface it comes down onto, by the arc of the foot's own fillet. The arc ends on the surface beyond the end's
   * row, as a foot's hollow across the loft ends outside the foot. Toward the foot the loft loses the height a hollow
   * runs out of, and at the foot it has none: a column's hollow is of no greater radius than the column lies from the
   * foot along the end's row, so it runs out into the foot and leaves the foot's own line where it was.
   */
  const hollow = (rows: readonly Row[], section: Section | undefined, forward: boolean): Bend[] | undefined => {
    if (section === undefined || !('foot' in section)) return undefined
    const field = surface(section.foot.landsOn)
    const resolved = item(sections, forward ? sections.length - 1 : 0)
    const foot = item(
      item(rows, forward ? rows.length - 1 : 0).points,
      resolved.start.kind === 'land' ? 0 : columns - 1,
    )
    return Array.from({ length: columns }, (_, c): Bend => {
      const line = column(rows, c)
      const at = item(line, forward ? line.length - 1 : 0)
      const radius = Math.min(section.foot.fillet, distance3(at, foot))
      const way = setOff(forward ? [...line].reverse() : line)
      const level = way === undefined ? 0 : Math.hypot(way[0], way[1])
      // A line that has no length, or that stands upright on the surface, has no way along the surface to turn to.
      if (way === undefined || level < 1e-9) return still(at, [1, 0, 0], detail.filletPieces)
      // The way along the loft toward its forward end, as rows run, laid level and then into the surface's slope.
      const [hx, hy] = [((forward ? -1 : 1) * way[0]) / level, ((forward ? -1 : 1) * way[1]) / level]
      const [low, high] = [
        field.heightAt(at[0] - REACH * hx, at[1] - REACH * hy),
        field.heightAt(at[0] + REACH * hx, at[1] + REACH * hy),
      ]
      const slope = low === undefined || high === undefined ? 0 : (high - low) / (2 * REACH)
      const along = scale(normalize([hx, hy, slope], [hx, hy, 0]), lengthOf(line))
      const turned = forward
        ? bend(line, [at, add(at, along)], radius, detail.filletPieces)
        : bend([sub(at, along), at], line, radius, detail.filletPieces)
      // The arc's far end is where it touches the surface, which is the surface's own height there and not its slope's.
      const toe = forward ? detail.filletPieces : 0
      return {
        ...turned,
        points: turned.points.map((point, q): Vec3 =>
          q === toe ? [point[0], point[1], field.heightAt(point[0], point[1]) ?? point[2]] : point,
        ),
      }
    })
  }
  const hollows = {
    aft: hollow(firstGroup, loft.sections[0], false),
    forward: hollow(lastGroup, loft.sections[loft.sections.length - 1], true),
  }
  /** Whether an arc at the end of a run has taken the place of this row of it: the row lies within the arc's reach. */
  const taken = (row: Row, end: Row, arcs: readonly Bend[] | undefined, startsHere: boolean): boolean =>
    (arcs ?? []).some(({ points }, c) => {
      const corner = item(end.points, c)
      const reach = distance3(item(points, startsHere ? 0 : points.length - 1), corner)
      return distance3(item(row.points, c), corner) < reach - 1e-9
    })
  const laid: Row[][] = []
  let open: Row[] = hollows.aft === undefined ? [] : through(hollows.aft, item(firstGroup, 0), item(firstGroup, 0))
  groups.forEach((rows, i) => {
    const [first, last] = [item(rows, 0), item(rows, rows.length - 1)]
    const [before, after] = [
      i === 0 ? hollows.aft : creases[i - 1],
      i === groups.length - 1 ? hollows.forward : creases[i],
    ]
    open.push(
      ...rows.filter((row, k) => {
        if (k === 0) return before === undefined
        if (k === rows.length - 1) return after === undefined
        return !taken(row, first, before, false) && !taken(row, last, after, true)
      }),
    )
    const next = groups[i + 1]?.[0]
    if (after !== undefined) open.push(...through(after, last, next ?? last))
    else if (next !== undefined) {
      laid.push(open)
      open = []
    }
  })
  laid.push(open)

  trim(laid, loft.ends)
  return {
    faces: [...laid.flatMap(skin), ...caps(laid, loft.ends)],
    rows: laid.flat(),
    landsOn: {
      start: sections.flatMap((section) => (section.start.kind === 'land' ? [section.start.surface] : []))[0],
      end: sections.flatMap((section) => (section.end.kind === 'land' ? [section.end.surface] : []))[0],
    },
  }
}

const distance3 = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

const lengthOf = (line: readonly Vec3[]): number =>
  line.slice(1).reduce((sum, point, i) => sum + distance3(point, item(line, i)), 0)

/** The way a line sets off from its first point: toward the first of its points that lies anywhere else. */
const setOff = (line: readonly Vec3[]): Vec3 | undefined => {
  const origin = item(line, 0)
  const next = line.find((point) => distance3(point, origin) > 1e-9)
  return next === undefined ? undefined : normalize(sub(next, origin), [1, 0, 0])
}

/**
 * One column's line turned through a break: `pieces` + 1 points from where the arc leaves the line before the break
 * to where it meets the line after, and the way along the loft at each.
 */
interface Bend {
  readonly points: readonly Vec3[]
  readonly headings: readonly Vec3[]
}

/** The bend of a line that does not turn, or has nowhere to turn: every point the break itself. */
const still = (at: Vec3, way: Vec3, pieces: number): Bend => ({
  points: Array.from({ length: pieces + 1 }, () => at),
  headings: Array.from({ length: pieces + 1 }, () => way),
})

/**
 * The arc of `radius` that turns one line along the loft into the next, `before` ending where `after` starts. The two
 * are laid flat in the plane of their ways at the break and the arc is fitted against them there as a corner's is
 * across the loft, so it runs smoothly out of a curved line and takes a smaller radius where either line is too short
 * for it. A radius that does not fit at all, or of 0, leaves every point at the break with the ways still turning from
 * the one line's to the other's: a hard edge with a normal on each side.
 */
const bend = (before: readonly Vec3[], after: readonly Vec3[], radius: number, pieces: number): Bend => {
  const corner = item(after, 0)
  const [back, out] = [setOff([...before].reverse()), setOff(after)]
  const into = back === undefined ? out : scale(back, -1)
  const onward = out ?? into
  if (into === undefined || onward === undefined) return still(corner, [1, 0, 0], pieces)
  // What of the way on is square to the way in: with the way in it spans the plane the line turns in.
  const square = sub(onward, scale(into, dot(onward, into)))
  const size = Math.hypot(square[0], square[1], square[2])
  if (size < 1e-9) return still(corner, into, pieces)
  const up = scale(square, 1 / size)
  const flat = (point: Vec3): P2 => [dot(sub(point, corner), into), dot(sub(point, corner), up)]
  const raised = ([a, b]: P2): Vec3 => add(scale(into, a), scale(up, b))
  const distinct = (line: readonly P2[]): P2[] =>
    line.filter(
      (point, i) => i === 0 || Math.hypot(point[0] - item(line, i - 1)[0], point[1] - item(line, i - 1)[1]) > 1e-9,
    )
  const [first, second] = [measured(distinct(before.map(flat))), measured(distinct(after.map(flat)))]
  const arc = fillet(first, second, radius, ROOM * first.length, ROOM * second.length)
  const along = Array.from({ length: pieces + 1 }, (_, q) => onFillet(arc, q / pieces))
  return {
    points: along.map(({ point }) => add(corner, raised(point))),
    headings: along.map(({ direction }) => normalize(raised(direction), into)),
  }
}

/** The rows that carry a loft through a break: each column's bend, facing across as the rows either side turn to. */
const through = (arcs: readonly Bend[], from: Row, to: Row): Row[] =>
  Array.from({ length: item(arcs, 0).points.length }, (_, q): Row => ({
    x: from.x,
    points: arcs.map(({ points }) => item(points, q)),
    directions: from.directions.map((direction, c) =>
      unit2(mix(direction, item(to.directions, c), q / (item(arcs, 0).points.length - 1)), direction),
    ),
    lengthwise: arcs.map(({ headings }) => item(headings, q)),
  }))

/** x of a trim line at height z: straight between its points, upright beyond its ends. */
const lineAt = (line: readonly (readonly [number, number])[], z: number): number => {
  const next = line.findIndex(([, height]) => height >= z)
  if (next <= 0) return item(line, next < 0 ? line.length - 1 : 0)[0]
  const [[x0, z0], [x1, z1]] = [item(line, next - 1), item(line, next)]
  return x0 + ((x1 - x0) * (z - z0)) / (z1 - z0)
}

const between3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

/**
 * Cuts the ends of a loft that are trimmed. Each line of points along the loft is cut where it passes through the trim
 * line, and the rows from there to the first row the trim leaves whole are laid again between the two, so that the
 * loft's edge lies in the trim's surface and its rows stay as many across.
 */
const trim = (groups: Row[][], ends: Loft['ends']): void => {
  const cut = (rows: Row[], line: readonly (readonly [number, number])[], keeps: 1 | -1): Row[] => {
    const columns = item(rows, 0).points.length
    /** How far a point is inside what the trim keeps, along x. */
    const inside = (point: Vec3): number => keeps * (point[0] - lineAt(line, point[2]))
    const firstKept = Array.from({ length: columns }, (_, c) => {
      const k = rows.findIndex((row) => inside(item(row.points, c)) >= 0)
      return k < 0 ? rows.length - 1 : k
    })
    const safe = Math.max(...firstKept)
    if (safe === 0) return rows
    const safeRow = item(rows, safe)
    /** A line's point and direction at share t between rows k and k + 1. */
    const along = (c: number, k: number, t: number): { point: Vec3; direction: P2 } => {
      const [a, b] = [item(rows, k), item(rows, Math.min(rows.length - 1, k + 1))]
      return {
        point: between3(item(a.points, c), item(b.points, c), t),
        direction: unit2(mix(item(a.directions, c), item(b.directions, c), t)),
      }
    }
    const relaid = Array.from({ length: safe }, (_, q): Row => {
      const placed = Array.from({ length: columns }, (__, c) => {
        const k = item(firstKept, c)
        const [outsideAt, insideAt] =
          k === 0 ? [0, 0] : [inside(item(item(rows, k - 1).points, c)), inside(item(item(rows, k).points, c))]
        // Where this line crosses the trim, as a row number that may fall between two rows.
        const crossing = k === 0 ? 0 : k - 1 + outsideAt / (outsideAt - insideAt)
        const at = crossing + ((safe - crossing) * q) / safe
        const whole = Math.min(safe - 1, Math.floor(at))
        return along(c, whole, at - whole)
      })
      return { x: safeRow.x, points: placed.map((p) => p.point), directions: placed.map((p) => p.direction) }
    })
    return [...relaid, ...rows.slice(safe)]
  }
  const [aft, forward] = [ends.aft, ends.forward]
  if (typeof aft === 'object' && 'trimmed' in aft) groups[0] = cut(item(groups, 0), aft.trimmed, 1)
  if (typeof forward === 'object' && 'trimmed' in forward) {
    const last = groups.length - 1
    groups[last] = cut([...item(groups, last)].reverse(), forward.trimmed, -1).reverse()
  }
}

/** m^2, twice the area under which a triangle is a line or a point and is left out. */
const LEAST = 1e-12

/** The surface through a run of rows, each point's normal the lengthwise direction crossed with the outline's. */
const skin = (rows: readonly Row[]): Face[] => {
  const normals = rows.map((row, k) => {
    const [before, after] = [item(rows, Math.max(0, k - 1)), item(rows, Math.min(rows.length - 1, k + 1))]
    return row.points.map((_, c): Vec3 => {
      const [dy, dz] = item(row.directions, c)
      const lengthwise = row.lengthwise?.[c] ?? normalize(sub(item(after.points, c), item(before.points, c)), [1, 0, 0])
      const [ny, nz] = left([dy, dz])
      return normalize(cross(lengthwise, [0, dy, dz]), [0, ny, nz])
    })
  })
  const faces: Face[] = []
  const corner = (k: number, c: number): Face[number] => ({
    position: item(item(rows, k).points, c),
    normal: item(item(normals, k), c),
  })
  for (let k = 0; k + 1 < rows.length; k += 1) {
    for (let c = 0; c + 1 < item(rows, k).points.length; c += 1) {
      const [a, b, d, e] = [corner(k, c), corner(k + 1, c), corner(k + 1, c + 1), corner(k, c + 1)]
      for (const face of [
        [a, b, d],
        [a, d, e],
      ] as const) {
        const [p, q, r] = face
        const twice = cross(sub(q.position, p.position), sub(r.position, p.position))
        if (twice[0] * twice[0] + twice[1] * twice[1] + twice[2] * twice[2] > LEAST * LEAST) faces.push(face)
      }
    }
  }
  return faces
}

/** The flat caps of a loft's capped ends: the end row closed straight from its last point to its first. */
const caps = (groups: readonly (readonly Row[])[], ends: Loft['ends']): Face[] => {
  const cap = (row: Row, facing: Vec3): Face[] => {
    const n = row.points.length
    const sum = row.points.reduce<Vec3>((total, p) => [total[0] + p[0], total[1] + p[1], total[2] + p[2]], [0, 0, 0])
    const centre: Vec3 = [sum[0] / n, sum[1] / n, sum[2] / n]
    return row.points.flatMap((point, c): Face[] => {
      const next = item(row.points, (c + 1) % n)
      const out = cross(sub(point, centre), sub(next, centre))
      const twice = out[0] * facing[0] + out[1] * facing[1] + out[2] * facing[2]
      if (Math.abs(twice) < LEAST) return []
      const ring = twice > 0 ? [centre, point, next] : [centre, next, point]
      return [ring.map((position) => ({ position, normal: facing }))]
    })
  }
  const first = item(item(groups, 0), 0)
  const lastGroup = item(groups, groups.length - 1)
  return [
    ...(typeof ends.aft === 'object' && 'capped' in ends.aft ? cap(first, [-1, 0, 0]) : []),
    ...(typeof ends.forward === 'object' && 'capped' in ends.forward
      ? cap(item(lastGroup, lastGroup.length - 1), [1, 0, 0])
      : []),
  ]
}
