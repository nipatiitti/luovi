import { ContractError, type HullStation, type ParsedAuthoredShip } from '@luovi/core'
import { max, min } from '@luovi/core/math'
import { across, catmullRom, distance, lerp, monotoneCubic, type Point, resampleByLength } from './curves.ts'

// The loft (ADR 0009, ADR 0016): an authored hull form in, the hull block's stations out, in the drawing's frame. A table
// of offsets is lofted by the recipe of the owner's H-boat model (src/hboat/sections.ts and hull.ts there), which is
// the lines plan's own: every printed cell of a row is a point of that station's section, a centripetal Catmull-Rom
// curve runs through them square to the centreplane at the keel, the sections are resampled by girth and each girth
// point runs along the hull as a monotone cubic between the printed stations. The stem profile closes the bow and the
// transom plane cuts the stern.

type HullForm = ParsedAuthoredShip['hull']['form']
type OffsetsTable = Extract<HullForm, { kind: 'offsets' }>
type OffsetRow = OffsetsTable['rows'][number]

export interface Loft {
  readonly stations: HullStation[]
  readonly method: string
  readonly parameters: Record<string, number>
}

// The loft's defaults, which every table of offsets takes unless its `loft` block sets another: a lines plan at another
// scale, a long overhang. Beside each is what it was chosen for and what it was checked on.

/**
 * 129 stations, 0.064 m apart on the H-boat: every second one is a station of the hull law's default 65 (sim-hull
 * sections.ts), which therefore reads the loft itself rather than a blend of two stations, and a law run at twice its
 * default resolution still does. The H-boat's displaced volume integrated over them is within 0.02% of the same over
 * 257 stations, where 65 stations lose 0.06%.
 */
const DEFAULT_STATIONS = 129
/**
 * 97 points per section, 2 x 48 + 1: every second one is a point of the hull law's 49 (OUTLINE_POINTS in sim-hull
 * sections.ts), so its girth resampling lands on the loft's points; also the girth count the benchmark fixture's loft
 * (class_hboat.mjs on the archive branch) used, so the lines run along the hull through the same girth fractions.
 */
const DEFAULT_POINTS = 97
/**
 * The model's own count (hull.ts there), for a short overhang above the water at rest such as the H-boat's; a long
 * overhang that wets as she heels wants more.
 */
const DEFAULT_STEM_SECTIONS = 4

/** Samples per span of a section's Catmull-Rom curve before it is resampled by girth: the model's (hull.ts there). */
const SAMPLES_PER_SPAN = 24
/** Samples up each stem section, from the stem to its top: the model's (hull.ts there). */
const STEM_SECTION_SAMPLES = 40
/**
 * m: cells of different columns closer than this name one point of the section (station 1/2 of the H-boat prints the
 * same point as a waterline and a buttock), and are merged so the curve through them has no knot of zero length. The
 * model's own (sections.ts there): about a drawn line's width at 1:5, so a plan drawn at another scale sets its own.
 */
const DEFAULT_MERGE_DISTANCE = 0.003
/** m: a cell this far beyond the sheer or the keel line is off the section, below this it lies on it. */
const ON_LINE = 1e-9

const UNIT = { mm: 0.001, m: 1 } as const

type Role = 'keel' | 'cell' | 'sheer'
interface SectionPoint {
  readonly at: Point
  readonly role: Role
}

/**
 * A printed row's section points, keel to sheer, in metres. A waterline cell below the keel line's upper value is the
 * stub or deadwood below the canoe body, and a zero half-breadth is the centreplane, which the section meets only at
 * its keel: neither is a point of the faired canoe body. Bracketed cells and the lower stacked keel value are left out
 * for the same reason.
 */
const sectionPoints = (table: OffsetsTable, row: OffsetRow, scale: number, mergeDistance: number): Point[] => {
  const keelZ = row.keel[0] * scale
  const deckY = row.deck * scale
  const sheerZ = row.sheer * scale
  const points: SectionPoint[] = [{ at: [0, keelZ], role: 'keel' }]
  table.waterlines.forEach((line, i) => {
    const cell = row.waterlines[i]
    const z = line.z * scale
    if (cell === null || cell === undefined || cell === 0 || z > sheerZ + ON_LINE || z < keelZ - ON_LINE) return
    points.push({ at: [cell * scale, z], role: 'cell' })
  })
  table.diagonals.forEach((diagonal, i) => {
    const cell = row.diagonals[i]
    if (cell === null || cell === undefined) return
    const from: Point = [diagonal.from.y, diagonal.from.z]
    const to: Point = [diagonal.to.y, diagonal.to.z]
    const f = cell / distance(from, to)
    points.push({ at: [lerp(from[0], to[0], f) * scale, lerp(from[1], to[1], f) * scale], role: 'cell' })
  })
  table.buttocks.forEach((buttock, i) => {
    const cell = row.buttocks[i]
    const y = buttock.y * scale
    if (cell === null || cell === undefined || y > deckY + ON_LINE) return
    points.push({ at: [y, cell * scale], role: 'cell' })
  })
  points.push({ at: [deckY, sheerZ], role: 'sheer' })
  points.sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0])
  // The keel line and the sheer bound the section and keep their place; two cells that name one point meet halfway.
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    if (a === undefined || b === undefined || distance(a.at, b.at) >= mergeDistance) continue
    const kept: SectionPoint =
      b.role === 'sheer'
        ? b
        : a.role === 'keel'
          ? a
          : { at: [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2], role: a.role }
    points.splice(i - 1, 2, kept)
    i -= 1
  }
  return points.map((point) => point.at)
}

/** A section as a dense curve, keel to sheer; the ghost mirrored across the centreplane makes it cross square. */
const sectionCurve = (points: readonly Point[]): Point[] => {
  const second = points[1]
  return second === undefined ? [...points] : catmullRom(points, SAMPLES_PER_SPAN, [-second[0], second[1]])
}

interface Section {
  readonly x: number
  /** Keel to sheer, evenly by girth. */
  readonly points: readonly Point[]
}

/**
 * Sections ahead of the last printed station, the last at the stem head: at each height the half-breadth of the last
 * printed section falls linearly in x to nothing on the stem profile, and the top runs straight from the last sheer to
 * the stem head.
 */
const stemSections = (
  stem: readonly Point[],
  last: { readonly x: number; readonly curve: readonly Point[] },
  count: number,
  points: number,
): Section[] => {
  const head = stem[stem.length - 1]
  const sheer = last.curve[last.curve.length - 1]
  if (head === undefined || sheer === undefined) return []
  const sections: Section[] = []
  for (let k = 1; k <= count; k += 1) {
    const f = k / count
    const x = lerp(last.x, head[0], f)
    const top = lerp(sheer[1], head[1], f)
    const bottom = across(stem, 0, x)
    const curve: Point[] = []
    for (let i = 0; i <= STEM_SECTION_SAMPLES; i += 1) {
      const z = lerp(bottom, top, i / STEM_SECTION_SAMPLES)
      const stemX = across(stem, 1, z)
      const share = max(0, (stemX - x) / max(ON_LINE, stemX - last.x))
      curve.push([i === 0 ? 0 : across(last.curve, 1, z > sheer[1] ? sheer[1] : z) * share, z])
    }
    sections.push({ x, points: resampleByLength(curve, points) })
  }
  return sections
}

/** The half outline cut where it rises through the transom plane's trace at height top, resampled to its count. */
const cutAt = (outline: readonly Point[], top: number): readonly Point[] => {
  const above = outline.findIndex((point) => point[1] > top)
  const keel = outline[0]
  // Abaft where the plane meets the keel line nothing of the section is left but its keel point.
  if (above === 0 && keel !== undefined) return outline.map(() => keel)
  const below = outline[above - 1]
  const over = outline[above]
  if (below === undefined || over === undefined) return outline
  const crossing: Point = [lerp(below[0], over[0], (top - below[1]) / (over[1] - below[1])), top]
  return resampleByLength([...outline.slice(0, above), crossing], outline.length)
}

const loftOffsets = (table: OffsetsTable): Loft => {
  const stationCount = table.loft?.stations ?? DEFAULT_STATIONS
  const pointCount = table.loft?.pointsPerSection ?? DEFAULT_POINTS
  const stemCount = table.stem === undefined ? 0 : (table.loft?.stemSections ?? DEFAULT_STEM_SECTIONS)
  const mergeDistance = table.loft?.mergeDistance ?? DEFAULT_MERGE_DISTANCE
  const scale = UNIT[table.unit]
  const printed = table.rows
    .map((row) => {
      const curve = sectionCurve(sectionPoints(table, row, scale, mergeDistance))
      const x = (row.station - table.stations.origin) * table.stations.spacing * scale
      return { x, curve, points: resampleByLength(curve, pointCount) }
    })
    .sort((a, b) => a.x - b.x)
  const aftmost = printed[0]
  const foremost = printed[printed.length - 1]
  if (aftmost === undefined || foremost === undefined)
    throw new ContractError('authored', 'hull.form.rows', 'Expected rows')
  const sections: readonly Section[] = [
    ...printed,
    ...(table.stem === undefined ? [] : stemSections(table.stem.profile, foremost, stemCount, pointCount)),
  ]
  const xs = sections.map((section) => section.x)
  const along = Array.from({ length: pointCount }, (_, i) => ({
    y: monotoneCubic(
      xs,
      sections.map((section) => section.points[i]?.[0] ?? 0),
    ),
    z: monotoneCubic(
      xs,
      sections.map((section) => section.points[i]?.[1] ?? 0),
    ),
  }))

  const transom = table.transom
  const head = table.stem?.profile[table.stem.profile.length - 1]
  const forward = head?.[0] ?? foremost.x
  const aft = transom === undefined ? aftmost.x : min(transom.bottom[0], transom.top[0])
  // The transom is a plane square to the centreplane through its two points; abaft its top it caps every section.
  const transomTop = (x: number): number =>
    transom === undefined || x >= max(transom.bottom[0], transom.top[0])
      ? Infinity
      : lerp(transom.bottom[1], transom.top[1], (x - transom.bottom[0]) / (transom.top[0] - transom.bottom[0]))

  const stations = Array.from({ length: stationCount }, (_, j): HullStation => {
    const x = lerp(forward, aft, j / (stationCount - 1))
    const outline = along.map((line): Point => [max(0, line.y(x)), line.z(x)])
    return { x, outline: cutAt(outline, transomTop(x)).map(([y, z]): [number, number] => [y, z]) }
  })
  return {
    stations,
    method:
      'Table of offsets lofted by the H-boat model recipe: each row a centripetal Catmull-Rom section through its printed cells (keel line upper value, waterlines, diagonals, buttocks, sheer; brackets, lower keel values and cells below the keel line left out), square to the centreplane at the keel, resampled by girth; a monotone cubic along x per girth point; sections tapering to the stem profile ahead of the last row; the transom plane caps the sections abaft its top.',
    parameters: {
      stations: stationCount,
      pointsPerSection: pointCount,
      stemSections: stemCount,
      samplesPerSpan: SAMPLES_PER_SPAN,
      stemSectionSamples: STEM_SECTION_SAMPLES,
      mergeDistance,
    },
  }
}

/**
 * The hull block's stations from an authored hull form: explicit stations pass through once checked bow first; a
 * table of offsets is lofted with its own loft settings where it gives them and the defaults where it does not. method
 * and parameters are the provenance record's loft entry, the settings used among them.
 */
export const loftHull = (form: HullForm): Loft => {
  if (form.kind === 'offsets') return loftOffsets(form)
  form.stations.forEach((station, i) => {
    const before = form.stations[i - 1]
    if (before !== undefined && !(station.x < before.x)) {
      throw new ContractError('authored', `hull.form.stations.${String(i)}.x`, 'Expected stations bow first, x falling')
    }
  })
  return {
    stations: form.stations.map((station) => ({ x: station.x, outline: station.outline.map(([y, z]) => [y, z]) })),
    method: `Stations as authored (${form.src})`,
    parameters: { stations: form.stations.length },
  }
}
