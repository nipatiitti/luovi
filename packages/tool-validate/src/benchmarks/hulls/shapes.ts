// Shapes the hull benchmarks build in code rather than read from a file: the two sections the added mass solve is
// checked on, the free fins of Whicker and Fehlner (1958) and a full ship form of KVLCC2's proportions.

import { cos, HALF_PI, PI, pow, sin } from '@luovi/core/math'
import type { HullLines, HullStation, SectionPoint } from '@luovi/sim-world'

/** Points along a curved outline; the hull law resamples every outline to its own count. */
const OUTLINE_POINTS = 24

/** No wave-making drag: these shapes are towed captive for their side force, or have no curve to give. */
const NO_WAVE_DRAG = (length: number): HullLines['waveDrag'] => ({
  length,
  froude: [0.05, 1],
  dragOverWeight: [0, 0],
  source: 'None: a benchmark shape with no wave-making curve.',
})

/** A prism of one section between two stations a length apart, its datum waterline through the section's middle. */
const prism = (outline: readonly SectionPoint[], length: number): HullLines => ({
  stations: [
    { x: length / 2, outline },
    { x: -length / 2, outline },
  ],
  blades: [],
  mass: 1,
  centreOfGravity: [0, 0],
  radiiOfGyration: { roll: 1, pitch: 1, yaw: 1 },
  waveDrag: NO_WAVE_DRAG(length),
})

/**
 * A vertical plate of draft T, a thousandth of it thick, reaching as far above the water as below so the table's middle
 * level is the waterline. Its sway added mass is (pi/2) T^2 per unit length and density.
 */
export const plate = (draft: number): HullLines =>
  prism(
    [
      [0, -draft],
      [0.001 * draft, -draft],
      [0.001 * draft, draft],
    ],
    1,
  )

/** A circle of radius R centred on the waterline: half immersed, its sway and heave added masses are (pi/2) R^2. */
export const circle = (radius: number): HullLines => {
  const outline: SectionPoint[] = []
  for (let k = 0; k <= 2 * OUTLINE_POINTS; k += 1) {
    const angle = -HALF_PI + (k / OUTLINE_POINTS) * HALF_PI
    outline.push([radius * cos(angle), radius * sin(angle)])
  }
  return prism(outline, 1)
}

/** m: the stub of canoe body a fin hangs from, small against the fin so the fin is all the side force. */
const STUB = 0.002

/** A canoe body too small to carry force, standing clear of the water so the fin's root is at the surface. */
const stub = (x: number, freeboard: number): HullStation => ({
  x,
  outline: [
    [0, -STUB],
    [STUB, -STUB],
    [STUB, freeboard],
  ],
})

/**
 * Taper (tip chord over root chord) and thickness (over the mean chord) of the Whicker and Fehlner (1958) fins. One
 * thickness serves the whole blade, so it is taken on the mean chord: taken on the root, as the first version did, the
 * tip was a third as thick as it was long.
 */
const FIN_TAPER = 0.45
const FIN_THICKNESS = 0.15
/**
 * The tip's edge radius over the fin's greatest thickness. Whicker and Fehlner's fins, whose numbers the benchmark
 * gates, had square tips; the first version gave none, and the law then rounds a blade's edge to its local half
 * thickness, a round tip by omission. Two percent is a square corner just broken, as a model is cut: the law's
 * sharpness, exp(-(r / span) / 0.1), is then 0.94 on the stubbiest fin and 0.97 and 0.98 on the others, where a zero
 * radius would be a knife edge no built fin has.
 */
const FIN_EDGE_RADIUS = 0.02

export interface Fin {
  readonly lines: HullLines
  /** m^2, planform area: semispan times mean chord. */
  readonly area: number
  /** m, the fin's depth below the water. */
  readonly span: number
}

/**
 * A free fin of Whicker and Fehlner (1958) hanging from the water surface, which mirrors it: taper 0.45, the quarter
 * chord line square to the flow, 15 percent of the mean chord thick, the tip square. `aspectRatio` is the effective
 * one, twice the geometric span over the mean chord. The body origin is the root's quarter chord.
 */
export const fin = (aspectRatio: number, meanChord: number): Fin => {
  const span = (aspectRatio * meanChord) / 2
  const root = (2 * meanChord) / (1 + FIN_TAPER)
  const tip = FIN_TAPER * root
  const quarter = 0.25 * root
  const leadingTip = quarter - 0.25 * tip
  const halfThickness = (FIN_THICKNESS / 2) * meanChord
  // Body x falls aft; the root runs from x = quarter at its leading edge to x = quarter - root at its trailing edge.
  const lowerEdge: [number, number][] = [
    [quarter, -STUB],
    [quarter - leadingTip, -span],
    [quarter - leadingTip - tip, -span],
    [quarter - root, -STUB],
  ]
  const stations: HullStation[] = []
  for (let k = 0; k <= OUTLINE_POINTS; k += 1) stations.push(stub(quarter - (k / OUTLINE_POINTS) * root, span))
  return {
    lines: {
      stations,
      blades: [{ name: 'fin', lowerEdge, halfThickness, edgeRadius: FIN_EDGE_RADIUS * 2 * halfThickness }],
      mass: 1,
      centreOfGravity: [0, 0],
      radiiOfGyration: { roll: 1, pitch: 1, yaw: 1 },
      waveDrag: NO_WAVE_DRAG(root),
    },
    area: span * meanChord,
    span,
  }
}

/** KVLCC2's main particulars (Yasukawa and Yoshimura 2015, table 1): m, and the block coefficient. */
export const KVLCC2 = { length: 320, beam: 58, draft: 20.8, block: 0.81 } as const

// Assumed, not KVLCC2's lines: each section a superellipse |y / b|^n + |z / d|^n = 1 below the waterline with vertical
// sides above it. Amidships n = 20 is a box with a small bilge radius (midship coefficient 0.996 against KVLCC2's
// 0.998); forward n falls to 2, an elliptic V bow without the bulb, and over the run it falls below 1, the hollow section
// of a deep thin sternpost with the waterline still wide above it, cut up to 0.55 of the draft at the after
// perpendicular. The ends' breadths and the parallel body's length are set so the block coefficient comes out at 0.817
// against 0.810 (the benchmark logs it).
const MIDSHIP_EXPONENT = 20
const BOW_EXPONENT = 2
const STERN_EXPONENT = 0.55
/** Shares of the length from the forward perpendicular: the entrance, then the parallel body, then the run. */
const ENTRANCE_END = 0.15
const RUN_START = 0.74
/** Waterline half breadths at the ends, over the midship half breadth. */
const BOW_BREADTH = 0.25
const STERN_BREADTH = 0.35
/** The stern's cut-up: the draft at the after perpendicular over the full draft. */
const STERN_DRAFT = 0.55
const SHIP_FREEBOARD = 10
const SHIP_STATIONS = 81

const superellipse = (halfBreadth: number, draft: number, exponent: number): SectionPoint[] => {
  const outline: SectionPoint[] = []
  for (let k = 0; k <= OUTLINE_POINTS; k += 1) {
    const t = (k / OUTLINE_POINTS) * HALF_PI
    // The parametric superellipse: y = b cos(t)^(2/n), z = -d sin(t)^(2/n) runs from the waterline to the keel.
    const y = halfBreadth * pow(cos(HALF_PI - t), 2 / exponent)
    const z = -draft * pow(sin(HALF_PI - t), 2 / exponent)
    outline.push([y, z])
  }
  outline.push([halfBreadth, SHIP_FREEBOARD])
  return outline
}

/** Smooth from 0 to 1 over [0, 1]. */
const ease = (s: number): number => 0.5 - 0.5 * cos(s * PI)

/** The KVLCC2-like bare hull; the body origin is midships on the waterline, where the moments are taken. */
export const kvlcc2Like = (): HullLines => {
  const { length, beam, draft, block } = KVLCC2
  const stations: HullStation[] = []
  for (let k = 0; k < SHIP_STATIONS; k += 1) {
    const xi = k / (SHIP_STATIONS - 1)
    let breadth = 1
    let exponent = MIDSHIP_EXPONENT
    let depth = 1
    if (xi < ENTRANCE_END) {
      const s = ease(xi / ENTRANCE_END)
      breadth = BOW_BREADTH + (1 - BOW_BREADTH) * s
      exponent = BOW_EXPONENT + (MIDSHIP_EXPONENT - BOW_EXPONENT) * s
    } else if (xi > RUN_START) {
      const s = ease((1 - xi) / (1 - RUN_START))
      breadth = STERN_BREADTH + (1 - STERN_BREADTH) * s
      exponent = STERN_EXPONENT + (MIDSHIP_EXPONENT - STERN_EXPONENT) * s
      depth = STERN_DRAFT + (1 - STERN_DRAFT) * s
    }
    stations.push({ x: length / 2 - xi * length, outline: superellipse((breadth * beam) / 2, depth * draft, exponent) })
  }
  return {
    stations,
    blades: [],
    mass: 1025 * block * length * beam * draft,
    centreOfGravity: [0, 0],
    radiiOfGyration: { roll: 0.4 * beam, pitch: 0.25 * length, yaw: 0.25 * length },
    waveDrag: NO_WAVE_DRAG(length),
  }
}
