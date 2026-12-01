import type { HullStation, WaveDragTable } from '@luovi/core'
import { ceil, cosh, exp, log, max, min, PI, sincos, sqrt, tan } from '@luovi/core/math'
import { leftWaves, marchSettings, marchSlice, type SliceStack } from './sliceMarch.ts'

// Upright wave-making drag by the slice wave method, model A (ADR 0014; w2-slicewaves.md and slice.py on the archive
// branch claude/project-thread-mqnuze). Michell's thin-ship sum counts the waves a hull leaves by their direction theta,
// R = (4 rho g^2 / (pi U^2)) int cosh^2 t |A|^2 dt with sec theta = cosh t, and his amplitude A at theta is exactly the
// amplitude a thin water slice is left with in its mode of wavenumber k0 sec^2 theta (k0 = g / U^2). Model A puts the
// amplitude of the body-exact slice (sliceMarch.ts) in its place, with no constant. The bake calls this for every ship.

/** The Froude numbers of the table: the points of the Delft series table the hull law's curve was first read against. */
const FROUDE: readonly number[] = [0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75]

/**
 * Nodes on each section's immersed outline, from the waterline to the keel, denser near the waterline where the slice's
 * waves are made (the depth fraction of node j is (j / 21)^1.5): 21 panels, as slice.py had them. 33 panels change the
 * H-boat's table by under 1.1% (sliceMarch.ts gives the other settings' effects).
 */
const SECTION_NODES = 22

/**
 * The sum runs to sec theta = 14: beyond, a wave runs within 4 degrees of square to the course and its amplitude is
 * cut by exp(2 k0 sec^2 theta z) to nothing at any depth the hull reaches below a few centimetres.
 */
const LARGEST_SECANT = 14

/** rad: the sum's step in the lengthwise phase k0 sec theta L, a quarter radian so the oscillating integrand is resolved. */
const PHASE_STEP = 0.25

/** The fewest points the sum takes, at high speed where the phase alone would ask for few. */
const FEWEST_POINTS = 1500

/**
 * kL beyond which the slice's own amplitude is not read and Michell's thin amplitude stands in: the slice's finest
 * panels give a wave this short ten panels (sliceMarch.ts), and waves shorter still are made by the hull's thin
 * waterline region, where the thin amplitude holds.
 */
const SLICE_CUT = 150

/** One section of the stack: its nodes for the slice, and its immersed outline's pieces for the thin amplitude. */
interface Section {
  readonly x: number
  /** [y, z] node pairs, z from the waterline. */
  readonly nodes: Float64Array
  /** The immersed half outline as [ya, za, yb, zb] pieces, z from the waterline. */
  readonly pieces: Float64Array
}

/** The empty section at an end of the waterline. */
const endSection = (x: number): Section => ({
  x,
  nodes: new Float64Array(2 * SECTION_NODES),
  pieces: new Float64Array(0),
})

/** The deepest point of a station's outline, m. */
const keelHeight = (station: HullStation): number =>
  station.outline.reduce((lowest, [, z]) => min(lowest, z), station.outline[0]?.[1] ?? 0)

/**
 * The half breadth of an outline at height z, read from the top down: the outermost breadth where the outline passes
 * that height more than once, as the half breadth against depth that slice.py read its sections as.
 */
const halfBreadthAt = (outline: HullStation['outline'], z: number): number => {
  for (let k = outline.length - 1; k > 0; k -= 1) {
    const [ya, za] = outline[k - 1] ?? [0, 0]
    const [yb, zb] = outline[k] ?? [0, 0]
    if (z >= min(za, zb) && z <= max(za, zb)) return zb === za ? max(ya, yb) : ya + ((yb - ya) * (z - za)) / (zb - za)
  }
  return 0
}

/** A station cut at the waterline: its nodes by depth fraction and its outline's pieces below the waterline. */
const cutStation = (station: HullStation, waterline: number): Section => {
  const { outline } = station
  const depth = waterline - keelHeight(station)
  const nodes = new Float64Array(2 * SECTION_NODES)
  for (let j = 0; j < SECTION_NODES - 1; j += 1) {
    const f = j / (SECTION_NODES - 1)
    const z = waterline - depth * f * sqrt(f)
    nodes[2 * j] = halfBreadthAt(outline, z)
    nodes[2 * j + 1] = z - waterline
  }
  nodes[2 * SECTION_NODES - 1] = -depth
  const pieces: number[] = []
  for (let k = 1; k < outline.length; k += 1) {
    const [ya, za] = outline[k - 1] ?? [0, 0]
    const [yb, zb] = outline[k] ?? [0, 0]
    if (za >= waterline && zb >= waterline) continue
    // A piece crossing the waterline keeps its part below.
    const cut = (za - waterline) / (za - zb)
    const yc = ya + (yb - ya) * cut
    const [y0, z0] = za < waterline ? [ya, za] : [yc, waterline]
    const [y1, z1] = zb < waterline ? [yb, zb] : [yc, waterline]
    pieces.push(y0, z0 - waterline, y1, z1 - waterline)
  }
  return { x: station.x, nodes, pieces: Float64Array.from(pieces) }
}

/** x where the keel line crosses the waterline between two stations, linear between them. */
const crossing = (wet: HullStation, dry: HullStation, waterline: number): number => {
  const kw = keelHeight(wet)
  return wet.x + ((dry.x - wet.x) * (waterline - kw)) / (keelHeight(dry) - kw)
}

/**
 * The canoe body below the waterline, bow first: the stations whose keel is under it, closed at each end by an empty
 * section where the keel line crosses the waterline (or by the end station itself where it is already immersed).
 */
const immersedSections = (stations: readonly HullStation[], waterline: number): readonly Section[] => {
  const first = stations.findIndex((station) => keelHeight(station) < waterline)
  const last = stations.findLastIndex((station) => keelHeight(station) < waterline)
  const bow = stations[first]
  const stern = stations[last]
  if (bow === undefined || stern === undefined) {
    throw new RangeError(`waveDragTable: no station reaches below the waterline at z = ${String(waterline)} m`)
  }
  const ahead = stations[first - 1]
  const astern = stations[last + 1]
  return [
    ...(ahead === undefined ? [] : [endSection(crossing(bow, ahead, waterline))]),
    ...stations.slice(first, last + 1).map((station) => cutStation(station, waterline)),
    ...(astern === undefined ? [] : [endSection(crossing(stern, astern, waterline))]),
  ]
}

/** int y dz along the pieces: the immersed half area, m^2. */
const halfArea = (pieces: Float64Array): number => {
  let area = 0
  for (let k = 0; k + 3 < pieces.length; k += 4) {
    area += 0.5 * ((pieces[k] ?? 0) + (pieces[k + 2] ?? 0)) * ((pieces[k + 3] ?? 0) - (pieces[k + 1] ?? 0))
  }
  return area
}

/**
 * F(kappa) = int y e^(kappa z) dz along the immersed outline, exactly on its straight pieces: by Green's theorem this
 * is the integral of e^(kappa z) over the immersed half section, the source strength Michell's sum takes per section.
 */
const depthTransform = (pieces: Float64Array, kappa: number): number => {
  let sum = 0
  for (let k = 0; k + 3 < pieces.length; k += 4) {
    const ya = pieces[k] ?? 0
    const za = pieces[k + 1] ?? 0
    const yb = pieces[k + 2] ?? 0
    const zb = pieces[k + 3] ?? 0
    if (zb === za) continue
    const ea = exp(kappa * za)
    const eb = exp(kappa * zb)
    const slope = (yb - ya) / (zb - za)
    sum += (yb * eb - ya * ea) / kappa - (slope * (eb - ea)) / (kappa * kappa)
  }
  return sum
}

/**
 * |J|^2, the square of Michell's thin-ship amplitude at depth wavenumber kappa and lengthwise wavenumber nu:
 * J = int dF/ds e^(i nu s) ds / (i nu), with F linear between sections so the integral is exact segment by segment and
 * a low speed does not alias on the station spacing.
 */
const thinAmplitudeSquared = (
  sections: readonly Section[],
  along: Float64Array,
  kappa: number,
  nu: number,
  phase: Float64Array,
): number => {
  let real = 0
  let imaginary = 0
  let previousSlope = 0
  let f0 = depthTransform(sections[0]?.pieces ?? new Float64Array(0), kappa)
  for (let n = 0; n < sections.length; n += 1) {
    const next = sections[n + 1]
    const f1 = next === undefined ? 0 : depthTransform(next.pieces, kappa)
    const slope = next === undefined ? 0 : (f1 - f0) / ((along[n + 1] ?? 0) - (along[n] ?? 0))
    const weight = previousSlope - slope
    sincos(nu * (along[n] ?? 0), phase, 0)
    real += weight * (phase[1] ?? 0)
    imaginary += weight * (phase[0] ?? 0)
    previousSlope = slope
    f0 = f1
  }
  return (real * real + imaginary * imaginary) / (nu * nu)
}

/** The source the table names: the method and every numerical setting it was made with. */
const SOURCE = `Slice wave method, model A (ADR 0014), sim-hull waveDragTable: the body-exact slice's amplitudes in Michell's weighting with no constant; ${String(SECTION_NODES - 1)} panels a section, ${marchSettings}; slice amplitudes to kL ${String(SLICE_CUT)} and Michell's thin amplitude beyond, the sum to sec theta ${String(LARGEST_SECANT)} in steps of ${String(PHASE_STEP)} rad of lengthwise phase. Upright, the canoe body alone, cut at a flotation with each station's depth measured below the waterline's height at its x, a shear with no rotation, as the archive's code met trim; drag over the weight of the water the canoe body displaces below that cut.`

/** The slice method's table for a canoe body cut at a flotation. */
export interface CanoeWaveDrag {
  /** m, the waterline length of the cut, which the Froude numbers are formed on. */
  readonly length: number
  /** m^3, the canoe body's volume below the waterline that the drag is divided by, both sides between the sections. */
  readonly volume: number
  readonly froude: readonly number[]
  /** Drag over the weight of the water the canoe body displaces below the waterline. */
  readonly dragOverWeight: readonly number[]
  readonly src: string
}

/**
 * The upright wave-making drag table of a canoe body: drag over the weight of the water it displaces below the
 * waterline of `flotation` (the surface at body z `z` + x tan(`trim`), trim positive bow down), at rising Froude numbers
 * on the waterline length there (the table's own thirteen unless a benchmark asks for others). The stations are bow
 * first, half outlines in the body frame; blades are not part of them. The bake cuts a ship's stations at her design
 * flotation and converts the table to ADR 0016's basis.
 */
export const waveDragTable = (
  stations: readonly HullStation[],
  flotation: WaveDragTable['flotation'],
  gravity: number,
  froudeNumbers: readonly number[] = FROUDE,
): CanoeWaveDrag => {
  const slope = tan(flotation.trim)
  const sheared = stations.map((station) => {
    const drop = flotation.z + station.x * slope
    return { x: station.x, outline: station.outline.map(([y, z]): [number, number] => [y, z - drop]) }
  })
  const sections = immersedSections(sheared, 0)
  const bowX = sections[0]?.x ?? 0
  const along = Float64Array.from(sections, (section) => bowX - section.x)
  const length = along[along.length - 1] ?? 0
  const outline = new Float64Array(2 * SECTION_NODES * sections.length)
  sections.forEach((section, n) => {
    outline.set(section.nodes, 2 * SECTION_NODES * n)
  })
  const stack: SliceStack = { length, along, nodes: SECTION_NODES, outline }

  // Both sides' area, by the trapezoid rule between sections as the slice interpolates them.
  let volume = 0
  for (let n = 1; n < sections.length; n += 1) {
    const a0 = 2 * halfArea(sections[n - 1]?.pieces ?? new Float64Array(0))
    const a1 = 2 * halfArea(sections[n]?.pieces ?? new Float64Array(0))
    volume += 0.5 * (a0 + a1) * ((along[n] ?? 0) - (along[n - 1] ?? 0))
  }

  // acosh of the largest secant, as FDLIBM's acosh takes it above 2.
  const largestT = log(LARGEST_SECANT + sqrt(LARGEST_SECANT * LARGEST_SECANT - 1))
  const phase = new Float64Array(2)
  const dragOverWeight = froudeNumbers.map((froude) => {
    const speed = froude * sqrt(gravity * length)
    const k0 = gravity / (speed * speed)
    const waves = leftWaves(marchSlice(stack, speed, gravity), gravity)
    const wanted = max(FEWEST_POINTS, ceil((k0 * length * LARGEST_SECANT * largestT) / PHASE_STEP))
    // An odd count, so the trapezoid rule's points fall symmetric about the middle as slice.py's did.
    const points = wanted % 2 === 0 ? wanted + 1 : wanted
    const dt = largestT / (points - 1)
    let sum = 0
    for (let i = 0; i < points; i += 1) {
      const lambda = cosh(i * dt)
      const kappa = k0 * lambda * lambda
      const amplitude =
        kappa * length <= SLICE_CUT ? waves(kappa) : thinAmplitudeSquared(sections, along, kappa, k0 * lambda, phase)
      const weight = i === 0 || i === points - 1 ? 0.5 * dt : dt
      sum += weight * lambda * lambda * amplitude
    }
    // R = (4 rho g^2 / (pi U^2)) sum, over the weight rho g V.
    return (4 * gravity * sum) / (PI * speed * speed * volume)
  })
  return { length, volume, froude: [...froudeNumbers], dragOverWeight, src: SOURCE }
}
