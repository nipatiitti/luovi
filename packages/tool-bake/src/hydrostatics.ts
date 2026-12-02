import type { Blade, HullBlock, HullStation } from '@luovi/core'
import { cos, max, min, sqrt, tan } from '@luovi/core/math'
import { distance, lerp, type Point, resampleByLength } from './curves.ts'

// Upright hydrostatics of a hull block at a waterline, for the bake checks and the provenance figures (ADR 0009): what
// the hull law floats, integrated over thin transverse slices of its stations and blades. Upright only; heel is the
// hull law's business at load.

/**
 * The water surface in the body frame: height z at body x 0 and trim, rad, positive bow down, so the surface stands at
 * z + x tan(trim) above the body origin at x.
 */
export interface Waterline {
  readonly z: number
  readonly trim?: number
}

export interface Hydrostatics {
  /** m^3, displaced by the canoe body and the blades. */
  readonly volume: number
  /** m^3, displaced by the canoe body alone. */
  readonly canoeVolume: number
  /** kg, volume times the water's density. */
  readonly displacement: number
  /** m, along body x between the ends of the waterline. */
  readonly waterlineLength: number
  /** m, the greatest breadth of the stations, wherever it is. */
  readonly beam: number
  /** m, along body x from the first station to the last. */
  readonly lengthOverall: number
  /** m, the deepest point below the water surface, square to it. */
  readonly draft: number
  /** m, the canoe body's deepest point below the water surface, square to it: its draft without the blades. */
  readonly canoeDraft: number
  /** m, the canoe body's greatest breadth at the water surface. */
  readonly waterlineBeam: number
  /** m^2, canoe body and blades below the water surface, each counted once where they meet. */
  readonly wettedArea: number
}

/**
 * Slices across the hull's length the integrals run over: at the H-boat's 8.25 m a slice is 4 mm, under a tenth of the
 * stations' spacing, so the quadratic change of a section's area between two stations is resolved; doubling it moves
 * the volume by under 0.01%.
 */
const SLICES = 2000
/** Halvings that place a waterline end between two slices: 2^-30 of a slice. */
const END_STEPS = 30
/** m, a blade counts only where it reaches this far below the canoe body: the hull law's own (sim-hull sections.ts). */
const GEOMETRY_TOLERANCE = 1e-6

/**
 * The thickness form along a blade, peaking at 1 a third of the way aft: sqrt(c) (1 - c) over its maximum,
 * 2 / (3 sqrt 3), the hull law's own (sim-hull sections.ts foilShape), so the volume is the one the hull law floats. Its
 * mean over the chord is 0.69 of the peak, as a NACA four-digit section's is 0.69 and the H-boat keel's printed root
 * section's (A.1.3) is 0.66.
 */
const foilShape = (c: number): number => (c <= 0 || c >= 1 ? 0 : ((3 * sqrt(3)) / 2) * sqrt(c) * (1 - c))

interface BladeAt {
  readonly tipZ: number
  readonly halfThickness: number
  /** dz/dx of the lower edge here. */
  readonly slope: number
}

const bladeAt = (blade: Blade, x: number): BladeAt | null => {
  const edge = blade.lowerEdge
  const forward = edge[0]
  const aft = edge[edge.length - 1]
  if (forward === undefined || aft === undefined || x >= forward[0] || x <= aft[0]) return null
  let k = 1
  while (k < edge.length - 1 && (edge[k]?.[0] ?? 0) > x) k += 1
  const [x0, z0] = edge[k - 1] ?? forward
  const [x1, z1] = edge[k] ?? aft
  const slope = x0 > x1 ? (z0 - z1) / (x0 - x1) : 0
  return {
    tipZ: z0 + slope * (x - x0),
    halfThickness: blade.halfThickness * foilShape((forward[0] - x) / (forward[0] - aft[0])),
    slope,
  }
}

/**
 * The half outline with the blade's slab down to tipZ: the canoe body's points inboard of the slab's face give way to
 * the face, from where it meets the canoe body down to the tip, as the hull law builds it (sim-hull withBlade).
 */
const withBlade = (half: readonly Point[], blade: BladeAt): Point[] => {
  const t = blade.halfThickness
  const k = half.findIndex((point, i) => i > 0 && point[0] >= t)
  const top = half[half.length - 1] ?? [0, blade.tipZ]
  // The canoe body is narrower than the slab everywhere: the slab rises to the top of the side.
  if (k < 0)
    return [
      [0, blade.tipZ],
      [t, blade.tipZ],
      [t, top[1]],
    ]
  const inner = half[k - 1] ?? top
  const outer = half[k] ?? top
  const rootZ = outer[0] > inner[0] ? lerp(inner[1], outer[1], (t - inner[0]) / (outer[0] - inner[0])) : outer[1]
  return [[0, blade.tipZ], [t, blade.tipZ], [t, rootZ], ...half.slice(k)]
}

interface Wet {
  /** m^2, both sides. */
  readonly area: number
  /** m, the deepest immersed point. */
  readonly low: number
}

/** The part of the half section (the outline closed down the centreplane) below the surface z = level, both sides. */
const immerse = (half: readonly Point[], level: number): Wet => {
  const top = half[half.length - 1]
  if (top === undefined) return { area: 0, low: Infinity }
  const ring: Point[] = [...half, [0, top[1]]]
  const clipped: Point[] = []
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a
    if (a[1] <= level) clipped.push(a)
    if ((a[1] - level) * (b[1] - level) < 0) {
      clipped.push([lerp(a[0], b[0], (level - a[1]) / (b[1] - a[1])), level])
    }
  })
  let doubled = 0
  let low = Infinity
  clipped.forEach((a, i) => {
    const b = clipped[(i + 1) % clipped.length] ?? a
    const cross = a[0] * b[1] - b[0] * a[1]
    doubled += cross
    low = min(low, a[1])
  })
  // The ring runs keel to sheer outboard, then in to the centreplane and down it: counter-clockwise in (y, z), so the
  // shoelace sum is twice the half section's area, the whole section's.
  return { area: doubled, low }
}

/** The half outline's greatest half breadth where it meets the surface z = level, 0 where it does not. */
const halfBreadthAt = (half: readonly Point[], level: number): number => {
  let breadth = 0
  for (let k = 1; k < half.length; k += 1) {
    const a = half[k - 1]
    const b = half[k]
    if (a === undefined || b === undefined || level < min(a[1], b[1]) || level > max(a[1], b[1])) continue
    breadth = max(breadth, b[1] === a[1] ? max(a[0], b[0]) : lerp(a[0], b[0], (level - a[1]) / (b[1] - a[1])))
  }
  return breadth
}

/** Length of the outline below the surface z = level. */
const wetLength = (half: readonly Point[], level: number): number => {
  let length = 0
  for (let k = 1; k < half.length; k += 1) {
    const a = half[k - 1]
    const b = half[k]
    if (a === undefined || b === undefined) continue
    const below = a[1] <= level && b[1] <= level ? 1 : a[1] > level && b[1] > level ? 0 : null
    const share = below ?? (level - min(a[1], b[1])) / (max(a[1], b[1]) - min(a[1], b[1]))
    length += distance(a, b) * share
  }
  return length
}

/** Every station resampled to one count by girth, so two stations blend point by point as the hull law blends them. */
const resampledStations = (stations: readonly HullStation[]): { x: number; half: Point[] }[] => {
  const count = max(...stations.map((station) => station.outline.length))
  return stations.map((station) => ({ x: station.x, half: resampleByLength(station.outline, count) }))
}

/** The canoe body's half outline at x, blended linearly between the stations either side. */
const canoeAt = (stations: readonly { x: number; half: Point[] }[], x: number): Point[] => {
  let k = 1
  while (k < stations.length - 1 && (stations[k]?.x ?? 0) > x) k += 1
  const a = stations[k - 1]
  const b = stations[k] ?? a
  if (a === undefined || b === undefined) return []
  const t = a.x > b.x ? min(1, max(0, (a.x - x) / (a.x - b.x))) : 0
  return a.half.map((p, i) => {
    const q = b.half[i] ?? p
    return [lerp(p[0], q[0], t), lerp(p[1], q[1], t)]
  })
}

/** The deepest blade at x that reaches below the canoe body there, as the hull law chooses it. */
const deepestBlade = (blades: readonly Blade[], x: number, canoeLow: number): BladeAt | null => {
  let deepest: BladeAt | null = null
  for (const blade of blades) {
    const at = bladeAt(blade, x)
    if (at !== null && at.tipZ < canoeLow - GEOMETRY_TOLERANCE && (deepest === null || at.tipZ < deepest.tipZ)) {
      deepest = at
    }
  }
  return deepest
}

interface Slice {
  readonly x: number
  readonly canoe: Point[]
  readonly whole: Point[]
  readonly blade: BladeAt | null
  readonly level: number
}

/**
 * The hull block's upright hydrostatics at a waterline in water of the given density. Volumes, centre of buoyancy and
 * wetted area are midpoint sums over thin slices, each the stations blended as the hull law blends them with the
 * deepest blade's slab added as it adds it. The wetted area counts each canoe panel between two slices at its true
 * slant (so a raking stem or a rising buttock counts its full area), the blade's two faces and its lower edge, and
 * drops the canoe body inside the blade's root, where the two meet.
 */
export const hydrostatics = (
  hull: Pick<HullBlock, 'stations' | 'blades'>,
  waterline: Waterline,
  density: number,
): Hydrostatics => {
  const stations = resampledStations(hull.stations)
  const forward = hull.stations[0]?.x ?? 0
  const aft = hull.stations[hull.stations.length - 1]?.x ?? 0
  const trim = waterline.trim ?? 0
  const slope = tan(trim)
  const levelAt = (x: number): number => waterline.z + x * slope
  const sliceAt = (x: number): Slice => {
    const canoe = canoeAt(stations, x)
    const canoeLow = min(...canoe.map((point) => point[1]))
    const blade = deepestBlade(hull.blades, x, canoeLow)
    return { x, canoe, whole: blade === null ? canoe : withBlade(canoe, blade), blade, level: levelAt(x) }
  }

  const dx = (forward - aft) / SLICES
  const slices = Array.from({ length: SLICES }, (_, i) => sliceAt(forward - (i + 0.5) * dx))
  let volume = 0
  let canoeVolume = 0
  let draft = 0
  let canoeDraft = 0
  let halfBreadth = 0
  let bladeArea = 0
  slices.forEach((slice) => {
    const wet = immerse(slice.whole, slice.level)
    volume += wet.area * dx
    const canoeWet = immerse(slice.canoe, slice.level)
    canoeVolume += canoeWet.area * dx
    if (wet.area > 0) draft = max(draft, (slice.level - wet.low) * cos(trim))
    if (canoeWet.area > 0) canoeDraft = max(canoeDraft, (slice.level - canoeWet.low) * cos(trim))
    halfBreadth = max(halfBreadth, halfBreadthAt(slice.canoe, slice.level))
    const blade = slice.blade
    if (blade !== null && blade.tipZ < slice.level) {
      // Two faces from the tip up to where the slab meets the canoe body or the surface, and the edge across the tip.
      const root = slice.whole[2]?.[1] ?? blade.tipZ
      const face = max(0, min(root, slice.level) - blade.tipZ)
      bladeArea += (2 * face + 2 * blade.halfThickness * sqrt(1 + blade.slope * blade.slope)) * dx
    }
  })

  // Each canoe panel between two neighbouring slices, at its slant, as far as it is wet and outside the blade's slab.
  let canoeArea = 0
  for (let i = 1; i < slices.length; i += 1) {
    const a = slices[i - 1]
    const b = slices[i]
    if (a === undefined || b === undefined) continue
    for (let k = 1; k < a.canoe.length; k += 1) {
      const a0 = a.canoe[k - 1]
      const a1 = a.canoe[k]
      const b0 = b.canoe[k - 1]
      const b1 = b.canoe[k]
      if (a0 === undefined || a1 === undefined || b0 === undefined || b1 === undefined) continue
      const share = (panelShare(a0, a1, a.level, a.blade) + panelShare(b0, b1, b.level, b.blade)) / 2
      if (share > 0) canoeArea += share * quadArea(a.x, a0, a1, b.x, b0, b1)
    }
  }
  // The end slices' outer halves have no neighbour beyond them: their girth stands in, square to x.
  const endGirths = [slices[0], slices[slices.length - 1]].reduce(
    (sum, slice) => sum + (slice === undefined ? 0 : (wetLength(slice.canoe, slice.level) * dx) / 2),
    0,
  )

  const ends = waterlineEnds(sliceAt, forward, aft, dx)
  return {
    volume,
    canoeVolume,
    displacement: volume * density,
    waterlineLength: ends.forward - ends.aft,
    beam: 2 * max(...hull.stations.flatMap((station) => station.outline.map((point) => point[0]))),
    lengthOverall: forward - aft,
    draft,
    canoeDraft,
    waterlineBeam: 2 * halfBreadth,
    wettedArea: 2 * (canoeArea + endGirths) + bladeArea,
  }
}

/** The share of a half outline's segment that is below the surface and outboard of the blade's slab. */
const panelShare = (a: Point, b: Point, level: number, blade: BladeAt | null): number => {
  const wet = shareBelow(a[1], b[1], level)
  const inside = blade === null ? 0 : shareBelow(a[0], b[0], blade.halfThickness)
  return max(0, wet - inside)
}

/** The share of the segment from u0 to u1 where u <= limit. */
const shareBelow = (u0: number, u1: number, limit: number): number => {
  if (u0 <= limit && u1 <= limit) return 1
  if (u0 > limit && u1 > limit) return 0
  return (limit - min(u0, u1)) / (max(u0, u1) - min(u0, u1))
}

/** Area of the panel from segment a0-a1 at xa to b0-b1 at xb, half the cross product of its diagonals. */
const quadArea = (xa: number, a0: Point, a1: Point, xb: number, b0: Point, b1: Point): number => {
  const [ux, uy, uz] = [xb - xa, b1[0] - a0[0], b1[1] - a0[1]]
  const [vx, vy, vz] = [xa - xb, a1[0] - b0[0], a1[1] - b0[1]]
  const cx = uy * vz - uz * vy
  const cy = uz * vx - ux * vz
  const cz = ux * vy - uy * vx
  return sqrt(cx * cx + cy * cy + cz * cz) / 2
}

/**
 * The waterline's ends: the forward-most and aft-most x where the canoe body reaches below the surface, each placed
 * between two slices by halving. A blade is left out: the hull law's blade rises to the canoe body, so a rudder hung
 * under a stern lifted clear would otherwise carry the waterline aft to its trailing edge.
 */
const waterlineEnds = (
  sliceAt: (x: number) => Slice,
  forward: number,
  aft: number,
  dx: number,
): { forward: number; aft: number } => {
  const wet = (x: number): boolean => {
    const slice = sliceAt(x)
    return min(...slice.canoe.map((point) => point[1])) < slice.level
  }
  const xs = Array.from({ length: SLICES + 1 }, (_, i) => forward - i * dx)
  const first = xs.findIndex(wet)
  const last = xs.length - 1 - [...xs].reverse().findIndex(wet)
  if (first < 0) return { forward: 0, aft: 0 }
  const edge = (dry: number, damp: number): number => {
    let a = dry
    let b = damp
    for (let step = 0; step < END_STEPS; step += 1) {
      const mid = (a + b) / 2
      if (wet(mid)) b = mid
      else a = mid
    }
    return (a + b) / 2
  }
  const at = (i: number): number => xs[i] ?? 0
  return {
    forward: first === 0 ? at(0) : edge(at(first - 1), at(first)),
    aft: last === xs.length - 1 ? at(last) : edge(at(last + 1), at(last)),
  }
}
