import type { Blade, HullBlock } from '@luovi/core'
import { abs, exp, floor, max, min, PI, sqrt, tan } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import { dryAddedMass, sectionAddedMass } from './sectionAddedMass.ts'
import { closeOutline, heelOutline, heightRange, immerse, resampleHalf, withBlade } from './sectionPolygon.ts'
import { GEOMETRY_STRIDE, SECTION, SECTION_STRIDE } from './types.ts'
import type { PrepareOptions, SectionGeometry, SectionTables } from './types.ts'

// The prepared sections of a boat (ADR 0014): per station, every quantity the section law reads about its section, at
// every table heel and water level, from the real outline clipped at the surface. The law samples them at each
// station's own attitude, so heel, sinkage, trim and a passing wave all change the section it sees. The geometry is
// prepared first and alone, which is all a flotation reads; the added masses are solved on its entries after it.

/**
 * Stations along the hull, 64 spacings over its length: 0.13 m on the H-boat's 8.25 m, whose keel then spans 16
 * spacings and rudder 4, and whose upright displaced volume at her design flotation summed over them is within 0.03%
 * of 2001 stations' at the same water levels.
 */
const DEFAULT_STATIONS = 65

/**
 * rad: every 10 degrees from upright to 90, so a boat knocked flat is still inside the table. Read halfway between rows,
 * the H-boat's displaced volume is within 1% and its righting arm within 2.5% of a table with a row at that heel; rows
 * twice as dense cut that to a quarter and double the preparation time.
 */
const DEFAULT_HEELS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].map((degrees) => (degrees * PI) / 180)

/**
 * Water levels per station and heel, evenly from the section's lowest to its highest point. Between levels the H-boat's
 * displaced volume reads within about 1% of a fine table and the sway added mass of every station that carries much
 * within 3%; 9 levels double those errors and 33 halve them for twice the preparation time.
 */
const DEFAULT_LEVELS = 17

/** Points every authored half outline is resampled to; the convex radius of a smooth bilge is read from triplets of them. */
const OUTLINE_POINTS = 49

/**
 * The boundary-element solve thickens every outline to this share of the section's height, as the reference did for
 * a thin blade (0.5% of draft): a plate of no thickness has coincident faces and no solution. A plate of depth T
 * comes out within 2% of (pi/2) T^2 at this thickness.
 */
const SOLVE_THICKNESS = 0.0025

/** m, a station counts as having a canoe body or a blade only beyond this. */
const GEOMETRY_TOLERANCE = 1e-6

/**
 * The thickness form along a blade's chord, peaking at 1 a third of the way aft: sqrt(c) (1 - c) normalised by its
 * maximum, 2 / (3 sqrt 3). A blunt nose and a fine trailing edge like a foil's, as gen_hulls.mjs foilShape.
 */
const foilShape = (c: number): number => (c <= 0 || c >= 1 ? 0 : ((3 * sqrt(3)) / 2) * sqrt(c) * (1 - c))

interface BladeAt {
  readonly tipZ: number
  readonly halfThickness: number
  readonly edgeRadius: number
  /** 0 to 1, the share of the blade at this x that turns about its hinge. */
  readonly hinge: number
}

/** The blade's section at body x, or null where the blade is not. */
const bladeAt = (blade: Blade, x: number): BladeAt | null => {
  const edge = blade.lowerEdge
  const forward = edge[0]
  const aft = edge[edge.length - 1]
  if (forward === undefined || aft === undefined || x >= forward[0] || x <= aft[0]) return null
  let k = 1
  while (k < edge.length - 1 && (edge[k]?.[0] ?? 0) > x) k += 1
  const [x0, z0] = edge[k - 1] ?? forward
  const [x1, z1] = edge[k] ?? aft
  const tipZ = x0 > x1 ? z0 + ((z1 - z0) * (x0 - x)) / (x0 - x1) : z1
  const halfThickness = blade.halfThickness * foilShape((forward[0] - x) / (forward[0] - aft[0]))
  // A hinge given as a single x turns everything aft of it.
  const turn = blade.hinge
  const span = turn === undefined ? 0 : turn.whole - turn.from
  const hinge = turn === undefined ? 0 : min(1, max(0, (x - turn.from) / (span === 0 ? -GEOMETRY_TOLERANCE : span)))
  return { tipZ, halfThickness, edgeRadius: min(halfThickness, blade.edgeRadius ?? halfThickness), hinge }
}

/**
 * The smallest convex radius the cross-flow turns round below the surface z = surface of an upright closed outline, m. A
 * vertex counts where an edge beside it faces more down than sideways, or where it is the lowest point between its
 * neighbours: water does not go round the flank near the waterline (the reference counted the keel line and the turn of
 * the bilge of its ellipses, not their waterline ends).
 */
const smallestBilgeRadius = (outline: Float64Array, surface: number): number => {
  const count = outline.length / 2
  const distinct = (from: number, step: number): number => {
    let k = from
    for (let tries = 1; tries < count; tries += 1) {
      k = (k + step + count) % count
      const dy = (outline[2 * k] ?? 0) - (outline[2 * from] ?? 0)
      const dz = (outline[2 * k + 1] ?? 0) - (outline[2 * from + 1] ?? 0)
      if (dy * dy + dz * dz > GEOMETRY_TOLERANCE * GEOMETRY_TOLERANCE) return k
    }
    return from
  }
  let smallest = Infinity
  for (let k = 0; k < count; k += 1) {
    const y = outline[2 * k] ?? 0
    const z = outline[2 * k + 1] ?? 0
    if (z >= surface) continue
    const p = distinct(k, -1)
    const n = distinct(k, 1)
    const ay = y - (outline[2 * p] ?? 0)
    const az = z - (outline[2 * p + 1] ?? 0)
    const by = (outline[2 * n] ?? 0) - y
    const bz = (outline[2 * n + 1] ?? 0) - z
    const cross = ay * bz - az * by
    if (cross <= 0) continue
    // An edge's outward normal is (tz, -ty): it faces down where -ty < 0 and |ty| >= |tz|.
    const facesDown = (ty: number, tz: number): boolean => ty > 0 && ty >= abs(tz)
    // The lowest point of a section counts whatever its flanks: the cross-flow must pass under it. Without this a
    // knife-edged keel or sternpost built into the section, its flanks steeper than 45 degrees, read as round.
    const lowest = az < 0 && bz > 0
    if (!lowest && !facesDown(ay, az) && !facesDown(by, bz)) continue
    const a = sqrt(ay * ay + az * az)
    const b = sqrt(by * by + bz * bz)
    const cy = ay + by
    const cz = az + bz
    const radius = (a * b * sqrt(cy * cy + cz * cz)) / (2 * cross)
    if (radius < smallest) smallest = radius
  }
  return smallest
}

/** The stations and blades a section is cut from. */
type HullShape = Pick<HullBlock, 'stations' | 'blades'>

/** One station's outlines, before heel. */
interface StationShape {
  /** The canoe body and the deepest blade, as built. */
  readonly whole: Float64Array
  /** The canoe body alone. */
  readonly canoe: Float64Array
  /** The whole, thickened for the boundary-element solve. */
  readonly solve: Float64Array
  /** The deepest blade below the canoe body here, or null. */
  readonly deepest: BladeAt | null
  /** m, the canoe body's lowest point. */
  readonly canoeLow: number
  /** m, the whole section's lowest point. */
  readonly low: number
}

const stationShape = (hull: HullShape, halves: readonly Float64Array[], x: number): StationShape => {
  const { stations } = hull
  let k = 1
  while (k < stations.length - 1 && (stations[k]?.x ?? 0) > x) k += 1
  const xa = stations[k - 1]?.x ?? x
  const xb = stations[k]?.x ?? x
  const t = xa > xb ? min(1, max(0, (xa - x) / (xa - xb))) : 0
  const ha = halves[k - 1] ?? new Float64Array(0)
  const hb = halves[k] ?? ha
  const half = new Float64Array(ha.length)
  for (let m = 0; m < half.length; m += 1) half[m] = (ha[m] ?? 0) + ((hb[m] ?? 0) - (ha[m] ?? 0)) * t

  let canoeLow = Infinity
  for (let m = 1; m < half.length; m += 2) canoeLow = min(canoeLow, half[m] ?? 0)
  let deepest: BladeAt | null = null
  for (const blade of hull.blades) {
    const at = bladeAt(blade, x)
    if (at !== null && at.tipZ < canoeLow - GEOMETRY_TOLERANCE && (deepest === null || at.tipZ < deepest.tipZ)) {
      deepest = at
    }
  }
  const withDeepest = deepest === null ? half : withBlade(half, deepest.tipZ, deepest.halfThickness)
  const whole = closeOutline(withDeepest, 0)
  const canoe = closeOutline(half, 0)
  const [low, high] = heightRange(whole)
  const solve = closeOutline(withDeepest, SOLVE_THICKNESS * max(high - low, GEOMETRY_TOLERANCE))
  return { whole, canoe, solve, deepest, canoeLow, low }
}

/**
 * A station's sharpness and turning share at the design attitude: upright, the surface at the design flotation, the
 * attitude the hull was drawn to float at, whatever load a scenario floats it at.
 */
const designShares = (
  hull: HullBlock,
  shape: StationShape,
  x: number,
): { readonly sharpness: number; readonly canoeSharpness: number; readonly turning: number } => {
  const { canoe, deepest, canoeLow, low } = shape
  const { z: designZ, trim: designTrim } = hull.waveDrag.flotation
  const surface = designZ + x * tan(designTrim)
  const draft = max(0, surface - low)
  const canoeDraft = max(0, surface - canoeLow)
  const sharpnessOf = (radius: number, depth: number): number =>
    depth > 0 && radius < Infinity ? exp(-radius / depth / hullLaw.sharpnessRadius.value) : 0
  const bilge = smallestBilgeRadius(canoe, surface)
  const sharpness = sharpnessOf(deepest === null ? bilge : min(bilge, deepest.edgeRadius), draft)
  // The canoe body's own, on its own draft: what it sheds of its own entrained water where it narrows or rises aft.
  const canoeSharpness = sharpnessOf(bilge, canoeDraft)
  const bladeDepth = deepest === null ? 0 : surface - deepest.tipZ
  const turning =
    deepest !== null && bladeDepth > 0 ? (deepest.hinge * max(0, bladeDepth - canoeDraft)) / bladeDepth : 0
  return { sharpness, canoeSharpness, turning }
}

/**
 * Every table entry must be finite, or a force read from it is not. A dry entry is never solved (its added masses are
 * known), and nothing else has a justified repair: an outline the solve cannot read stops the preparation rather than
 * being stored.
 */
const checkEntry = (table: Float64Array, o: number, level: number, station: number, heel: number): void => {
  for (let s = 0; s < SECTION_STRIDE; s += 1) {
    if (Number.isFinite(table[o + s] ?? 0)) continue
    throw new RangeError(
      `prepareSections: station ${String(station)} at heel ${String(heel)} rad and level ${String(level)} m has a section quantity that is not finite`,
    )
  }
}

/** Where a table's entries lie: per station and heel row, the lowest table level and the step between levels. */
interface Grid {
  readonly stationCount: number
  readonly heels: Float64Array
  readonly levelCount: number
  readonly levelBase: Float64Array
  readonly levelStep: Float64Array
}

/**
 * Writes the first `stride` words of every station's record in out (stride SECTION_STRIDE) from a table of that
 * stride on the grid: linear in heel between rows and in level between levels, a heel to port the mirror of the same
 * heel to starboard.
 */
const sampler =
  (grid: Grid, table: Float64Array, stride: number) =>
  (heel: Float64Array, level: Float64Array, out: Float64Array): void => {
    const { stationCount, heels, levelCount, levelBase, levelStep } = grid
    const heelCount = heels.length
    const lastHeel = heels[heelCount - 1] ?? 0
    for (let i = 0; i < stationCount; i += 1) {
      const signedHeel = heel[i] ?? 0
      const a = min(abs(signedHeel), lastHeel)
      let h = 0
      while (h < heelCount - 2 && a > (heels[h + 1] ?? 0)) h += 1
      const h1 = min(h + 1, heelCount - 1)
      const heelSpan = (heels[h1] ?? 0) - (heels[h] ?? 0)
      const f = heelSpan > 0 ? max(0, min(1, (a - (heels[h] ?? 0)) / heelSpan)) : 0
      const lev = level[i] ?? 0

      const row0 = i * heelCount + h
      const q0 = max(0, min(levelCount - 1, (lev - (levelBase[row0] ?? 0)) / (levelStep[row0] ?? 1)))
      const l0 = min(floor(q0), levelCount - 2)
      const g0 = q0 - l0
      const row1 = i * heelCount + h1
      const q1 = max(0, min(levelCount - 1, (lev - (levelBase[row1] ?? 0)) / (levelStep[row1] ?? 1)))
      const l1 = min(floor(q1), levelCount - 2)
      const g1 = q1 - l1

      const a0 = (row0 * levelCount + l0) * stride
      const a1 = (row1 * levelCount + l1) * stride
      const o = i * SECTION_STRIDE
      for (let s = 0; s < stride; s += 1) {
        const v0 = (table[a0 + s] ?? 0) + g0 * ((table[a0 + stride + s] ?? 0) - (table[a0 + s] ?? 0))
        const v1 = (table[a1 + s] ?? 0) + g1 * ((table[a1 + stride + s] ?? 0) - (table[a1 + s] ?? 0))
        out[o + s] = v0 + f * (v1 - v0)
      }
      if (signedHeel < 0) {
        out[o + SECTION.centroidY] = -(out[o + SECTION.centroidY] ?? 0)
        out[o + SECTION.canoeCentroidY] = -(out[o + SECTION.canoeCentroidY] ?? 0)
      }
    }
  }

/** The geometry's tables, with what prepareSections builds the added masses on. */
interface GeometryTables {
  readonly geometry: SectionGeometry
  readonly grid: Grid
  readonly shapes: readonly StationShape[]
  /** Stride GEOMETRY_STRIDE, on the grid. */
  readonly table: Float64Array
}

const geometryTables = (hull: HullShape, options: PrepareOptions): GeometryTables => {
  const stationCount = options.stationCount ?? DEFAULT_STATIONS
  const heels = Float64Array.from(options.heelAngles ?? DEFAULT_HEELS)
  const levelCount = options.levelCount ?? DEFAULT_LEVELS
  const firstX = hull.stations[0]?.x ?? 0
  const lastX = hull.stations[hull.stations.length - 1]?.x ?? 0
  const rising = heels.every((heel, h) => (h === 0 ? heel === 0 : heel > (heels[h - 1] ?? 0)))
  if (stationCount < 2 || !rising || levelCount < 2 || !(firstX > lastX)) {
    throw new RangeError('prepareSections: needs two stations bow first, heel angles rising from 0 and two levels')
  }
  const spacing = (firstX - lastX) / (stationCount - 1)
  const halves = hull.stations.map((station) => resampleHalf(station.outline, OUTLINE_POINTS))

  const heelCount = heels.length
  const x = new Float64Array(stationCount)
  const levelBase = new Float64Array(stationCount * heelCount)
  const levelStep = new Float64Array(stationCount * heelCount)
  const table = new Float64Array(stationCount * heelCount * levelCount * GEOMETRY_STRIDE)
  const shapes: StationShape[] = []
  let lowest = Infinity
  let highest = -Infinity

  for (let i = 0; i < stationCount; i += 1) {
    const xi = firstX - i * spacing
    x[i] = xi
    const shape = stationShape(hull, halves, xi)
    shapes.push(shape)
    const whole = new Float64Array(shape.whole.length)
    const canoe = new Float64Array(shape.canoe.length)
    for (let h = 0; h < heelCount; h += 1) {
      const heel = heels[h] ?? 0
      heelOutline(shape.whole, heel, whole)
      heelOutline(shape.canoe, heel, canoe)
      const [low, high] = heightRange(whole)
      if (h === 0) {
        lowest = min(lowest, low)
        highest = max(highest, high)
      }
      const step = max(high - low, GEOMETRY_TOLERANCE) / (levelCount - 1)
      levelBase[i * heelCount + h] = low
      levelStep[i * heelCount + h] = step
      for (let l = 0; l < levelCount; l += 1) {
        const level = low + l * step
        const wet = immerse(whole, level)
        const canoeWet = immerse(canoe, level)
        const o = ((i * heelCount + h) * levelCount + l) * GEOMETRY_STRIDE
        table[o + SECTION.area] = wet.area
        table[o + SECTION.centroidY] = wet.centroidY
        table[o + SECTION.centroidZ] = wet.centroidZ
        table[o + SECTION.breadth] = wet.breadth
        table[o + SECTION.depth] = wet.depth
        table[o + SECTION.canoeDepth] = canoeWet.depth
        table[o + SECTION.canoeCentroidY] = canoeWet.centroidY
        table[o + SECTION.girth] = wet.girth
      }
    }
  }

  const grid = { stationCount, heels, levelCount, levelBase, levelStep }
  const geometry = { stationCount, x, spacing, lowest, highest, sample: sampler(grid, table, GEOMETRY_STRIDE) }
  return { geometry, grid, shapes, table }
}

/**
 * The geometry of a hull's sections, without the added masses or the design attitude's shares: what buoyancy and a
 * rest attitude read. Its tables are the very ones prepareSections starts from with the same options, so a flotation
 * solved on it is the one a prepared hull of the same block solves. Deterministic.
 */
export const prepareGeometry = (hull: HullShape, options: PrepareOptions = {}): SectionGeometry =>
  geometryTables(hull, options).geometry

/**
 * Prepares the section tables of a hull block from its stations and blades: the geometry, the added masses at every
 * one of its table's entries, and the design attitude's shares. Deterministic: the same block gives the same tables
 * everywhere.
 */
export const prepareSections = (hull: HullBlock, options: PrepareOptions = {}): SectionTables => {
  const { geometry, grid, shapes, table: shapeTable } = geometryTables(hull, options)
  const { stationCount, heels, levelCount, levelBase, levelStep } = grid
  const heelCount = heels.length
  const sharpness = new Float64Array(stationCount)
  const canoeSharpness = new Float64Array(stationCount)
  const turning = new Float64Array(stationCount)
  const table = new Float64Array(stationCount * heelCount * levelCount * SECTION_STRIDE)

  shapes.forEach((shape, i) => {
    const shares = designShares(hull, shape, geometry.x[i] ?? 0)
    sharpness[i] = shares.sharpness
    canoeSharpness[i] = shares.canoeSharpness
    turning[i] = shares.turning
    const solve = new Float64Array(shape.solve.length)
    for (let h = 0; h < heelCount; h += 1) {
      const heel = heels[h] ?? 0
      heelOutline(shape.solve, heel, solve)
      const row = i * heelCount + h
      for (let l = 0; l < levelCount; l += 1) {
        const level = (levelBase[row] ?? 0) + l * (levelStep[row] ?? 0)
        const from = (row * levelCount + l) * GEOMETRY_STRIDE
        const o = (row * levelCount + l) * SECTION_STRIDE
        table.set(shapeTable.subarray(from, from + GEOMETRY_STRIDE), o)
        // The solve's outline is thickened, so it is wet a little below the true keel; where the true section is dry
        // its added masses are the dry ones, which keeps the sway height continuous from dry to wet.
        const added =
          (table[o + SECTION.area] ?? 0) > 0
            ? sectionAddedMass(immerse(solve, level).chains, level)
            : dryAddedMass(level)
        table[o + SECTION.swayMass] = added.sway
        table[o + SECTION.swayMassZ] = added.swayZ
        table[o + SECTION.heaveMass] = added.heave
        checkEntry(table, o, level, i, heel)
      }
    }
  })

  return { ...geometry, sharpness, canoeSharpness, turning, sample: sampler(grid, table, SECTION_STRIDE) }
}
