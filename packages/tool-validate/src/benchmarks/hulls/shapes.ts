// The tank articles the hull benchmarks build in code (ADR 0016: exact geometry, not boats): the two sections the added
// mass solve is checked on, the free fins of Whicker and Fehlner (1958) and a full ship form of KVLCC2's proportions,
// each a contract hull block with the rigid body it is towed as. Body z 0 is each article's waterline, where its
// flotation is drawn and where the benchmarks tow it.

import type { HullBlock, HullStation, MassProperties } from '@luovi/core'
import { cos, HALF_PI, PI, pow, sin } from '@luovi/core/math'

/** A hull block and the rigid body it carries. */
export interface TankArticle {
  readonly block: HullBlock
  readonly load: MassProperties
}

/** Points along a curved outline; the hull law resamples every outline to its own count. */
const OUTLINE_POINTS = 24

/**
 * A wave drag table of zeros, drawn to float at body z 0, its source saying why it is zero for this article. The
 * flotation and the length still count: the law reads its design attitude and the friction's length from them.
 */
const zeroWaveDrag = (length: number, src: string): HullBlock['waveDrag'] => ({
  length,
  flotation: { z: 0, trim: 0 },
  froude: [0.05, 1],
  dragOverWeight: [0, 0],
  src,
})

/**
 * The design load a tank article's hull block names: none floats it, it is towed captive at its drawn waterline, so the
 * load condition is the tank's own word for that and the density only completes the record.
 */
const TOWED: HullBlock['designLoad'] = {
  loadCondition: 'towed',
  sailSets: [],
  density: { value: 1000, src: 'Estimate: the article is towed at its drawn waterline, body z 0, whatever it weighs' },
}

/** A unit mass at the origin with unit radii of gyration: a captive article's forces do not depend on it. */
const UNIT_LOAD: MassProperties = {
  mass: 1,
  centre: [0, 0, 0],
  inertia: { xx: 1, yy: 1, zz: 1, xy: 0, xz: 0, yz: 0 },
}

/** A prism of one section between two stations a length apart, its waterline through the section's middle. */
const prism = (outline: HullStation['outline'], length: number, top: number, waveSrc: string): TankArticle => ({
  block: {
    stations: [
      { x: length / 2, outline },
      { x: -length / 2, outline },
    ],
    blades: [],
    designLoad: TOWED,
    waveDrag: zeroWaveDrag(length, waveSrc),
    deckHeight: top,
  },
  load: UNIT_LOAD,
})

/**
 * A vertical plate of draft T, a thousandth of it thick, reaching as far above the water as below so the table's middle
 * level is the waterline. Its sway added mass is (pi/2) T^2 per unit length and density.
 */
export const plate = (draft: number): TankArticle =>
  prism(
    [
      [0, -draft],
      [0.001 * draft, -draft],
      [0.001 * draft, draft],
    ],
    1,
    draft,
    'Zero at every speed: a flat plate truly displaces nothing and makes no waves; its thousandth of its draft in thickness is there for the section solve alone.',
  )

/** A circle of radius R centred on the waterline: half immersed, its sway and heave added masses are (pi/2) R^2. */
export const circle = (radius: number): TankArticle => {
  const outline: [number, number][] = []
  for (let k = 0; k <= 2 * OUTLINE_POINTS; k += 1) {
    const angle = -HALF_PI + (k / OUTLINE_POINTS) * HALF_PI
    outline.push([radius * cos(angle), radius * sin(angle)])
  }
  return prism(
    outline,
    1,
    radius,
    'Not computed: this article is sampled for its sections, their added masses and immersed area alone, and no wave drag enters them.',
  )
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

export interface Fin extends TankArticle {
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
    block: {
      stations,
      blades: [{ id: 'fin', lowerEdge, halfThickness, edgeRadius: FIN_EDGE_RADIUS * 2 * halfThickness }],
      designLoad: TOWED,
      waveDrag: zeroWaveDrag(
        root,
        "Zero at every speed: the table is the canoe body's alone (ADR 0016), and this article's canoe body is a stub 4 mm wide and 2 mm deep that truly displaces nothing and makes no waves. The fin's own waves are outside the table, as every blade's are.",
      ),
      deckHeight: span,
    },
    load: UNIT_LOAD,
    area: span * meanChord,
    span,
  }
}

/** KVLCC2's main particulars (Yasukawa and Yoshimura 2015, table 1): m, and the block coefficient. */
export const KVLCC2 = { length: 320, beam: 58, draft: 20.8, block: 0.81 } as const

// Assumed, not KVLCC2's lines: each section a superellipse |y / b|^n + |z / d|^n = 1 below the waterline with vertical
// sides above it. Amidships n = 20 is a box with a small bilge radius (midship coefficient 0.996 against KVLCC2's
// 0.998); forward n falls to 2, an elliptic V bow without the bulb. The run follows the body plan and profile of
// Yasukawa and Yoshimura 2015, fig. 4, read off the printed grid: the keel stays on the base line to about 0.957 of the
// length from the forward perpendicular, 14 m before the after perpendicular, and cuts up from there to the counter,
// whose section at the after perpendicular reaches down to 0.18 of the draft; the waterline half breadth is 0.97 of the
// midship's at station 2 (0.8 of the length), 0.67 at station 1 (0.9), 0.5 at station 1/2 and 0.31 at the after
// perpendicular; the sections go from a box at the end of the parallel body to a round V by station 2 (n about 2.2,
// read at mid draft) and over the last tenth to the wineglass, narrow at the keel with the waterline wide above it (n
// about 0.65 at station 1/2: 2 to 6 m of half breadth below mid draft against 13 to 16 m at the waterline). Between the
// stations read, each is linear in the length. The block coefficient comes out at 0.81 against 0.810 (the benchmark logs
// it).
const MIDSHIP_EXPONENT = 20
const BOW_EXPONENT = 2
/** Shares of the length from the forward perpendicular: the entrance, then the parallel body, then the run. */
const ENTRANCE_END = 0.15
/** Waterline half breadth at the forward perpendicular, over the midship half breadth. */
const BOW_BREADTH = 0.25
/** The run as read from fig. 4: share of the length, then waterline half breadth over the midship's, then exponent. */
const RUN: readonly (readonly [number, number, number])[] = [
  [0.65, 1, MIDSHIP_EXPONENT],
  [0.7, 1, 5],
  [0.8, 0.97, 2.2],
  [0.9, 0.67, 2],
  [0.95, 0.5, 0.65],
  [1, 0.31, 0.65],
]
/** Where the keel leaves the base line, and the counter's draft at the after perpendicular over the full draft. */
const CUT_UP = 0.957
const STERN_DRAFT = 0.18
const SHIP_FREEBOARD = 10
const SHIP_STATIONS = 81

const superellipse = (halfBreadth: number, draft: number, exponent: number): HullStation['outline'] => {
  const outline: [number, number][] = []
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

/** The run's waterline half breadth and exponent at xi, linear between the stations read. */
const runAt = (xi: number): readonly [number, number] => {
  for (let k = 1; k < RUN.length; k += 1) {
    const [x0, b0, n0] = RUN[k - 1] ?? [0, 1, MIDSHIP_EXPONENT]
    const [x1, b1, n1] = RUN[k] ?? [1, 1, MIDSHIP_EXPONENT]
    if (xi <= x1) {
      const t = (xi - x0) / (x1 - x0)
      return [b0 + (b1 - b0) * t, n0 + (n1 - n0) * t]
    }
  }
  return [1, MIDSHIP_EXPONENT]
}

/**
 * The KVLCC2-like bare hull, loaded to its block coefficient's displacement with radii of gyration of 0.4 of the beam
 * and a quarter of the length; the body origin is midships on the waterline, where the moments are taken.
 */
export const kvlcc2Like = (): TankArticle => {
  const { length, beam, draft, block: blockCoefficient } = KVLCC2
  const runStart = RUN[0]?.[0] ?? 1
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
    } else if (xi > runStart) {
      ;[breadth, exponent] = runAt(xi)
      if (xi > CUT_UP) depth = STERN_DRAFT + (1 - STERN_DRAFT) * ease((1 - xi) / (1 - CUT_UP))
    }
    stations.push({ x: length / 2 - xi * length, outline: superellipse((breadth * beam) / 2, depth * draft, exponent) })
  }
  const mass = 1025 * blockCoefficient * length * beam * draft
  const roll = 0.4 * beam
  const pitch = 0.25 * length
  return {
    block: {
      stations,
      blades: [],
      designLoad: TOWED,
      waveDrag: zeroWaveDrag(
        length,
        "Not computed: this article is towed captive upright and only its side force and yaw moment are read. Wave drag enters neither: the yaw moment takes it only through the immersed volume's lateral centre, which an upright symmetric hull holds on the centreplane.",
      ),
      deckHeight: SHIP_FREEBOARD,
    },
    load: {
      mass,
      centre: [0, 0, 0],
      inertia: { xx: mass * roll * roll, yy: mass * pitch * pitch, zz: mass * pitch * pitch, xy: 0, xz: 0, yz: 0 },
    },
  }
}
