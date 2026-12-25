import { createRng } from '@luovi/core'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'
import { bendTo, cut, distance, lengthOf, rounded } from './rope-paths.ts'

// What the rope beyond a belay does, as a centreline from the belay to the bitter end: it falls and lies on the
// surfaces it names, in loose loops or as a coil, or it hangs gathered from a hook. Nothing here is simulated. A tail
// is a function of where its belay is, how much rope is left over and which way is down.

/** z of a named surface's top over a point of the body's plan, m; undefined where the surface is not under it. */
export type SurfaceHeight = (surface: string, x: number, y: number) => number | undefined

/** The picture's own choices for a free rope. */
export interface TailSettings {
  /** rad, the most a rope turns between two points of its centreline. */
  readonly arcStep: number
  /** Diameters of rope in the radius a free rope bends to, where it turns over an edge or hangs in a bight. */
  readonly bend: number
  /** m, the most between two points of a rope that lies on a level surface, and the least height of an edge it drops from. */
  readonly layStep: number
  /** The share of its radius by which a lying rope's centreline may stand off the surface between two of its points. */
  readonly layFit: number
}

/**
 * The loops a tail lies in, as one centreline from the bitter end at the bottom up to where the newest rope lands on
 * top. It is fixed at load: the bitter end and the loops over it stay where they are as the tail grows and shrinks,
 * and only the top of the pile comes and goes, as rope falls on a heap and is drawn from it.
 */
export interface Pile {
  readonly points: readonly Vec3[]
  /** m of rope from the bitter end to each point. */
  readonly along: readonly number[]
  /** m of rope in one loop. */
  readonly turn: number
  /** [x, y] seen from above, the middle of the pile, and how far from it its loops reach, m. */
  readonly centre: readonly [number, number]
  readonly rim: number
}

/**
 * The pile for a tail that lies at `centre` ([x, y] seen from above) in loops `loop` m across, their centres
 * wandering up to `spread` m either way fore and aft and athwartships from draws of `seed`, long enough for `length`
 * m of rope. `floor` is the surface's height under a point. A coil is a heap that does not wander. `mirrored` lays
 * the mirror image.
 *
 * The rope is laid from the bitter end up, and every point of it rests on the surface or on the rope already laid
 * under it, a round on a round. So a coil stacks turn on turn, and a heap's loops lie over the loops they cross and
 * come down to the surface between, rising and falling no more steeply than the rope bends.
 */
export const pileOf = (
  { centre, loop }: { readonly centre: readonly [number, number]; readonly loop: number },
  spread: readonly [number, number],
  seed: number,
  diameter: number,
  length: number,
  floor: (x: number, y: number) => number | undefined,
  mirrored: boolean,
  settings: TailSettings,
): Pile => {
  const rng = createRng(seed >>> 0)
  const wander = (): readonly [number, number] => [
    centre[0] + spread[0] * (2 * rng.nextF64() - 1),
    centre[1] + spread[1] * (2 * rng.nextF64() - 1),
  ]
  // The rope is laid in steps of half its diameter, so that no crossing falls between two of them, and what is
  // drawn is thinned afterwards.
  const pieces = Math.ceil((2 * Math.PI * loop) / diameter)
  const side = mirrored ? -1 : 1
  const level = floor(centre[0], side * centre[1]) ?? 0
  const plan: (readonly [number, number])[] = []
  const ran: number[] = []
  let [from, to] = [wander(), wander()]
  for (let k = 0; (ran[ran.length - 1] ?? 0) < length; k += 1) {
    const part = (k % pieces) / pieces
    if (k > 0 && k % pieces === 0) [from, to] = [to, wander()]
    const angle = 2 * Math.PI * part
    const x = from[0] + (to[0] - from[0]) * part + (loop / 2) * Math.cos(angle)
    const y = side * (from[1] + (to[1] - from[1]) * part + (loop / 2) * Math.sin(angle))
    const before = plan[plan.length - 1]
    ran.push(before === undefined ? 0 : (ran[ran.length - 1] ?? 0) + Math.hypot(x - before[0], y - before[1]))
    plan.push([x, y])
  }

  // Climbing one diameter takes the rope two bends of its least radius, one up and one back level, and that is the
  // steepest it lies. Within the run that climb takes, rope is its own neighbour and cannot lie on itself.
  const steepest = 1 / Math.sqrt(4 * settings.bend - 1)
  const own = diameter / steepest
  // What is under each point: the earlier points within a diameter of it over the plan, and how far over each its
  // centre rides, a round on a round. The points are found by the square of the plan they are over, a diameter a
  // side, among a point's own square and the eight round it.
  const squares = new Map<string, number[]>()
  const under = plan.map(([x, y], i) => {
    const [column, row] = [Math.floor(x / diameter), Math.floor(y / diameter)]
    const found: { readonly point: number; readonly over: number }[] = []
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const j of squares.get(`${String(column + dx)},${String(row + dy)}`) ?? []) {
          const [x0, y0] = plan[j] ?? [x, y]
          const apart = Math.hypot(x - x0, y - y0)
          if (apart < diameter && (ran[i] ?? 0) - (ran[j] ?? 0) >= own) {
            found.push({ point: j, over: Math.sqrt(diameter * diameter - apart * apart) })
          }
        }
      }
    }
    const key = `${String(column)},${String(row)}`
    squares.set(key, [...(squares.get(key) ?? []), i])
    return found
  })
  // Every point rests on the surface or on the rope under it, and lies no lower than the rope's bend allows beside
  // its neighbours. Raising one point may raise what rests on it and what runs on from it, so the heights are swept
  // until none moves: they only rise, and a point can lift only later rope or its own neighbours, so they settle.
  const heights = plan.map(([x, y]) => (floor(x, y) ?? level) + diameter / 2)
  for (let sweep = 0, moved = true; moved && sweep < plan.length; sweep += 1) {
    moved = false
    const raise = (i: number, to: number): void => {
      if (to > (heights[i] ?? 0)) {
        heights[i] = to
        moved = true
      }
    }
    for (let i = 0; i < plan.length; i += 1) {
      for (const { point, over } of under[i] ?? []) raise(i, (heights[point] ?? 0) + over)
      if (i > 0) raise(i, (heights[i - 1] ?? 0) - steepest * ((ran[i] ?? 0) - (ran[i - 1] ?? 0)))
    }
    for (let i = plan.length - 2; i >= 0; i -= 1) {
      raise(i, (heights[i + 1] ?? 0) - steepest * ((ran[i + 1] ?? 0) - (ran[i] ?? 0)))
    }
  }
  const laid = plan.map(([x, y], i): Vec3 => [x, y, heights[i] ?? 0])
  // Of the laid points only those are drawn that the rope's line needs: one is left out while the straight line past
  // it stands off no laid point by more than a lying rope may stand off what it lies on.
  const tolerance = (settings.layFit * diameter) / 2
  const off = (point: Vec3, a: Vec3, b: Vec3): number => {
    const [ab, ap] = [sub(b, a), sub(point, a)]
    const share = Math.max(0, Math.min(1, dot(ap, ab) / Math.max(dot(ab, ab), Number.MIN_VALUE)))
    return distance(point, add(a, scale(ab, share)))
  }
  const points: Vec3[] = []
  let kept = 0
  laid.forEach((point, i) => {
    const anchor = laid[kept]
    if (i === 0 || anchor === undefined) points.push(point)
    else if (laid.slice(kept + 1, i).some((between) => off(between, anchor, point) > tolerance)) {
      const last = laid[i - 1]
      if (last !== undefined) points.push(last)
      kept = i - 1
    }
  })
  const end = laid[laid.length - 1]
  if (end !== undefined && laid.length > 1) points.push(end)
  // m of rope to each point, which is more than its run over the plan by what it climbs.
  const along = points.reduce<number[]>(
    (sums, point, i) => [...sums, i === 0 ? 0 : (sums[i - 1] ?? 0) + distance(points[i - 1] ?? point, point)],
    [],
  )
  return {
    points,
    along,
    turn: Math.PI * loop,
    centre: [centre[0], side * centre[1]],
    rim: loop / 2 + Math.hypot(spread[0], spread[1]),
  }
}

/** The pile from `reach` m of rope above the bitter end down to it. */
const pileFrom = (pile: Pile, reach: number): Vec3[] => {
  const top = pile.along.findIndex((s) => s >= reach)
  const above = pile.points[top]
  const below = pile.points[top - 1]
  if (above === undefined || below === undefined) return top < 0 ? [...pile.points].reverse() : []
  const [s0, s1] = [pile.along[top - 1] ?? 0, pile.along[top] ?? 0]
  const entry = add(below, scale(sub(above, below), s1 > s0 ? (reach - s0) / (s1 - s0) : 0))
  return [entry, ...pile.points.slice(0, top).reverse()]
}

/**
 * A tail that falls from its belay and lies: `length` m of rope from `from`, led off along `lead`, down along `down`
 * to the first of the surfaces `rest` under it, over them in order toward its pile, and into the pile from the top.
 * A tail too short to reach the pile ends on the way, and one that meets no surface hangs.
 */
export const lyingTail = (
  from: Vec3,
  lead: Vec3,
  length: number,
  pile: Pile,
  rest: readonly string[],
  surface: SurfaceHeight,
  down: Vec3,
  diameter: number,
  settings: TailSettings,
): Vec3[] => {
  const radius = diameter / 2
  const bend = settings.bend * diameter
  /**
   * The rope's centreline where it lies at a plan point: on the highest there of the surfaces from `first` on, the
   * earlier of two as high as each other. The surfaces before `first` are those the rope has left on its way, which
   * it does not climb back onto; of the rest it lies on whatever stands highest under it, as a rope does, so a
   * face that runs on below the seat at its foot does not take the rope under the seat.
   */
  const lying = (x: number, y: number, first: number): { readonly z: number; readonly on: number } | undefined => {
    let highest: { readonly z: number; readonly on: number } | undefined
    for (let on = first; on < rest.length; on += 1) {
      const top = surface(rest[on] ?? '', x, y)
      if (top !== undefined && (highest === undefined || top + radius > highest.z)) highest = { z: top + radius, on }
    }
    return highest
  }

  // Off the belay the rope bends over until it hangs, then goes down until a surface is under it.
  const droop = bendTo(from, lead, down, bend, settings.arcStep)
  const off = droop[droop.length - 1] ?? from
  let fallen = 0
  let landed: { readonly at: Vec3; readonly on: number } | undefined
  while (landed === undefined && fallen < length) {
    const next = Math.min(length, fallen + settings.layStep)
    const at = add(off, scale(down, next))
    const under = lying(at[0], at[1], 0)
    if (under !== undefined && at[2] <= under.z) {
      // Between the last step and this one the rope met the surface; halving finds where to within its own radius.
      let [above, below] = [fallen, next]
      while (below - above > radius) {
        const mid = (above + below) / 2
        const there = add(off, scale(down, mid))
        const top = lying(there[0], there[1], 0)
        if (top !== undefined && there[2] <= top.z) below = mid
        else above = mid
      }
      const there = add(off, scale(down, below))
      const top = lying(there[0], there[1], 0) ?? under
      landed = { at: [there[0], there[1], top.z], on: top.on }
    }
    fallen = next
  }
  if (landed === undefined) return cut([...droop, add(off, scale(down, length))], length)
  const { at: foot, on: first } = landed

  /** A point of the rope's way: where it lies on the surface `on`, or, `found` false, level where nothing is under it. */
  interface Lain {
    readonly point: Vec3
    readonly on: number
    readonly found: boolean
  }

  /**
   * The way over the surfaces from `start`, that point first, to the plan point `to`. The rope lies where a surface
   * is under it. Where the surfaces end or fall away faster than one in one it turns over the edge it leaves and
   * goes down to where it can lie again: a short or gentle way straight across, as over the seam between two
   * surfaces, and a steep one by `down`, plumb where it hangs clear and along the face where the face holds it.
   * Where nothing more is under the way it runs on level.
   */
  const over = (start: Lain, to: readonly [number, number]): Vec3[] => {
    const run = Math.hypot(to[0] - start.point[0], to[1] - start.point[1])
    if (run === 0) return [start.point]
    const heading: Vec3 = [(to[0] - start.point[0]) / run, (to[1] - start.point[1]) / run, 0]
    const plan = (t: number): readonly [number, number] => [
      start.point[0] + heading[0] * run * t,
      start.point[1] + heading[1] * run * t,
    ]
    /** The rope `t` of the way there, on the surfaces from `on`; where nothing is under it, it is at `level`. */
    const at = (t: number, on: number, level: number): Lain => {
      const [x, y] = plan(t)
      const found = lying(x, y, on)
      return { point: [x, y, found?.z ?? level], on: found?.on ?? on, found: found !== undefined }
    }
    const way: Vec3[] = [start.point]
    /** Where the rope leaves what it lies on: the last point of the way so far. */
    let edge: { readonly t: number; readonly lip: Lain } | undefined
    /** Adds the rope's way from one point where it lies to the next, the first of them already added. */
    const lay = (t0: number, here: Lain, t1: number, next: Lain): void => {
      if (edge !== undefined) return
      const middle = (t0 + t1) / 2
      const mid = at(middle, here.on, here.point[2])
      const apart = (t1 - t0) * run
      // The surface between two points may rise over the straight line between them or fall away under it: the way
      // is halved until it follows the surface to within the share of its radius the rope may stand off it.
      const off = Math.abs(mid.point[2] - (here.point[2] + next.point[2]) / 2)
      if (apart > radius && off > settings.layFit * radius) {
        lay(t0, here, middle, mid)
        lay(middle, mid, t1, next)
        return
      }
      // A step down taller than the rope's stride, found to within its radius, is an edge.
      if (here.point[2] - next.point[2] > settings.layStep) edge = { t: t0, lip: here }
      else way.push(next.point)
    }
    const stride = settings.layStep / run
    for (let [t0, here] = [0, start]; edge === undefined && t0 < 1;) {
      const t1 = Math.min(1, t0 + stride)
      const next = at(t1, here.on, here.point[2])
      if (here.found && !next.found) {
        // The surface ends within this stride; halving finds its edge to within the rope's radius.
        let [low, lip, high] = [t0, here, t1]
        while ((high - low) * run > radius) {
          const middle = (low + high) / 2
          const mid = at(middle, here.on, here.point[2])
          if (mid.found) [low, lip] = [middle, mid]
          else high = middle
        }
        if (low > t0) lay(t0, here, low, lip)
        edge ??= { t: low, lip }
        break
      }
      lay(t0, here, t1, next)
      ;[t0, here] = [t1, next]
    }
    if (edge === undefined) return way
    const { t: left, lip } = edge

    // Where the rope can lie again: the first place on the way with a surface under it that does not fall away
    // faster than one in one over the rope's own thickness. Found a stride at a time, then by halving.
    const lies = (t: number): Lain | undefined => {
      const here = at(t, lip.on, lip.point[2])
      if (!here.found) return undefined
      const ahead = at(Math.min(1, t + diameter / run), here.on, here.point[2])
      return here.point[2] - ahead.point[2] > diameter ? undefined : here
    }
    let [low, high] = [left, left]
    let foot: Lain | undefined
    while (foot === undefined && high < 1) {
      low = high
      high = Math.min(1, high + stride)
      foot = lies(high)
    }
    // Nothing more under the way: the rope runs on at the level it left, as over the rim of a pile at a surface's edge.
    if (foot === undefined) return [...way, at(1, lip.on, lip.point[2]).point]
    while ((high - low) * run > radius) {
      const middle = (low + high) / 2
      const mid = lies(middle)
      if (mid === undefined) low = middle
      else [high, foot] = [middle, mid]
    }
    const fall = lip.point[2] - foot.point[2]
    const across = (high - left) * run
    if (fall <= settings.layStep || fall <= across) return [...way, ...over(foot, to)]

    // The face the rope goes down is taken as flat: through the edge and the foot, and sloping across the way as
    // the surface under the middle of it does, or level across where none is there or it is too narrow to read.
    const chord = sub(foot.point, lip.point)
    const side: Vec3 = [-heading[1], heading[0], 0]
    const [mx, my] = plan((left + high) / 2)
    const [middle, beside] =
      across > diameter
        ? [lying(mx, my, lip.on), lying(mx + side[0] * diameter, my + side[1] * diameter, lip.on)]
        : [undefined, undefined]
    const slant: Vec3 =
      middle !== undefined && beside?.on === middle.on
        ? [side[0] * diameter, side[1] * diameter, beside.z - middle.z]
        : side
    const outward = normalize(cross(chord, slant), heading)
    // Gravity presses the rope on the face or takes it off: pressed, it goes the way down the face that gravity
    // points along it; taken off, it hangs plumb.
    const pressed = dot(down, outward)
    const slide = pressed < 0 ? sub(down, scale(outward, pressed)) : down
    const along = slide[2] < 0 ? normalize(slide, down) : normalize(chord, down)
    // Over the edge the rope lies on it, its centreline an arc of its own radius about the edge.
    const before = way[way.length - 2]
    const came = before === undefined ? heading : normalize(sub(lip.point, before), heading)
    const turn = bendTo(lip.point, came, along, radius, settings.arcStep)
    const off = turn[turn.length - 1] ?? lip.point
    const drop = along[2] < 0 ? Math.max(0, (off[2] - foot.point[2]) / -along[2]) : 0
    const [x, y] = [off[0] + along[0] * drop, off[1] + along[1] * drop]
    const ground = lying(x, y, foot.on)
    const landing: Lain = {
      point: [x, y, ground?.z ?? foot.point[2]],
      on: ground?.on ?? foot.on,
      found: ground !== undefined,
    }
    return [...way, ...turn.slice(1), ...over(landing, to)]
  }

  // Over the surfaces as far as the pile's rim, on the straight line toward its middle; a rope that landed within
  // the rim is in the pile already.
  const [dx, dy] = [foot[0] - pile.centre[0], foot[1] - pile.centre[1]]
  const out = Math.hypot(dx, dy)
  const approach = [
    ...droop,
    ...over(
      { point: foot, on: first, found: true },
      out > pile.rim
        ? [pile.centre[0] + (dx * pile.rim) / out, pile.centre[1] + (dy * pile.rim) / out]
        : [foot[0], foot[1]],
    ),
  ]
  const used = lengthOf(approach)
  const edge = approach[approach.length - 1] ?? foot
  if (length <= used) return cut(rounded(approach, bend, settings.arcStep), length)
  // What is left goes into the pile from the top, and where it lands on the pile depends on how much that is and
  // on the step from the rim to there, so the landing point is found by turns. It is aimed half a loop over the
  // bitter end's, and the centreline is cut to the rope's length at the end, so the bitter end comes to lie within
  // the pile's first loop.
  const spare = pile.turn / 2
  const most = pile.along[pile.along.length - 1] ?? 0
  let reach = Math.min(most, length - used + spare)
  for (let pass = 0; pass < 3; pass += 1) {
    const [entry] = pileFrom(pile, reach)
    reach = Math.max(0, Math.min(most, length - used - distance(edge, entry ?? edge) + spare))
  }
  // Where the rope steps onto the pile it turns to run with the pile's top loop, by any angle up to straight back.
  // To bend through that no tighter than a free rope bends, the corner needs as much room either side as the bend's
  // tangent is long, so that much of the loop twice over is left to the bend, and a quarter of a loop at most: the
  // loop's points within it are dropped and the bend takes their place. The pile's other loops are smooth as laid.
  const piled = pileFrom(pile, reach)
  const [entry, second] = [piled[0], piled[1]]
  if (entry === undefined || second === undefined) return cut(rounded(approach, bend, settings.arcStep), length)
  const turn = Math.acos(
    Math.max(-1, Math.min(1, dot(normalize(sub(entry, edge), down), normalize(sub(second, entry), down)))),
  )
  const room = Math.min(2 * bend * Math.tan(turn / 2), pile.turn / 4)
  let [past, onward] = [0, 1]
  while (onward < piled.length - 1 && past + distance(piled[onward - 1] ?? entry, piled[onward] ?? entry) < room) {
    past += distance(piled[onward - 1] ?? entry, piled[onward] ?? entry)
    onward += 1
  }
  return cut(
    [
      ...rounded([...approach, entry, ...piled.slice(onward, onward + 1)], bend, settings.arcStep),
      ...piled.slice(onward + 1),
    ],
    length,
  )
}

/**
 * A tail that hangs gathered, as a coil hung on a hook: `length` m of rope from `from` to the hook at `hook`, and
 * from it in loops `drop` m long, until the rope is used up. The loops lie flat to what the hook stands on, square to
 * `outward`, the way the hook looks, and all of them on that side of the hook. They hang along `down`, or along what
 * the hook stands on where `down` would take them into it.
 *
 * The loops are a bundle and not a sheet: seen where they hang side by side, the strands lie as round things pack,
 * each row half a diameter along from the last, in half a disc that grows out from the hook. One loop lies inside
 * the next as far as the bundle is thick, the innermost bent as tightly as a free rope bends. The bundle is laid
 * out for `capacity` m, the most the rope could ever leave to hang, so a loop keeps its place while the hank grows
 * and shrinks and only the last loop comes and goes.
 */
export const hankTail = (
  from: Vec3,
  hook: Vec3,
  outward: Vec3,
  length: number,
  capacity: number,
  drop: number,
  down: Vec3,
  diameter: number,
  settings: TailSettings,
): Vec3[] => {
  // What the hook stands on holds the hank off: where gravity presses the loops on it, as on the fore side of a mast
  // raked aft, they hang along it and not plumb through it.
  const pressed = dot(down, outward)
  const hang = pressed < 0 ? normalize(sub(down, scale(outward, pressed)), down) : down
  const out = normalize(sub(outward, scale(hang, dot(outward, hang))), normalize(cross(hang, [0, 1, 0]), [1, 0, 0]))
  const across = cross(hang, out)
  // Round strands pack in rows the height of a triangle of their diameter apart.
  const row = (diameter * Math.sqrt(3)) / 2
  // Half a disc of that packing with room for a strand of every loop: each strand takes a diameter by a row of it.
  const most = Math.ceil(capacity / (2 * drop))
  const reach = Math.sqrt((2 * most * diameter * row) / Math.PI)
  const [rows, files] = [Math.ceil(reach / row), Math.ceil(reach / diameter)]
  // A free rope's bend for the innermost loop, or as much of one as a short drop leaves room for.
  const bend = Math.max(0, Math.min(settings.bend * diameter, drop / 2 - rows * row))
  // Every place a loop can have in the bundle, m out from the hook and rows from the middle one, nearest first.
  const places = Array.from({ length: 2 * rows + 1 }, (_, j) => j - rows)
    .flatMap((within) =>
      Array.from({ length: files + 1 }, (_, file) => ({
        out: (file + (within % 2 === 0 ? 0 : 0.5)) * diameter,
        within,
      })),
    )
    .sort((a, b) => Math.hypot(a.out, a.within * row) - Math.hypot(b.out, b.within * row) || a.within - b.within)
  const corners: Vec3[] = [from]
  let laid = 0
  for (const place of places) {
    if (laid >= length) break
    // A loop further from the middle row goes round outside the one before it: wider, and longer at both ends.
    const [half, longer] = [bend + (place.within + rows) * row, place.within * row]
    const top = add(add(hook, scale(out, place.out)), scale(hang, -longer))
    const [left, right] = [sub(top, scale(across, half)), add(top, scale(across, half))]
    const fall = drop + 2 * longer
    corners.push(left, add(left, scale(hang, fall)), add(right, scale(hang, fall)), right)
    // What the loop takes of the rope once its ends are rounded, so one loop more than is needed is never laid.
    laid += 2 * (fall - 2 * half) + 2 * Math.PI * half
  }
  // Each loop's ends are half circles as wide as the loop, so one loop lies evenly inside the next all the way
  // round: every corner is rounded as far as its loop has room for, which is half its width.
  return cut(rounded(corners, bend + 2 * rows * row, settings.arcStep), length)
}
