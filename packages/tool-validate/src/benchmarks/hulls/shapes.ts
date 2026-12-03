// The tank articles the hull benchmarks build in code (ADR 0016: exact geometry, not boats): the two sections the added
// mass solve is checked on, the free fins of Whicker and Fehlner (1958) and a full ship form of KVLCC2's proportions,
// each a contract hull block with the rigid body it is towed as. Body z 0 is each article's waterline, where its
// flotation is drawn and where the benchmarks tow it.

import type { HullBlock, HullStation, MassProperties } from '@luovi/core'
import { cos, HALF_PI, sin } from '@luovi/core/math'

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
