import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'

// The curves a rope's centreline is made of, as geometry alone: the tangent a straight leg makes with a sheave, the
// catenary a slack span hangs in, a corner rounded to the bend a rope takes, and a centreline measured and cut to a
// length. Body frame, m; nothing here knows a fitting or a rope's route.

export const distance = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])

export const lengthOf = (points: readonly Vec3[]): number =>
  points.reduce((sum, point, i) => sum + distance(points[i - 1] ?? point, point), 0)

/**
 * A centreline parted at the lengths `at` along it, m from its first point and rising: one part more than there are
 * lengths that fall within it, each part ending on the point the next begins on, with the m each part is long.
 */
export const parted = (points: readonly Vec3[], at: readonly number[]): Stretch[] => {
  const parts: { points: Vec3[]; length: number }[] = [{ points: [], length: 0 }]
  let [run, next, begun] = [0, 0, 0]
  points.forEach((point, i) => {
    const from = points[i - 1]
    const step = from === undefined ? 0 : distance(from, point)
    for (let mark = at[next]; from !== undefined && mark !== undefined && mark < run + step; mark = at[next]) {
      const here = add(from, scale(sub(point, from), (mark - run) / step))
      const part = parts[parts.length - 1]
      if (part !== undefined) {
        part.points.push(here)
        part.length = mark - begun
      }
      parts.push({ points: [here], length: 0 })
      begun = mark
      next += 1
    }
    run += step
    const part = parts[parts.length - 1]
    if (part !== undefined) {
      part.points.push(point)
      part.length = run - begun
    }
  })
  return parts
}

/** The first `length` m of a centreline; the whole of one that is shorter. */
export const cut = (points: readonly Vec3[], length: number): Vec3[] => {
  const kept: Vec3[] = []
  let left = length
  for (const point of points) {
    const from = kept[kept.length - 1]
    if (from === undefined) {
      kept.push(point)
      continue
    }
    const step = distance(from, point)
    if (step >= left) {
      if (left > 0) kept.push(add(from, scale(sub(point, from), left / step)))
      break
    }
    kept.push(point)
    left -= step
  }
  return kept
}

/** A circle a rope bends round: the plane's two axes, turned so the rope runs from `u` toward `v`. */
export interface Circle {
  readonly centre: Vec3
  readonly u: Vec3
  readonly v: Vec3
  readonly radius: number
}

/** The circle about `axis` on which a rope runs right-handed about it. */
export const circleAbout = (centre: Vec3, axis: Vec3, radius: number): Circle => {
  // Any direction not along the axis starts the plane.
  const u = normalize(cross(axis, Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), [1, 0, 0])
  return { centre, u, v: cross(axis, u), radius }
}

const onCircle = (circle: Circle, angle: number): Vec3 =>
  add(
    circle.centre,
    add(scale(circle.u, circle.radius * Math.cos(angle)), scale(circle.v, circle.radius * Math.sin(angle))),
  )

/**
 * The angle at which a straight leg from `point` meets the circle as a tangent, the rope running on round it
 * (`leaving` false) or having run round it (`leaving` true). The point is read in the circle's plane, so a leg that
 * comes from beside the sheave still lands in its groove. From a point d from the centre the two tangent points
 * stand acos(r / d) either side of the line to it, and the rope's way round picks one; a point inside the circle has
 * no tangent and the rope is led to the nearest point of the rim.
 */
const tangentAngle = (circle: Circle, point: Vec3, leaving: boolean): number => {
  const from = sub(point, circle.centre)
  const [x, y] = [dot(from, circle.u), dot(from, circle.v)]
  const spread = Math.acos(Math.min(1, circle.radius / Math.hypot(x, y)))
  return Math.atan2(y, x) + (leaving ? -spread : spread)
}

/**
 * A rope of `length` m hanging from `from` to `to` under gravity along `down`, a catenary: `across`, the ends'
 * distance apart across gravity, the slopes it leaves and arrives with as angles, and its point `out` m across from
 * the first end. Undefined for a rope no longer than the straight line and for ends one over the other.
 *
 * With h the ends' distance apart across gravity and v the fall from the first to the second, the catenary's
 * parameter a solves sqrt(L^2 - v^2) = 2 a sinh(h / 2a), and its lowest point lies h / 2 + a atanh(v / L) from the
 * first end.
 */
const hanging = (from: Vec3, to: Vec3, length: number, down: Vec3) => {
  const span = sub(to, from)
  const fall = dot(span, down)
  const level = sub(span, scale(down, fall))
  const across = Math.hypot(level[0], level[1], level[2])
  if (length <= distance(from, to) || across < 1e-6 * length) return undefined
  // sinh(x) / x = k for x = h / 2a. sinh(x) / x >= 1 + x^2 / 6, so the root lies at or below sqrt(6 (k - 1)), and
  // Newton's steps from there fall to it without overshooting, sinh(x) - k x being convex.
  const k = Math.sqrt(length * length - fall * fall) / across
  let x = Math.sqrt(6 * (k - 1))
  for (let i = 0; i < 64; i += 1) {
    const change = (Math.sinh(x) - k * x) / (Math.cosh(x) - k)
    x -= change
    if (Math.abs(change) < 1e-12 * x) break
  }
  const a = across / (2 * x)
  const lowest = across / 2 + a * Math.atanh(fall / length)
  const along = scale(level, 1 / across)
  return {
    across,
    a,
    lowest,
    // The rope's slope where it is x out from the first end is sinh((x - x0) / a).
    leaves: Math.atan(Math.sinh(-lowest / a)),
    arrives: Math.atan(Math.sinh((across - lowest) / a)),
    at: (out: number): Vec3 => {
      const depth = a * (Math.cosh(lowest / a) - Math.cosh((out - lowest) / a))
      return add(from, add(scale(along, out), scale(down, depth)))
    },
  }
}

/**
 * The points between the ends of a rope of `length` m hanging from `from` to `to` under gravity along `down`,
 * placed so that the rope turns at most `step` rad from one to the next. Empty for a rope no longer than the
 * straight line, and for one that turns less than `step` in all.
 */
const catenary = (from: Vec3, to: Vec3, length: number, down: Vec3, step: number): Vec3[] => {
  if (length <= distance(from, to)) return []
  const hung = hanging(from, to, length, down)
  // Ends one over the other: the rope hangs doubled, down to its bight and back up.
  if (hung === undefined) return [add(from, scale(down, (length + dot(sub(to, from), down)) / 2))]
  // A point is put at every equal share of the turn from the slope it leaves with to the slope it arrives with.
  const { a, lowest, leaves, arrives } = hung
  const pieces = Math.max(1, Math.ceil((arrives - leaves) / step))
  return Array.from({ length: pieces - 1 }, (_, i) =>
    hung.at(lowest + a * Math.asinh(Math.tan(leaves + ((arrives - leaves) * (i + 1)) / pieces))),
  )
}

/** What a rope's legs rest on, and how closely they are made to follow it. */
export interface Rest {
  /** The least height of the rope's centreline over a plan point; undefined where nothing is under it. */
  readonly floor: (x: number, y: number) => number | undefined
  /** m over the plan from one reading of it to the next. */
  readonly stride: number
  /** m the rope's centreline may pass under it between two readings. */
  readonly fit: number
}

/** A leg as it lies: the points between its ends, the m of rope it takes, and whether it could take no more. */
interface Lying {
  readonly points: Vec3[]
  readonly length: number
  readonly full: boolean
}

/**
 * A leg from `from` to `to` over what it rests on, read once: laid with `slack` m more rope in it than the straight
 * line, it gives the points between its ends and the m of rope it takes where it cannot run free because something
 * stands in its way, and undefined where it runs clear, straight or hanging. Undefined itself for a leg too short
 * to read anything under.
 *
 * A rope no longer than the shortest way over what is under it is drawn that way, taut from one thing it touches to
 * the next. With more rope it settles toward lying on everything under the straight line, and with more still it
 * hangs deeper and lies where it meets something. Slack beyond what lies that way is not drawn.
 *
 * What it rests on is read under the straight line alone, so the leg is kept in the plane that stands on that line
 * in the body: where it hangs between two things it lies on, it hangs square to the deck and not to the horizon.
 */
const resting = (
  from: Vec3,
  to: Vec3,
  { floor, stride, fit }: Rest,
): ((slack: number) => Lying | undefined) | undefined => {
  const count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / stride)
  if (count < 2) return undefined
  const shares = Array.from({ length: count - 1 }, (_, k) => (k + 1) / count)
  const straight = shares.map((share) => add(from, scale(sub(to, from), share)))
  const lifted = (points: readonly Vec3[], floors: readonly number[]): Vec3[] =>
    points.map(([x, y, z], k) => [x, y, Math.max(z, floors[k] ?? -Infinity)])
  const whole = (points: readonly Vec3[]): number => lengthOf([from, ...points, to])
  /**
   * The leg with what is under it read again between its points, for a shoulder or an edge that falls between two
   * readings: each piece is halved while what is under its middle stands over it by more than `fit`.
   */
  const fitted = (points: readonly Vec3[], full = false): Lying => {
    const between = (a: Vec3, b: Vec3): Vec3[] => {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= fit) return []
      const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const top = floor(x, y)
      if (top === undefined || top - (a[2] + b[2]) / 2 <= fit) return []
      const middle: Vec3 = [x, y, top]
      return [...between(a, middle), middle, ...between(middle, b)]
    }
    const all = [from, ...points, to]
    const inner = all.slice(1).flatMap((point, k) => [...between(all[k] ?? point, point), point])
    inner.pop()
    return { points: inner, length: whole(inner), full }
  }
  /** The leg hanging free with `extra` m of slack, a point at each share of the way across gravity. */
  const free = (extra: number): Vec3[] => {
    const hung = extra > 0 ? hanging(from, to, distance(from, to) + extra, [0, 0, -1]) : undefined
    return hung === undefined ? straight : shares.map((share) => hung.at(share * hung.across))
  }
  const floors = straight.map(([x, y]) => floor(x, y) ?? -Infinity)
  // Lying on all that is under the straight line, and taut over it: of the points lying, those the rope touches
  // when it is drawn tight are the ones no straight line between two others passes over.
  const lying = lifted(straight, floors)
  const all = [from, ...lying, to]
  const touched: number[] = []
  all.forEach((point, k) => {
    for (;;) {
      const [a, b] = [touched[touched.length - 2], touched[touched.length - 1]]
      const [first, middle] = [a === undefined ? undefined : all[a], b === undefined ? undefined : all[b]]
      if (a === undefined || b === undefined || first === undefined || middle === undefined) break
      // The middle point is left out where it lies on or under the line from the one before it to this one.
      if ((b - a) * (point[2] - first[2]) < (middle[2] - first[2]) * (k - a)) break
      touched.pop()
    }
    touched.push(k)
  })
  const tight = touched.slice(1, -1).flatMap((k): Vec3[] => {
    const point = all[k]
    return point === undefined ? [] : [point]
  })
  const shortest = whole(tight)
  const longest = whole(lying)
  const draped = (extra: number): Vec3[] => lifted(free(extra), floors)

  return (slack) => {
    if (free(slack).every((point, k) => point[2] >= (floors[k] ?? -Infinity))) return undefined
    const length = distance(from, to) + slack
    if (length <= shortest) return fitted(tight)
    if (length < longest) {
      // Between the two the rope sinks from the taut line toward what is under it by the share of the difference in
      // length that it has.
      const share = (length - shortest) / (longest - shortest)
      let span = 0
      const points = lying.map((point, k): Vec3 => {
        while ((touched[span + 1] ?? all.length) < k + 1) span += 1
        const [a, b] = [touched[span] ?? 0, touched[span + 1] ?? all.length - 1]
        const [low, high] = [all[a] ?? from, all[b] ?? to]
        const line = low[2] + ((high[2] - low[2]) * (k + 1 - a)) / (b - a)
        return [point[0], point[1], line + (point[2] - line) * share]
      })
      return fitted(points)
    }

    // More rope than lies under the straight line: it hangs with as much slack as, lying where it meets something,
    // takes its length. The slack is doubled until it does, or until more of it adds no length, the leg then lying
    // on all there is under it.
    let [low, high] = [0, Math.max(slack, stride)]
    for (let taken = whole(draped(high)); taken < length;) {
      const more = whole(draped(2 * high))
      if (more <= taken) return fitted(draped(high), true)
      ;[low, high, taken] = [high, 2 * high, more]
    }
    // Halved until the slack is known to well under a rope's yarn.
    for (let i = 0; i < 24; i += 1) {
      const middle = (low + high) / 2
      if (whole(draped(middle)) < length) low = middle
      else high = middle
    }
    return fitted(draped(high))
  }
}

/** A rope's way by a spar: where it lies on the spar, the m of its legs to and from there, and of the whole way. */
export interface Passing {
  readonly points: Vec3[]
  readonly near: number
  readonly far: number
  readonly length: number
}

/**
 * The way of a rope `thick` m through from `from` to `to` by a spar, as a string drawn tight round it: straight to
 * where it touches the spar, round the spar lying on it, and straight on, climbing or descending evenly all the way.
 * Undefined where the straight leg runs clear of the spar.
 *
 * The spar is the line of its axis `line`, heel to tip, with an oval section of the half widths `half`, the first of
 * them toward `face` and the second square to it. The rope goes by on the side `side` looks to: where the leg crosses
 * from one side of the spar to the other it goes round by that side, and where it only cuts a corner of the section
 * it goes round that corner. It turns no more than half round the spar.
 */
export const pastSpar = (
  line: readonly Vec3[],
  face: Vec3,
  half: readonly [number, number],
  side: Vec3,
  thick: number,
  from: Vec3,
  to: Vec3,
  step: number,
): Passing | undefined => {
  const [heel, tip] = [line[0], line[line.length - 1]]
  if (heel === undefined || tip === undefined) return undefined
  const whole = distance(heel, tip)
  const chord = normalize(sub(tip, heel), [0, 0, 1])
  // A spar may be bent, so its section stands where the middle of the leg is along it, square to its line there.
  const middle = scale(add(from, to), 0.5)
  const share = whole > 0 ? Math.max(0, Math.min(1, dot(sub(middle, heel), chord) / whole)) : 0
  const last = line.length - 1
  const span = Math.min(Math.floor(share * last), last - 1)
  const [low, high] = [line[span] ?? heel, line[span + 1] ?? tip]
  const axis = normalize(sub(high, low), chord)
  const centre = add(low, scale(sub(high, low), share * last - span))
  const ahead = normalize(sub(face, scale(axis, dot(face, axis))), [1, 0, 0])
  const beside = cross(axis, ahead)
  // The rope's centre goes half its own thickness outside the section.
  const [a, b] = [half[0] + thick / 2, half[1] + thick / 2]
  /** A point as the section sees it: across the section in half widths, where the oval is a circle of 1, and up the axis in m. */
  const seen = (point: Vec3): readonly [number, number, number] => {
    const d = sub(point, centre)
    return [dot(d, ahead) / a, dot(d, beside) / b, dot(d, axis)]
  }
  const [p, q] = [seen(from), seen(to)]
  // Which way round: by the named side where the leg crosses the spar's line through that side, and round the
  // corner it cuts where it does not. Scaling the section to a circle keeps what touches it touching and what is
  // left of a line left of it, so both are read on the circle.
  const out = [dot(side, ahead) / a, dot(side, beside) / b] as const
  const [left, right] = [out[0] * p[1] - out[1] * p[0], out[0] * q[1] - out[1] * q[0]]
  const along = [q[0] - p[0], q[1] - p[1]] as const
  const reach = along[0] * along[0] + along[1] * along[1]
  const nearest = reach > 0 ? Math.max(0, Math.min(1, -(p[0] * along[0] + p[1] * along[1]) / reach)) : 0
  const cuts = Math.hypot(p[0] + along[0] * nearest, p[1] + along[1] * nearest) < 1
  if (left * right >= 0 && !cuts) return undefined
  const sense = left * right < 0 ? (left > 0 ? -1 : 1) : along[1] * p[0] - along[0] * p[1] >= 0 ? 1 : -1
  // A string from a point outside a circle touches it the angle acos(1 / distance) round from the point's own ray.
  const touch = (point: readonly [number, number, number], way: number): number =>
    Math.atan2(point[1], point[0]) + way * Math.acos(1 / Math.max(1, Math.hypot(point[0], point[1])))
  const [on, off] = [touch(p, sense), touch(q, -sense)]
  const turn = Math.atan2(Math.sin(sense * (off - on)), Math.cos(sense * (off - on)))
  if (turn <= 0) return undefined

  const pieces = Math.ceil(turn / step)
  const flat = Array.from({ length: pieces + 1 }, (_, k) => {
    const angle = on + (sense * turn * k) / pieces
    return [a * Math.cos(angle), b * Math.sin(angle)] as const
  })
  // The way laid flat across the section: each leg and each piece of the turn, m, by which the rope climbs evenly.
  const plan = (point: readonly [number, number, number]): readonly [number, number] => [point[0] * a, point[1] * b]
  const between = (u: readonly [number, number], v: readonly [number, number]): number =>
    Math.hypot(v[0] - u[0], v[1] - u[1])
  const run = flat.reduce<number[]>(
    (sums, at, k) => [...sums, k === 0 ? between(plan(p), at) : (sums[k - 1] ?? 0) + between(flat[k - 1] ?? at, at)],
    [],
  )
  const across = (run[run.length - 1] ?? 0) + between(flat[flat.length - 1] ?? plan(q), plan(q))
  const points = flat.map((at, k): Vec3 => {
    const up = p[2] + ((q[2] - p[2]) * (run[k] ?? 0)) / across
    const point = add(centre, add(add(scale(ahead, at[0]), scale(beside, at[1])), scale(axis, up)))
    // A leg that would go by beyond the spar's end, under a mast's foot, still has the spar in its way where it is
    // stepped: it goes by at the spar's nearest point, lying on what the spar's end stands on.
    const height = dot(sub(point, heel), chord)
    return add(point, scale(chord, Math.max(thick / 2, Math.min(whole, height)) - height))
  })
  const [first, final] = [points[0] ?? from, points[points.length - 1] ?? to]
  const [near, far] = [distance(from, first), distance(final, to)]
  return { points, near, far, length: near + lengthOf(points) + far }
}

/**
 * The arc of `radius` a rope bends through from `from`, where it runs along `lead`, until it runs along `toward`, in
 * pieces of at most `step` rad: its points from `from` to where it has turned. Both directions are unit vectors.
 */
export const bendTo = (from: Vec3, lead: Vec3, toward: Vec3, radius: number, step: number): Vec3[] => {
  const turn = Math.acos(Math.max(-1, Math.min(1, dot(lead, toward))))
  // The side the rope turns to. A rope asked to turn straight back has no side of its own and is given one.
  const aside = normalize(cross(lead, Math.abs(lead[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]), [1, 0, 0])
  const inward = normalize(sub(toward, scale(lead, dot(lead, toward))), aside)
  const centre = add(from, scale(inward, radius))
  const pieces = Math.ceil(turn / step)
  return Array.from({ length: pieces + 1 }, (_, k): Vec3 => {
    const angle = pieces === 0 ? 0 : (turn * k) / pieces
    return add(centre, add(scale(inward, -radius * Math.cos(angle)), scale(lead, radius * Math.sin(angle))))
  })
}

/**
 * A centreline through `corners` with every corner that turns more than `step` rad rounded to an arc of `radius`, in
 * pieces of at most `step`. A corner with too little room either side takes the largest arc that fits in half of
 * each of its two legs, or in the whole of a leg that is the centreline's first or last and has no other corner.
 */
export const rounded = (corners: readonly Vec3[], radius: number, step: number): Vec3[] => {
  const out: Vec3[] = []
  corners.forEach((corner, i) => {
    const [before, after] = [corners[i - 1], corners[i + 1]]
    if (before === undefined || after === undefined) {
      out.push(corner)
      return
    }
    const [reach, onward] = [distance(before, corner), distance(corner, after)]
    const a = normalize(sub(corner, before), [0, 0, 0])
    const b = normalize(sub(after, corner), [0, 0, 0])
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(a, b))))
    // The side the rope turns to: what of the way on is square to the way in.
    const inward = normalize(sub(b, scale(a, dot(a, b))), [0, 0, 0])
    if (turn <= step || dot(inward, inward) === 0) {
      out.push(corner)
      return
    }
    const room = Math.min(
      radius * Math.tan(turn / 2),
      i === 1 ? reach : reach / 2,
      i === corners.length - 2 ? onward : onward / 2,
    )
    const bend = room / Math.tan(turn / 2)
    const centre = add(sub(corner, scale(a, room)), scale(inward, bend))
    const pieces = Math.ceil(turn / step)
    for (let k = 0; k <= pieces; k += 1) {
      const angle = (turn * k) / pieces
      out.push(add(centre, add(scale(inward, -bend * Math.cos(angle)), scale(a, bend * Math.sin(angle)))))
    }
  })
  return out
}

/**
 * Turns on a winch drum: whole turns taken beyond what leads the rope on, the drum's axis up from its base, the m the
 * rope climbs in a turn and the most it can climb before the drum's top.
 */
export interface Turns {
  readonly whole: number
  readonly up: Vec3
  readonly rise: number
  readonly room: number
}

/**
 * What a stretch of rope runs by: a point, or a circle it bends round, with `turns` where the circle is a drum.
 * `sag` is the m of slack in the leg that reaches it.
 */
export type Seen = ({ readonly point: Vec3 } | { readonly circle: Circle; readonly turns?: Turns }) & {
  readonly sag: number
}

/** A drawn stretch: its centreline and its true length, arcs measured as arcs and slack spans at the rope they hold. */
export interface Stretch {
  readonly points: Vec3[]
  readonly length: number
}

const TURN = 2 * Math.PI

/**
 * A stretch of a rope that is seen, between two hidden legs or the rope's ends: straight legs tangent to its circles,
 * arcs round them, a helix up a drum, and a catenary under `down` in a leg that has slack. `step` is the most the
 * rope turns between two points, rad; the tangent points settle in `passes` passes, each on the points its
 * neighbours had in the pass before. With `rest`, a leg lies on what is under it where it would pass through it.
 */
export const stretchOf = (
  seen: readonly Seen[],
  down: Vec3,
  step: number,
  passes: number,
  rest: Rest | undefined,
): Stretch => {
  const last = seen.length - 1
  // Where the rope lands on each circle and where it leaves, and how far up a drum it has climbed by then.
  const lands: number[] = seen.map(() => 0)
  const leaves: number[] = seen.map(() => 0)
  const lifts: number[] = seen.map((here) =>
    'circle' in here && here.turns !== undefined ? Math.min(here.turns.room, here.turns.rise * here.turns.whole) : 0,
  )
  /** The circle a rope leaves from: a drum's, as far up it as the rope has climbed. */
  const top = (i: number): Circle | undefined => {
    const here = seen[i]
    if (here === undefined || 'point' in here) return undefined
    return here.turns === undefined
      ? here.circle
      : { ...here.circle, centre: add(here.circle.centre, scale(here.turns.up, lifts[i] ?? 0)) }
  }
  const swept = (i: number): number => ((((leaves[i] ?? 0) - (lands[i] ?? 0)) % TURN) + TURN) % TURN
  const near = (i: number, towardStart: boolean): Vec3 | undefined => {
    const other = seen[i]
    if (other === undefined) return undefined
    if ('point' in other) return other.point
    const leaving = top(i)
    return towardStart && leaving !== undefined
      ? onCircle(leaving, leaves[i] ?? 0)
      : onCircle(other.circle, lands[i] ?? 0)
  }
  const centreOf = (i: number): Vec3 | undefined => {
    const other = seen[i]
    return other === undefined ? undefined : 'point' in other ? other.point : other.circle.centre
  }
  // A pass reads its neighbours as the pass before left them, first of all at their centres.
  for (let pass = 0; pass <= passes; pass += 1) {
    seen.forEach((here, i) => {
      const leaving = top(i)
      if ('point' in here || leaving === undefined) return
      const before = pass === 0 ? centreOf(i - 1) : near(i - 1, true)
      const after = pass === 0 ? centreOf(i + 1) : near(i + 1, false)
      const on = before === undefined ? undefined : tangentAngle(here.circle, before, false)
      const off = after === undefined ? undefined : tangentAngle(leaving, after, true)
      // A circle the stretch ends on is where the rope goes out of sight, so it is drawn to where it lands.
      lands[i] = on ?? off ?? 0
      leaves[i] = off ?? on ?? 0
      if (here.turns !== undefined) {
        lifts[i] = Math.min(here.turns.room, (here.turns.rise * (swept(i) + TURN * here.turns.whole)) / TURN)
      }
    })
  }

  // What the rope runs by, each as the points it puts on the centreline: where the rope arrives, and on round a
  // circle to where it leaves.
  const by = seen.map((here, i): Stretch => {
    if ('point' in here) return { points: [here.point], length: 0 }
    const start = lands[i] ?? 0
    // A rope that only grazes a sheave may be found a hair short of touching it, which is no turn and not a whole one.
    const led = i === 0 || i === last || TURN - swept(i) < 1e-9 ? 0 : swept(i)
    const wrap = led + TURN * (here.turns?.whole ?? 0)
    const pieces = Math.max(1, Math.ceil(wrap / step))
    const { turns } = here
    const round = Array.from({ length: wrap > 0 ? pieces : 0 }, (_, k): Vec3 => {
      const turned = (wrap * (k + 1)) / pieces
      const on = onCircle(here.circle, start + turned)
      return turns === undefined ? on : add(on, scale(turns.up, Math.min(turns.room, (turns.rise * turned) / TURN)))
    })
    // A helix is as long as the diagonal of its turns laid flat beside its climb.
    return {
      points: [onCircle(here.circle, start), ...round],
      length: Math.hypot(here.circle.radius * wrap, lifts[i] ?? 0),
    }
  })

  // The legs between them, each straight, hanging with its slack, or lying on what is under it.
  const legs = seen.map((here, i) => {
    const before = by[i - 1]?.points
    const [from, to] = [before?.[before.length - 1], by[i]?.points[0]]
    if (from === undefined || to === undefined) return undefined
    return { from, to, sag: here.sag, lies: rest === undefined ? undefined : resting(from, to, rest) }
  })
  type Leg = NonNullable<(typeof legs)[number]>
  /** A leg with `sag` m of slack: its points between its ends, its length, and the m of that slack it could not take. */
  const lay = (leg: Leg, sag: number): { readonly points: Vec3[]; readonly length: number; readonly over: number } => {
    const held = distance(leg.from, leg.to) + sag
    const lying = leg.lies?.(sag)
    // A leg that goes over something is as long as its way over it, whatever the straight line's length is.
    if (lying !== undefined) {
      return { points: lying.points, length: Math.max(held, lying.length), over: lying.full ? held - lying.length : 0 }
    }
    return { points: sag > 0 ? catenary(leg.from, leg.to, held, down, step) : [], length: held, over: 0 }
  }
  const first = legs.map((leg) => (leg === undefined ? undefined : lay(leg, leg.sag)))
  // Slack that a leg lying on all there is under it cannot take goes to the other slack legs of the stretch, by
  // their lengths: the rope runs through whatever parts them, a spar it passes or a sheave.
  const left = first.reduce((sum, laid) => sum + (laid?.over ?? 0), 0)
  const takes = legs.map((leg, i) =>
    leg !== undefined && leg.sag > 0 && first[i]?.over === 0 ? distance(leg.from, leg.to) : 0,
  )
  const room = takes.reduce((sum, share) => sum + share, 0)
  const laid = legs.map((leg, i) => {
    const [share, own] = [takes[i] ?? 0, first[i]]
    if (leg === undefined || own === undefined || left === 0 || room === 0) return own
    // What a full leg hands on is no longer in it.
    return share > 0 ? lay(leg, leg.sag + (left * share) / room) : { ...own, length: own.length - own.over }
  })
  return {
    points: by.flatMap((here, i) => [...(laid[i]?.points ?? []), ...here.points]),
    length: by.reduce((sum, here, i) => sum + (laid[i]?.length ?? 0) + here.length, 0),
  }
}
