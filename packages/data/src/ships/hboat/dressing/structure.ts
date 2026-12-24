import type { DressingInput } from '@luovi/core'
import { offsets } from '../authored/hull.ts'
import { aftEyeBolt, forwardEyeBolt, RUDDER_STOCK_FOOT, RUDDER_STOCK_HEAD, TILLER_HEEL } from '../authored/mass.ts'
import { rig } from '../authored/rig.ts'

// The H-boat's structure beyond her hull: deck, cabin trunk, cockpit, hatches, trim and tiller, as class plan A.2.1 draws
// her, with the cabin and coaming sections of A.1.2 where the two disagree.
//
// The companionway is shut and the interior is not drawn: every opening into the cabin is a recess with a dark floor.
// Once the sea is kept out of the hull the same outlines are cut through.

type Part = DressingInput['structure'][number]
type Loft = Extract<Part, { op: 'loft' }>
type Section = Loft['sections'][number]
type StripPoint = Extract<Section, { strips: unknown }>['strips'][string][number]
type Pair = [number, number]
interface Corner {
  at: Pair
  radius: number
}

const byEye = 'Estimate: by eye'

const corner = (a: number, b: number, radius: number): Corner => ({ at: [a, b], radius })
/** A closed outline whose corners share one radius. */
const polygon = (radius: number, points: readonly Pair[]): Corner[] => points.map(([a, b]) => corner(a, b, radius))
const box = (a0: number, b0: number, a1: number, b1: number, radius: number): Corner[] =>
  polygon(radius, [
    [a0, b0],
    [a1, b0],
    [a1, b1],
    [a0, b1],
  ])
const circle = (a: number, b: number, radius: number): Corner[] =>
  box(a - radius, b - radius, a + radius, b + radius, radius)
const onDeck = (y: number, fillet: number): Extract<StripPoint, { landsOn: string }> => ({ y, landsOn: 'deck', fillet })
const mix = (a: Pair, b: Pair, t: number): Pair => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
/** The unit vector from a to b, and how far apart they are. */
const toward = (a: Pair, b: Pair): { unit: Pair; length: number } => {
  const [u, v] = [b[0] - a[0], b[1] - a[1]]
  const length = Math.sqrt(u * u + v * v)
  return { unit: [u / length, v / length], length }
}

/** x of a station of the lines plan. */
const station = (n: number): number => ((n - offsets.stations.origin) * offsets.stations.spacing) / 1000

/** A hull node of a sail set as numbers, for the outlines that are worked out from it rather than placed on it. */
const sailNode = (set: string, id: string): readonly [number, number, number] => {
  const node = rig.sailSets[set]?.nodes.find((candidate) => candidate.id === id)
  if (node?.kind !== 'hull') throw new Error(`Expected ${id} among the hull nodes of the sail set ${set}`)
  return node.position
}

/** Height at `at` of the smooth curve through `points`: the parabola through the three about it. */
const heightAt = (points: readonly Pair[], at: number): number => {
  const next = points.findIndex(([p]) => p > at)
  const first = next < 0 ? points.length - 3 : Math.max(0, Math.min(points.length - 3, next - 1))
  const three = points.slice(first, first + 3)
  return three.reduce(
    (sum, [p, height]) => sum + three.reduce((term, [q]) => (q === p ? term : (term * (at - q)) / (p - q)), height),
    0,
  )
}

// Figures on which two or more parts meet.
/** x of the foot of the cabin front, where the trunk ends: A.2.1. */
const CABIN_FRONT_FOOT = 1.895
/** z of the seats: A.1.2, "480 to CWL". */
const SEAT = 0.48
/** Half the length of the mainsheet track and of the beam under it: A.2.1 plan. */
const TRACK_REACH = 0.65
/** z of the upstand of the companionway's sill: A.2.1. */
const SILL_TOP = 0.432
/** How far the washboards stand below that upstand, outside it: A.3.4. */
const SILL_UPSTAND = 0.008
/** z of the joint between the two washboards (Estimate: by eye). */
const BOARD_JOINT = 0.757
/** z of the head of the companionway's posts and boards (Derived: just under the roof beside the hatch). */
const BOARD_TOP = 1.035
/** Half the companionway between its posts: A.3.4, "270". */
const DOORWAY = 0.27
/** The handrail's ends and its distance out (A.2.1 plan), and the length of its feet (Estimate: by eye). */
const HANDRAIL = { aft: -0.42, forward: 0.385, y: 0.515, footLength: 0.05 }
/** Each painted mark beside the mast, fore and aft and athwart: A.2.1 and CR2022 3.5.2.3. */
const MARK = { long: 0.02, broad: 0.05 }
/** The dark seam round a closed lid (Estimate: by eye). */
const SEAM = 0.004
/** z of the trunk's crown at its aft end: A.3.4 station 4, measured. */
const CROWN = 1.06

/** A wall as the line that trims the lofts on both sides of it: [x, z] at its bend and at its head, upright below. */
type Wall = [Pair, Pair]
/** A.2.1, the bend measured and "10 degrees" printed. */
const CABIN_WALL: Wall = [
  [-0.79, 0.41],
  [-0.79 + (CROWN - 0.41) * 0.1763, CROWN],
]
/** A.2.1, measured: 30 aft in the 125 from the bend to the edge of the deck. */
const COCKPIT_WALL: Wall = [
  [-2.545, 0.58],
  [-2.5748, 0.704],
]
const wallX = ([bend, head]: Wall, z: number): number =>
  bend[0] + ((head[0] - bend[0]) * Math.max(0, z - bend[1])) / (head[1] - bend[1])

/** The trunk's roof from the crown to the shoulder's sharp corner, by station of the lines plan. */
const ROOF_4: Pair[] = [
  [0, CROWN],
  [0.265, 1.049],
  [0.454, 1.022],
  [0.59, 0.973],
  [0.696, 0.924],
]
const ROOF_5: Pair[] = [
  [0, 1.059],
  [0.261, 1.0495],
  [0.447, 1.023],
  [0.581, 0.981],
  [0.679, 0.933],
]
const ROOF_6_5: Pair[] = [
  [0, 1.036],
  [0.212, 1.023],
  [0.363, 0.997],
  [0.474, 0.959],
  [0.546, 0.926],
]
const TRUNK_FOOT_4 = 0.757
/** The radius of the trunk's shoulder abaft the brow. */
const SHOULDER = 0.15

/** Height of the roof between stations 4 and 6 1/2. */
const roofAt = (x: number, y: number): number =>
  heightAt(
    [
      [station(4), heightAt(ROOF_4, y)],
      [station(5), heightAt(ROOF_5, y)],
      [station(6.5), heightAt(ROOF_6_5, y)],
    ],
    x,
  )

/** The trunk's section at station 4 from crown to foot, its shoulder rounded, for the edge of the wall that closes it. */
const trunkTrace = ((): Pair[] => {
  const [before, sharp] = ROOF_4.slice(-2)
  if (before === undefined || sharp === undefined) throw new Error('Expected a roof of two points or more')
  // The height is that of the deck at the foot (Derived from the printed heights and the camber).
  const foot: Pair = [TRUNK_FOOT_4, 0.638]
  const back = toward(sharp, before).unit
  const down = toward(sharp, foot).unit
  const cosine = back[0] * down[0] + back[1] * down[1]
  const reach = SHOULDER * Math.sqrt((1 + cosine) / (1 - cosine))
  const inward = toward([0, 0], [back[0] + down[0], back[1] + down[1]]).unit
  const away = SHOULDER / Math.sqrt((1 - cosine) / 2)
  const centre: Pair = [sharp[0] + inward[0] * away, sharp[1] + inward[1] * away]
  const start: Pair = [sharp[0] + back[0] * reach, sharp[1] + back[1] * reach]
  const end: Pair = [sharp[0] + down[0] * reach, sharp[1] + down[1] * reach]
  const arc = [0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].map((t): Pair => {
    const out = toward(centre, mix(start, end, t)).unit
    return [centre[0] + out[0] * SHOULDER, centre[1] + out[1] * SHOULDER]
  })
  const roof = [0, 0.06, 0.12, 0.18, 0.24, 0.3, 0.36, 0.42, 0.48, 0.54, 0.59].map((y): Pair => [y, heightAt(ROOF_4, y)])
  return [...roof, ...arc, foot]
})()

/** The point of that outline at height z. */
const trunkEdge = (z: number): Pair => {
  const below = trunkTrace.findIndex((point) => point[1] <= z)
  const [a, b] = [trunkTrace[Math.max(0, below - 1)], trunkTrace[below]]
  if (a === undefined || b === undefined) throw new Error('Expected a height between the foot and the crown')
  return a[1] === b[1] ? b : mix(a, b, (a[1] - z) / (a[1] - b[1]))
}

/** One section of the trunk: the roof, and the straight side down to the deck. */
const trunkSection = (x: number, foot: number, roof: Pair[]): { x: number; strips: Record<string, StripPoint[]> } => ({
  x,
  strips: { roof, side: [onDeck(foot, 0.05)] },
})

// Where the coamings run into the raised aft deck both lofts take these two sections, one on either side of the wall
// between them, so that top, edge and foot carry on through it.
const quarterAft = { x: -2.58, foot: 0.638, edge: 0.604, top: 0.6935, crown: 0.704 }
const quarterForward = { x: -2.54, foot: 0.652, edge: 0.616, top: 0.6946, crown: 0.7055 }
/** The radius along the edge of the coamings and, where the two meet, of the raised aft deck. */
const COAMING_EDGE = 0.012

// The lines of the well, which the plans rule straight between three readings (A.2.1; A.1.2 prints 330 +/- 20 at station
// 3): half-breadth at the seat, half-breadth of the flat of the sole, height of the sole.
const WELL_AFT = { x: COCKPIT_WALL[0][0], edge: 0.25, flat: 0.23, sole: 0.14 }
const WELL_GUTTER = { x: -1.53, edge: 0.33, flat: 0.25, sole: 0.09 }
const WELL_FORWARD = { x: CABIN_WALL[0][0], edge: 0.345, flat: 0.245, sole: 0.1 }
/** Height of the chamfer along the sole: A.3.4 station 2, "50". Its breadth is what the two half-breadths leave. */
const CHAMFER = 0.05

const wellAt = (x: number): { edge: number; flat: number; sole: number } => {
  const [a, b] = x < WELL_GUTTER.x ? [WELL_AFT, WELL_GUTTER] : [WELL_GUTTER, WELL_FORWARD]
  const t = (x - a.x) / (b.x - a.x)
  return {
    edge: a.edge + t * (b.edge - a.edge),
    flat: a.flat + t * (b.flat - a.flat),
    sole: a.sole + t * (b.sole - a.sole),
  }
}

/** The cockpit's corners across, with `edge` for the two along the top of the coaming. */
const cockpitCorners = (edge: number): number[] => [0.02, 0.02, 0.02, 0.05, edge, edge]

interface Coaming {
  x: number
  foot: number
  outer: number
  inner: number
  seatBack: number
  top: number
  edge?: number
}

/** One section of the cockpit: the coaming's readings at this x with the well's straight lines. */
const cockpitSection = ({ x, foot, outer, inner, seatBack, top, edge }: Coaming): Section => {
  const well = wellAt(x)
  return {
    x,
    ...(edge === undefined ? {} : { corners: cockpitCorners(edge) }),
    strips: {
      sole: [
        [0, well.sole],
        [well.flat, well.sole],
      ],
      chamfer: [[well.edge, well.sole + CHAMFER]],
      wellSide: [[well.edge, SEAT]],
      seat: [[seatBack, SEAT]],
      inner: [[inner, top]],
      top: [[outer, top]],
      outer: [onDeck(foot, 0.05)],
    },
  }
}

/** A rounded bar `width` broad laid along the line from a to b in plan and `past` both ends. */
const barAlong = (a: readonly number[], b: readonly number[], past: Pair, width: number, radius: number): Corner[] => {
  const [ax = 0, ay = 0] = a
  const [bx = 0, by = 0] = b
  const { unit, length } = toward([ax, ay], [bx, by])
  const at = (along: number, across: number): Pair => [
    ax + unit[0] * along - unit[1] * across,
    ay + unit[1] * along + unit[0] * across,
  ]
  const [from, to, half] = [-past[0], length + past[1], width / 2]
  return polygon(radius, [at(from, -half), at(to, -half), at(to, half), at(from, half)])
}

// Shares of the half-breadth, and of the fall from crown to sheer: their powers of 2.3.
const CAMBER: Pair[] = [
  [0.15, 0.0127],
  [0.3, 0.0627],
  [0.45, 0.1594],
  [0.6, 0.3089],
  [0.75, 0.516],
  [0.9, 0.7848],
]

const jibTrack = { aft: sailNode('jib', 'jibTrackAftPort'), forward: sailNode('jib', 'jibTrackForePort') }
const spinnakerBlock = sailNode('spinnaker', 'spinnakerBlockPort')
const WINCH = { x: -1.53, y: 0.78, top: 0.74 }

/**
 * The spray ledge's two edges in plan, [y, x] from the roof out (A.2.1, measured). Its two parts overlap where the
 * shoulder leans 45 degrees, at y 0.673: there a step up and a step out stand equally proud, and past it on either side
 * each part dips under the other.
 */
const LEDGE = {
  forward: [
    [0.498, -0.39],
    [0.561, -0.429],
    [0.675, -0.532],
    [0.724, -0.607],
    [0.764, -0.682],
  ],
  aft: [
    [0.525, -0.46],
    [0.612, -0.516],
    [0.675, -0.575],
    [0.719, -0.642],
    [0.76, -0.77],
  ],
  proud: 0.015,
  top: { y: 0.682, between: [0.65, 0.61, 0.56] },
  side: { head: 0.934, between: [0.89, 0.85, 0.8, 0.73], foot: 0.67 },
} satisfies Record<string, unknown> & { forward: Pair[]; aft: Pair[] }
/** x of an edge of the ledge out at y. */
const ledgeX = (edge: readonly Pair[], y: number): number => heightAt(edge, y)
/** [x, z] of an edge of the ledge at height z on the trunk's side. */
const ledgeOnSide = (edge: readonly Pair[], z: number): Pair => [heightAt(edge, trunkEdge(z)[0]), z]

const deckAndTrunk: Part[] = [
  {
    id: 'deck',
    op: 'loft',
    mirror: true,
    // Every part that lands on the deck takes its height from here. Its edge is the sheer and its ends are those of the
    // deck's centreline, at the transom's top and the stem head.
    strips: ['camber'],
    ends: { aft: 'open', forward: 'open' },
    sections: [-3.925, 4.16].map((x) => ({
      x,
      strips: {
        camber: [{ on: 'hull.deckCentreline' }, ...CAMBER.map((share) => ({ between: share })), { on: 'hull.sheer' }],
      },
    })),
    finish: 'gelcoatWhite',
    src: {
      'sections.0.x': "authored/hull.ts, the transom's top",
      'sections.1.x': 'authored/hull.ts, the stem head',
      '*': 'A.1.2, the camber measured at stations 5 and 7 within 4 mm: a power of 2.3; Estimate: carried on forward of station 7 and abaft station 4',
    },
  },
  ...(
    [
      ['cabinHole', 'cabinTrunk'],
      ['cockpitHole', 'cockpit'],
      ['aftDeckHole', 'aftDeckRaised'],
    ] as const
  ).map(([id, footprintOf]): Part => ({
    id,
    op: 'opening',
    on: 'deck',
    outline: { footprintOf, on: 'deck' },
    cut: 'through',
    src: {},
  })),
  {
    id: 'deckStripForward',
    op: 'extrude',
    on: 'deck',
    // From just clear of the hole for the trunk.
    outline: {
      from: 'above',
      points: polygon(0.004, [
        [CABIN_FRONT_FOOT + 0.003, -0.065],
        [3.97, -0.035],
        [3.97, 0.035],
        [CABIN_FRONT_FOOT + 0.003, 0.065],
      ]),
    },
    thickness: 0.01,
    edgeRadius: 0.005,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.2.1, "65" at the cabin front and "35" at the bow, printed; its forward end measured',
      thickness: 'A.1.2 detail, "10" printed',
      '*': byEye,
    },
  },
  {
    id: 'deckStripAft',
    op: 'extrude',
    on: 'deck',
    // From under the rim of the transom to the foot of the raised aft deck, clear of the hole for it.
    outline: { from: 'above', points: box(-3.9, -0.04, -3.465, 0.04, 0.004) },
    thickness: 0.01,
    edgeRadius: 0.005,
    finish: 'gelcoatWhite',
    src: { outline: 'A.2.1, "40" printed', thickness: 'A.1.2 detail, "10" printed', '*': byEye },
  },
  {
    id: 'bowCap',
    op: 'extrude',
    on: 'deck',
    outline: {
      from: 'above',
      points: polygon(0.01, [
        [4.01, -0.06],
        [4.13, -0.013],
        [4.13, 0.013],
        [4.01, 0.06],
      ]),
    },
    // Level while the deck under it rises: the two toe rails join in it.
    top: 0.843,
    draft: 0.2,
    edgeRadius: 0.004,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.2.1 profile, the step from x 4.00 to 4.02 measured; the sides Estimate: over the toe rails',
      top: "Derived: the deck's centreline at x 4.01 and the 21 mm step of A.2.1, measured +/- 0.003",
      '*': byEye,
    },
  },
  {
    id: 'toeRail',
    op: 'sweep',
    mirror: true,
    path: {
      along: 'hull.sheer',
      from: -3.925,
      // Into the bow cap, as far as the two rails keep clear of each other.
      to: 4.1,
      // Scuppers, open to the deck.
      gaps: [-1.34, -0.69, -0.03].map((x): Pair => [x - 0.015, x + 0.015]),
    },
    profile: {
      // The feet at the height of the sheer, a little under the cambered deck.
      points: [corner(0.004, 0, 0), corner(0.006, 0.021, 0.003), corner(0.021, 0.021, 0.003), corner(0.027, 0, 0)],
    },
    ends: { start: 'open', end: { capped: 0.003 } },
    finish: 'gelcoatWhite',
    src: {
      profile:
        'A.1.2 detail, printed: 4 of ledge, 20 to 22 high outside, 15 on top, 15 high inside; the radii Estimate: by eye. The 12 radius below the ledge is the edge of the hull and not of this part',
      'path.gaps':
        'A.2.1 plan, measured +/- 0.015: the forward two on each side are the "4 scuppers compulsory", the aft one is drawn',
      '*': byEye,
    },
  },
  {
    id: 'transomRim',
    op: 'sweep',
    mirror: true,
    // From the centreline out, so that the profile's first coordinate runs forward.
    path: { along: { endOf: 'deck', end: 'aft' } },
    profile: {
      points: [corner(0, 0, 0), corner(0.002, 0.021, 0.003), corner(0.042, 0.021, 0.003), corner(0.048, -0.002, 0)],
    },
    ends: { start: 'open', end: 'open' },
    finish: 'gelcoatWhite',
    src: {
      profile:
        "A.1.2 detail, 40 wide on top, printed; Derived: the height is the toe rail's; the radii Estimate: by eye",
      '*': byEye,
    },
  },
  {
    id: 'cabinTrunk',
    op: 'loft',
    mirror: true,
    // Every roof ends at the shoulder's sharp corner, the roof carried on until it meets the straight side.
    strips: ['roof', 'side'],
    corners: [SHOULDER],
    faces: {
      cabinTop: { strip: 'roof', to: 'brow' },
      cabinFront: { strip: 'roof', from: 'brow' },
      cabinSide: { strip: 'side' },
    },
    ends: { aft: { trimmed: CABIN_WALL }, forward: 'vanishing' },
    sections: [
      trunkSection(-0.8, TRUNK_FOOT_4, ROOF_4),
      trunkSection(station(4), TRUNK_FOOT_4, ROOF_4),
      trunkSection(station(5), 0.745, ROOF_5),
      trunkSection(station(6.5), 0.608, ROOF_6_5),
      trunkSection(station(7), 0.495, [
        [0, 1.011],
        [0.173, 1.001],
        [0.297, 0.981],
        [0.386, 0.951],
        [0.437, 0.925],
      ]),
      {
        ...trunkSection(1.392, 0.452, [
          [0, 0.999],
          [0.158, 0.99],
          [0.271, 0.97],
          [0.353, 0.94],
          [0.398, 0.916],
        ]),
        id: 'brow',
        crease: 0.03,
        corners: [0.12],
      },
      {
        ...trunkSection(1.6, 0.387, [
          [0, 0.889],
          [0.14, 0.885],
          [0.24, 0.875],
          [0.31, 0.86],
          [0.352, 0.846],
        ]),
        corners: [0.08],
      },
      {
        ...trunkSection(1.8, 0.31, [
          [0, 0.784],
          [0.11, 0.782],
          [0.19, 0.775],
          [0.25, 0.764],
          [0.302, 0.75],
        ]),
        corners: [0.02],
      },
      { x: CABIN_FRONT_FOOT, foot: onDeck(0.27, 0.05) },
    ],
    finish: 'gelcoatWhite',
    src: {
      'sections.0': 'Derived: the section of station 4 carried on aft to the wall',
      'sections.1': 'A.3.4 station 4, measured +/- 0.012; the crown carried on over the slot of the hatch',
      'sections.2': 'A.1.2 station 5, foot 745 printed, the rest measured +/- 0.005',
      'sections.3':
        'Derived: the middle of A.1.2 interpolated and A.3.4 station 6 1/2, which disagree by up to 0.03 at the shoulder',
      'sections.4': 'A.1.2 station 7, foot 495 printed, the rest measured +/- 0.005, the shoulder +/- 0.010',
      'sections.5': 'A.2.1, x, foot and crown measured +/- 0.012; the rest and the crease Estimate: by eye',
      'sections.6': 'A.2.1, foot and crown measured +/- 0.015; the rest Estimate: by eye',
      'sections.7': 'A.2.1, foot and crown measured +/- 0.015; the rest Estimate: by eye',
      'sections.8': 'A.2.1, measured +/- 0.03',
      corners: 'A.1.2, measured at stations 5 and 7 (0.15 to 0.22 fits at 7); forward of the brow Estimate: by eye',
      '*': 'A.2.1, the wall at the aft end; the names and the fillets of the deck A.1.2, "R max 50" printed',
    },
  },
  {
    id: 'cabinAftFace',
    op: 'loft',
    mirror: true,
    // Level lines, each at the wall's x for its height. Under the coaming's head the edge lies inside the coaming and
    // below the seat; over it, on the rounded outline of the trunk. The last section is the end of the roof itself.
    strips: ['wall'],
    ends: { aft: 'open', forward: 'open' },
    sections: [
      {
        x: CABIN_WALL[0][0],
        crease: 0.01,
        strips: {
          wall: [
            [0, 0.095],
            [0.706, 0.095],
          ],
        },
      },
      {
        x: CABIN_WALL[0][0],
        crease: 0.01,
        strips: {
          wall: [
            [0, CABIN_WALL[0][1]],
            [0.706, CABIN_WALL[0][1]],
          ],
        },
      },
      {
        x: wallX(CABIN_WALL, 0.8),
        strips: {
          wall: [
            [0, 0.8],
            [0.706, 0.8],
          ],
        },
      },
      ...[0.88, 0.9, 0.92, 0.94, 0.96, 0.98, 1, 1.015, 1.03, 1.04].map((z): Section => ({
        x: wallX(CABIN_WALL, z),
        strips: { wall: [[0, z], trunkEdge(z)] },
      })),
      { x: CABIN_WALL[1][0], strips: { wall: [...trunkTrace.filter((point) => point[1] > 1.045), trunkEdge(1.045)] } },
    ],
    thickness: 0.012,
    finish: 'gelcoatWhite',
    src: {
      sections:
        'A.2.1, the bend measured and "10 degrees" printed; Derived: the edge is the rounded section of the trunk at each height, and under z 0.88 lies out of sight in the coaming',
      thickness: 'A.3.4, "bulkhead of GRP or 12 mm ply"',
      '*': byEye,
    },
  },
  {
    id: 'sprayLedge',
    op: 'extrude',
    mirror: true,
    // In from the shoulder to the hatch runner. The rest, down the trunk's side, is a part of its own: a step drawn from
    // above would shear on so steep a face.
    on: 'cabinTop',
    outline: {
      from: 'above',
      points: [
        corner(ledgeX(LEDGE.forward, LEDGE.top.y), LEDGE.top.y, 0.003),
        ...LEDGE.top.between.map((y): Pair => [ledgeX(LEDGE.forward, y), y]),
        [-0.39, 0.498],
        corner(-0.35, 0.33, 0.01),
        corner(-0.48, 0.33, 0.01),
        [-0.48, 0.44],
        [-0.462, 0.51],
        ...LEDGE.top.between.map((y): Pair => [ledgeX(LEDGE.aft, y), y]).reverse(),
        corner(ledgeX(LEDGE.aft, LEDGE.top.y), LEDGE.top.y, 0.003),
      ],
    },
    thickness: LEDGE.proud,
    edgeRadius: 0.004,
    finish: 'gelcoatWhite',
    src: {
      outline:
        'A.2.1 plan, both edges measured from the side light to the handrail, +/- 0.015; its widening under the cleat Estimate: by eye',
      thickness: 'Estimate: by eye, 0.015 +/- 0.010; the plan draws two lines and no relief',
      '*': byEye,
    },
  },
  {
    id: 'sprayLedgeSide',
    op: 'extrude',
    mirror: true,
    on: 'cabinTrunk',
    outline: {
      from: 'port',
      points: [
        corner(...ledgeOnSide(LEDGE.forward, LEDGE.side.head), 0.003),
        ...LEDGE.side.between.map((z) => ledgeOnSide(LEDGE.forward, z)),
        corner(...ledgeOnSide(LEDGE.forward, LEDGE.side.foot), 0.003),
        corner(...ledgeOnSide(LEDGE.aft, LEDGE.side.foot), 0.003),
        ...LEDGE.side.between.map((z) => ledgeOnSide(LEDGE.aft, z)).reverse(),
        corner(...ledgeOnSide(LEDGE.aft, LEDGE.side.head), 0.003),
      ],
    },
    thickness: LEDGE.proud,
    edgeRadius: 0.004,
    finish: 'gelcoatWhite',
    src: { outline: "Derived: the plan's edges of the ledge on the trunk's section at station 4", '*': byEye },
  },
  {
    id: 'mastPlinth',
    op: 'extrude',
    on: 'cabinTop',
    outline: { from: 'above', points: box(0.89, -0.06, 1.09, 0.06, 0.02) },
    // Under the mast's step plate, 6 mm thick.
    top: { node: 'mastHeel', axis: 'z', plus: -0.006 },
    edgeRadius: 0.004,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.2.1 (length) and A.3.4 (breadth), measured',
      top: 'Derived: the reference surface of A.4.1, "1050 +/- 10", less the plate',
      '*': byEye,
    },
  },
  {
    id: 'chainplatePlinth',
    op: 'extrude',
    mirror: true,
    on: 'deck',
    // Laid along the line through its two eye bolts and out into the foot of the toe rail.
    outline: { from: 'above', points: barAlong(aftEyeBolt(1), forwardEyeBolt(1), [0.038, 0.071], 0.075, 0.012) },
    thickness: 0.025,
    draft: 0.25,
    edgeRadius: 0.005,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.3.4, "Example of shroud attachment", the breadth measured; A.2.1, the length measured',
      thickness: 'A.3.4, measured',
      '*': byEye,
    },
  },
  {
    id: 'jibTrackPlinth',
    op: 'extrude',
    mirror: true,
    on: 'deck',
    // The rig places the track; the rib runs on past each end of the car's travel.
    outline: { from: 'above', points: barAlong(jibTrack.aft, jibTrack.forward, [0.07, 0.07], 0.035, 0.003) },
    thickness: 0.006,
    edgeRadius: 0.003,
    finish: 'gelcoatWhite',
    src: {
      outline:
        "The rig, and A.3.4, the jib sheeting detail, the breadth measured; Derived: a 0.40 m track over the rig's 0.30 m of travel, and 20 at each end",
      '*': 'Estimate: by eye on the same detail',
    },
  },
  {
    id: 'spinnakerBlockPlinth',
    op: 'extrude',
    mirror: true,
    on: 'deck',
    // Round, and cut off under the toe rail, short of the edge of the deck.
    outline: {
      from: 'above',
      points: box(
        spinnakerBlock[0] - 0.055,
        spinnakerBlock[1] - 0.055,
        spinnakerBlock[0] + 0.055,
        spinnakerBlock[1] + 0.024,
        0.036,
      ),
    },
    thickness: 0.02,
    edgeRadius: 0.005,
    finish: 'gelcoatWhite',
    src: {
      outline:
        'A.2.1, 0.055 of radius about the node of the rig, measured; the outer side Estimate: under the toe rail',
      thickness: 'Derived: just under the top of the toe rail it runs into, A.1.2',
      '*': byEye,
    },
  },
  {
    id: 'winchPillar',
    op: 'extrude',
    mirror: true,
    // From under the side deck up through the outer face of the coaming, whose hole leaves no deck to stand on.
    on: { plane: 0.59 },
    outline: { from: 'above', points: box(WINCH.x - 0.045, 0.752, WINCH.x + 0.045, 0.842, 0.04) },
    top: 0.72,
    edgeRadius: 0.004,
    finish: 'gelcoatWhite',
    src: {
      '*': 'A.2.1 profile and A.3.4 station 4 view, measured, 0.09 wide at its foot; the outer edge Estimate: by eye',
    },
  },
  {
    id: 'winchPedestal',
    op: 'revolve',
    mirror: true,
    // The round base of the winch, flaring out of the pillar. Under z 0.67 it stays behind the coaming's inner face,
    // where the sheet's cleat needs a flat to stand on.
    axis: { point: [WINCH.x, WINCH.y, WINCH.top], direction: [0, 0, 1] },
    profile: [[0, 0], corner(0.065, 0, 0.006), corner(0.065, -0.02, 0.012), corner(0.036, -0.07, 0)],
    finish: 'gelcoatWhite',
    src: {
      axis: 'A.2.1 and A.3.4, measured',
      profile: 'A.2.1, 0.127 across, measured; 0.13 here for the base of the winch; the flare Estimate: by eye',
    },
  },
]

const cockpitAndAftDeck: Part[] = [
  {
    id: 'cockpit',
    op: 'loft',
    mirror: true,
    // Sole, well, seats and coamings are one moulding and one loft, so none of them has to be fitted to its neighbour.
    strips: ['sole', 'chamfer', 'wellSide', 'seat', 'inner', 'top', 'outer'],
    corners: cockpitCorners(COAMING_EDGE),
    faces: {
      cockpitSole: { strip: 'sole' },
      wellChamfer: { strip: 'chamfer' },
      wellSide: { strip: 'wellSide' },
      seatTop: { strip: 'seat' },
      coamingInner: { strip: 'inner' },
      coamingTop: { strip: 'top' },
      coamingOuter: { strip: 'outer' },
    },
    // Forward it runs 4 mm past the wall and into the trunk, whose side its outer face meets within 2 mm: ending both on
    // one line would leave a slit there.
    ends: {
      aft: { trimmed: COCKPIT_WALL },
      forward: { trimmed: CABIN_WALL.map(([x, z]): Pair => [x + 0.004, z]) },
    },
    sections: [
      { ...quarterAft, outer: quarterAft.edge, inner: 0.569, seatBack: 0.556, edge: COAMING_EDGE },
      { ...quarterForward, outer: quarterForward.edge, inner: 0.581, seatBack: 0.568, edge: COAMING_EDGE },
      { x: -2.31, foot: 0.727, outer: 0.685, inner: 0.65, seatBack: 0.636, top: 0.704 },
      { x: -2.12, foot: 0.774, outer: 0.728, inner: 0.695, seatBack: 0.681, top: 0.713 },
      { x: station(2), foot: 0.812, outer: 0.765, inner: 0.732, seatBack: 0.718, top: 0.722 },
      { x: -1.53, foot: 0.821, outer: 0.775, inner: 0.741, seatBack: 0.72, top: 0.737 },
      { x: station(3), foot: 0.815, outer: 0.77, inner: 0.735, seatBack: 0.711, top: 0.749 },
      { x: -1.05, foot: 0.792, outer: 0.755, inner: 0.722, seatBack: 0.707, top: 0.758 },
      // From here the outer face runs into the side of the trunk, and the top sweeps up the edge of the cabin's aft wall
      // to its shoulder on a curve of about 0.11, narrowing until only a small radius fits its two edges.
      { x: -0.8, foot: 0.764, outer: 0.735, inner: 0.706, seatBack: 0.703, top: 0.775 },
      { x: -0.76, foot: 0.757, outer: 0.725, inner: 0.703, seatBack: 0.7, top: 0.797, edge: 0.009 },
      { x: -0.735, foot: 0.757, outer: 0.717, inner: 0.701, seatBack: 0.7, top: 0.832, edge: 0.006 },
      { x: -0.71, foot: 0.757, outer: 0.7035, inner: 0.693, seatBack: 0.693, top: 0.875, edge: 0.004 },
      { x: -0.69, foot: 0.757, outer: 0.694, inner: 0.684, seatBack: 0.684, top: 0.92, edge: 0.004 },
      { x: -0.67, foot: 0.757, outer: 0.6845, inner: 0.675, seatBack: 0.675, top: 0.965, edge: 0.004 },
    ].map(cockpitSection),
    finish: 'gelcoatWhite',
    src: {
      'sections.0': 'Derived: the readings at x -2.56 (A.2.1 and A.3.4, +/- 0.040 in y) along the same lines',
      'sections.1': 'Derived: the same',
      'sections.2': 'Derived: the middle of A.2.1 and A.3.4, +/- 0.030 in y; the height A.2.1, measured +/- 0.010',
      'sections.3': 'Derived: the same, +/- 0.025 in y',
      'sections.4':
        'Derived: the middle of A.3.4 station 2 and of the line A.2.1 draws up to it, 0.028 apart, so the coaming runs fair; the height A.2.1, measured',
      'sections.5': 'Derived: interpolated between stations 2 and 3; the height A.2.1',
      'sections.6':
        'A.1.2 station 3, 815, 770 and 735 printed, the seat measured; the height A.2.1, measured, whose line runs fair (A.1.2 draws it up to 0.033 lower)',
      'sections.7': 'Derived: straight in y; the height A.2.1, measured',
      'sections.8': 'A.2.1 profile, the height measured; the rest Estimate: eased onto the side of the trunk',
      'sections.9': "Estimate: by eye on A.2.1's curve, the outer edge on the side of the trunk",
      'sections.10': 'Estimate: the same',
      'sections.11': 'Estimate: the same',
      'sections.12': 'Estimate: the same, carried on past the wall that trims it',
      'sections.13': 'Estimate: the same, past the whole of the wall',
      '*': 'The radii A.1.2, "R max 50" printed at the seat back, the rest Estimate: by eye; the walls A.2.1, the 4 mm past one of them Estimate: by eye. The well in every section: A.2.1, "100" and "140" of sole printed, the half-breadths measured; A.1.2, "330 +/- 20" at station 3 and "480 to CWL" printed; A.3.4 station 2, "50" of chamfer printed',
    },
  },
  {
    id: 'cockpitAftFace',
    op: 'loft',
    mirror: true,
    // From the end of the raised deck's top down to the sole. The edge lies inside the coaming and below the seat.
    strips: ['wall'],
    ends: { aft: 'open', forward: 'open' },
    sections: [
      {
        x: wallX(COCKPIT_WALL, 0.7),
        strips: {
          wall: [
            [0, 0.7043],
            [0.588, 0.6943],
          ],
        },
      },
      {
        x: COCKPIT_WALL[0][0],
        crease: 0.02,
        strips: {
          wall: [
            [0, COCKPIT_WALL[0][1]],
            [0.588, COCKPIT_WALL[0][1]],
          ],
        },
      },
      {
        x: COCKPIT_WALL[0][0],
        crease: 0.02,
        strips: {
          wall: [
            [0, 0.135],
            [0.588, 0.135],
          ],
        },
      },
    ],
    thickness: 0.007,
    finish: 'gelcoatWhite',
    src: {
      thickness: 'Derived: the single skin of CR2022 App. 1 3',
      '*': 'A.2.1 profile, measured: 30 aft in the 125 from the bend to the edge of the deck; the rounding of the bend Estimate: by eye',
    },
  },
  {
    id: 'aftDeckRaised',
    op: 'loft',
    mirror: true,
    strips: ['top', 'side'],
    corners: [0.02],
    faces: { aftDeckTop: { strip: 'top' }, aftDeckSide: { strip: 'side' } },
    ends: { aft: 'vanishing', forward: { trimmed: COCKPIT_WALL } },
    sections: [
      { x: -3.462, foot: onDeck(0.17, 0.02) },
      ...[
        { x: -3.42, foot: 0.25, edge: 0.207, top: 0.685, crown: 0.69, round: 0.02, fillet: 0.02, crease: 0.02 },
        { x: -3.33, foot: 0.32, edge: 0.277, top: 0.685, crown: 0.692, round: 0.02, fillet: 0.02 },
        { x: -2.91, foot: 0.48, edge: 0.437, top: 0.69, crown: 0.698, round: 0.02, fillet: 0.02 },
        // The coaming's own radii, so that edge and foot run through the joint.
        { ...quarterAft, round: COAMING_EDGE, fillet: 0.05 },
        { ...quarterForward, round: COAMING_EDGE, fillet: 0.05 },
      ].map(({ x, foot, edge, top, crown, round, fillet, ...crease }): Section => ({
        x,
        ...crease,
        corners: [round],
        strips: {
          top: [
            [0, crown],
            [edge, top],
          ],
          side: [onDeck(foot, fillet)],
        },
      })),
    ],
    finish: 'gelcoatWhite',
    src: {
      sections:
        'A.2.1, measured: foot and crown; the edge is 43 in from the foot, A.3.4 station 1/2, and up to 10 lower than the crown (Estimate: by eye). The crease at the aft end as round as the edge. The half-breadths are poor, +/- 0.06, since A.3.4 draws the box 0.08 wider at station 1/2',
      'sections.4': "The cockpit's end section",
      'sections.5': "The cockpit's end section",
      '*': byEye,
    },
  },
  {
    id: 'aftHatch',
    op: 'extrude',
    on: 'aftDeckTop',
    outline: {
      from: 'above',
      points: polygon(0.03, [
        [-3.4, -0.19],
        [-3.32, -0.262],
        [-2.945, -0.407],
        [-2.945, 0.407],
        [-3.32, 0.262],
        [-3.4, 0.19],
      ]),
    },
    thickness: 0.006,
    edgeRadius: 0.003,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.2.1 plan, measured, drawn in by up to 20 to lie on the flat of the raised deck (Estimate: by eye)',
      thickness: 'A.3.4, "thickness min 6 mm" printed',
      '*': byEye,
    },
  },
  {
    id: 'aftHatchSeam',
    op: 'region',
    on: 'aftDeckTop',
    outline: { outlineOf: 'aftHatch', offset: SEAM },
    finish: 'sealantBlack',
    src: { '*': byEye },
  },
  {
    id: 'rudderCollar',
    op: 'revolve',
    // Standing on the crown of the raised deck, its foot just under it.
    axis: { point: [RUDDER_STOCK_HEAD[0], RUDDER_STOCK_HEAD[1], 0.699], direction: [0, 0, 1] },
    profile: [[0, 0.013], corner(0.05, 0.013, 0.006), corner(0.061, -0.002, 0)],
    finish: 'gelcoatWhite',
    src: {
      axis: "authored/mass.ts, the stock; Derived: the height of the raised deck's crown there",
      profile: 'A.3.4 station 1/2, measured',
    },
  },
  {
    id: 'drainGutter',
    op: 'opening',
    on: 'cockpitSole',
    outline: { from: 'above', points: box(WELL_GUTTER.x - 0.023, -0.24, WELL_GUTTER.x + 0.023, 0.24, 0.023) },
    rim: 0.004,
    cut: { recess: 0.02, floor: 'gelcoatWhite' },
    src: {
      outline: 'A.2.1 plan, measured; drawn 0.54 long there and kept on the flat of the sole here (Estimate: by eye)',
      '*': byEye,
    },
  },
  {
    id: 'cockpitDrain',
    op: 'opening',
    mirror: true,
    on: 'drainGutter',
    outline: { from: 'above', points: circle(WELL_GUTTER.x, 0.215, 0.015) },
    rim: 0.002,
    cut: { recess: 0.03, floor: 'cabinDark' },
    src: { outline: 'A.3.4, "tubing 30 to 32 mm" printed; at the end of the gutter, A.2.1', '*': byEye },
  },
  {
    id: 'lockerRebate',
    op: 'opening',
    mirror: true,
    on: 'seatTop',
    outline: {
      from: 'above',
      points: polygon(0.03, [
        [-2.445, 0.285],
        [-1.82, 0.335],
        [-1.82, 0.645],
        [-2.445, 0.535],
      ]),
    },
    rim: 0.002,
    // As deep as the lid is thick, so the lid lies flush.
    cut: { recess: 0.016, floor: 'sealantBlack' },
    src: {
      outline: 'A.2.1 plan, measured; the inner edge moved out 15 to clear the radius of the seat (Estimate: by eye)',
      cut: 'A.2.1 and A.3.4 draw the lid flush',
      '*': byEye,
    },
  },
  {
    id: 'lockerLid',
    op: 'extrude',
    mirror: true,
    on: 'lockerRebate',
    outline: { outlineOf: 'lockerRebate', offset: -SEAM },
    thickness: 0.016,
    edgeRadius: 0.003,
    finish: 'teakOiled',
    src: { thickness: 'A.2.1, "Teak 16 mm" printed', '*': byEye },
  },
  {
    id: 'sheetPocket',
    op: 'opening',
    mirror: true,
    on: 'coamingInner',
    outline: { from: 'starboard', points: box(-1.455, 0.5, -1.117, 0.605, 0.03) },
    rim: 0.006,
    // Short enough that its level ceiling stays under the side deck, which falls towards the rail.
    cut: { recess: 0.2, floor: 'gelcoatWhite' },
    src: {
      outline: 'A.2.1 profile, measured',
      cut: 'A.3.4 station 4 view, 0.225 measured; Derived: shortened to stay under the side deck',
      '*': byEye,
    },
  },
  {
    id: 'sheetPocketFloor',
    op: 'extrude',
    mirror: true,
    // On the pocket's lower wall, where the sheet's tail lies.
    on: { plane: 0.5 },
    outline: { from: 'above', points: box(-1.451, 0.728, -1.121, 0.91, 0.004) },
    thickness: 0.01,
    edgeRadius: 0.002,
    finish: 'teakSolid',
    src: { thickness: 'A.2.1 profile, measured', '*': 'Derived: the lower wall of the pocket, 4 in from its sides' },
  },
  {
    id: 'travellerBeam',
    op: 'sweep',
    // The mainsheet's track stands on this beam, so the rig's node says where along the boat it lies. The path is its
    // middle: its top is at z 0.484.
    path: {
      points: [
        [{ node: 'travellerCar', axis: 'x' }, -TRACK_REACH, 0.457],
        [{ node: 'travellerCar', axis: 'x' }, TRACK_REACH, 0.457],
      ],
    },
    profile: { rect: [0.046, 0.054], radius: 0.008 },
    ends: { start: { capped: 0.004 }, end: { capped: 0.004 } },
    lay: [0, 1, 0],
    finish: 'teakSolid',
    src: { path: 'A.2.1, measured', profile: 'A.2.1 profile, measured; the radius Estimate: by eye', '*': byEye },
  },
]

/** A point of the cabin's aft wall, out at y. */
const onCabinWall = (y: number, z: number): [number, number, number] => [wallX(CABIN_WALL, z), y, z]

/** `lip` turns the hatch's end down onto the heads of the boards, which are flat under a cambered roof. */
const hatchSection = (x: number, lip: boolean): Section => {
  const roof = (y: number, off: number): Pair => [y, roofAt(x, y) + off]
  return {
    x,
    // Over the top, down the side and back just under the roof.
    strips: {
      top: [0, 0.12, 0.22, 0.29].map((y) => roof(y, 0.015)),
      side: [roof(0.29, -0.004)],
      under: [0.22, 0.12, 0].map((y): Pair => {
        const [, z] = roof(y, -0.004)
        return [y, lip ? Math.min(z, BOARD_TOP + 0.001) : z]
      }),
    },
  }
}

const openingsAndTrim: Part[] = [
  {
    id: 'companionwayDoorway',
    op: 'opening',
    on: 'cabinAftFace',
    outline: { from: 'astern', points: box(-DOORWAY, SILL_TOP, DOORWAY, 1.04, 0) },
    rim: 0.002,
    cut: { recess: 0.05, floor: 'cabinDark' },
    src: {
      outline: 'A.3.4, "270" printed; the sill A.2.1, measured; its head Estimate: just under the end of the roof',
      cut: 'Estimate: shut for now, and deep enough to stand behind the boards',
      '*': byEye,
    },
  },
  {
    id: 'companionwaySlot',
    op: 'opening',
    on: 'cabinTop',
    // Wholly under the shut hatch, and shown as soon as that slides.
    outline: { from: 'above', points: box(-0.665, -DOORWAY, -0.15, DOORWAY, 0) },
    rim: 0.002,
    cut: { recess: 0.05, floor: 'cabinDark' },
    src: { outline: 'A.2.1 plan, measured', cut: 'Estimate: shut for now', '*': byEye },
  },
  {
    id: 'companionwayPost',
    op: 'sweep',
    mirror: true,
    path: { points: [onCabinWall(DOORWAY + 0.025, SILL_TOP), onCabinWall(DOORWAY + 0.025, BOARD_TOP)] },
    // Across is inboard and up is aft. The groove on the inner side takes the boards.
    up: [-1, 0, 0],
    profile: {
      points: [
        corner(0.025, -0.0175, 0.003),
        corner(-0.025, -0.0175, 0.003),
        corner(-0.025, 0.0175, 0.003),
        corner(0.025, 0.0175, 0.003),
        corner(0.025, 0.007, 0),
        corner(0.0145, 0.007, 0),
        corner(0.0145, -0.007, 0),
        corner(0.025, -0.007, 0),
      ],
    },
    ends: { start: { capped: 0.002 }, end: { capped: 0.002 } },
    lay: [0, 0, 1],
    finish: 'teakSolid',
    src: {
      profile: 'A.3.4, "Teak 35, 50" printed, the groove 14 by 10.5 measured; the radii Estimate: by eye',
      path: 'A.3.4 and A.2.1, measured',
      '*': byEye,
    },
  },
  {
    id: 'companionwaySill',
    op: 'sweep',
    // Across is up and up is aft: a ledge that sheds water aft, with an upstand inside the boards.
    path: { points: [onCabinWall(-0.3, SILL_TOP - 0.025), onCabinWall(0.3, SILL_TOP - 0.025)] },
    up: [-1, 0, 0],
    profile: {
      points: [
        corner(-0.025, -0.025, 0.003),
        corner(0.025, -0.025, 0.003),
        corner(0.025, -0.007, 0.002),
        corner(0.025 - SILL_UPSTAND, -0.007, 0),
        corner(0.011, 0.025, 0.003),
        corner(-0.025, 0.025, 0.003),
      ],
    },
    ends: { start: { capped: 0.003 }, end: { capped: 0.003 } },
    lay: [0, 1, 0],
    finish: 'teakSolid',
    src: {
      profile: 'A.3.4, "Teak 50, 50" printed, the ledge and its upstand measured +/- 0.002; the radii Estimate: by eye',
      path: 'A.3.4, measured',
      '*': byEye,
    },
  },
  ...(
    [
      ['washboardLower', SILL_TOP - SILL_UPSTAND, BOARD_JOINT],
      ['washboardUpper', BOARD_JOINT, BOARD_TOP],
    ] as const
  ).map(([id, foot, head]): Part => ({
    id,
    op: 'sweep',
    path: { points: [onCabinWall(0, foot), onCabinWall(0, head)] },
    up: [-1, 0, 0],
    // Into the posts' grooves on both sides, a millimetre short of their bottoms.
    profile: { rect: [2 * (DOORWAY + 0.0095), 0.012], radius: 0.002 },
    ends: { start: { capped: 0.002 }, end: { capped: 0.002 } },
    lay: [0, 1, 0],
    finish: 'mahogany',
    src: {
      profile: "Derived: the posts' 14 mm groove, A.3.4",
      '*': 'Estimate: by eye. hwiki (Puuosien hoito) gives plywood in several parts, with no number and no height',
    },
  })),
  ...[0.9, 0.93, 0.96].map((z, i): Part => ({
    id: `washboardLouvre${String(i + 1)}`,
    op: 'opening',
    on: 'washboardUpper',
    outline: { from: 'astern', points: box(-0.12, z - 0.005, 0.12, z + 0.005, 0.005) },
    rim: 0.002,
    cut: { recess: 0.009, floor: 'cabinDark' },
    src: { '*': 'Estimate: by eye; no source shows louvres' },
  })),
  {
    id: 'slidingHatch',
    op: 'loft',
    mirror: true,
    // A loft, since its aft end overhangs the end of the roof, where an extrude finds no surface to stand on.
    strips: ['top', 'side', 'under'],
    corners: [0.005, 0],
    ends: { aft: { capped: 0.004 }, forward: { capped: 0.004 } },
    sections: [
      hatchSection(-0.7, true),
      hatchSection(-0.68, true),
      hatchSection(-0.675, false),
      hatchSection(-0.42, false),
      hatchSection(-0.145, false),
    ],
    // Shut. Open, it stands forward along its runners by the length of the slot.
    slide: { travel: [0.52, 0, 0], at: 0 },
    finish: 'gelcoatWhite',
    src: {
      sections:
        'A.2.1 plan and profile, measured; 25 past the wall aft, over the heads of the boards, with a lip down to them (Estimate: by eye). Its forward lip hangs in the slot, where nothing shows it, and is left out',
      slide: 'A.2.1: the length of the slot',
      '*': byEye,
    },
  },
  {
    id: 'hatchRunner',
    op: 'extrude',
    mirror: true,
    on: 'cabinTop',
    outline: { from: 'above', points: box(-0.67, 0.292, 0.37, 0.315, 0.003) },
    thickness: 0.03,
    // Generous, for the bevel on its outer face.
    edgeRadius: 0.008,
    finish: 'teakSolid',
    src: { outline: 'A.2.1 plan and A.3.4, measured', thickness: 'A.3.4, measured', '*': byEye },
  },
  {
    id: 'foreHatch',
    op: 'extrude',
    on: 'cabinFront',
    outline: { from: 'above', points: box(1.46, -0.225, 1.845, 0.225, 0.04) },
    thickness: 0.02,
    edgeRadius: 0.01,
    finish: 'gelcoatWhite',
    src: {
      outline: 'A.2.1, "430" down the slope and "min 200" of half-breadth printed; the place and the 225 measured',
      thickness: 'Estimate: by eye on A.3.4, "Forward hatch (suggestion)"',
      '*': byEye,
    },
  },
  {
    id: 'foreHatchSeam',
    op: 'region',
    on: 'cabinFront',
    outline: { outlineOf: 'foreHatch', offset: SEAM },
    finish: 'sealantBlack',
    src: { '*': byEye },
  },
  {
    id: 'windowOpening',
    op: 'opening',
    mirror: true,
    // Across both strips of the trunk: A.2.1 draws this window on an older, flatter cabin side than the A.1.2 sections
    // used here, so its upper edge lies in the turn of the shoulder.
    on: 'cabinTrunk',
    outline: {
      from: 'port',
      points: polygon(0.03, [
        [-0.437, 0.71],
        [0.237, 0.71],
        [0.21, 0.917],
        [-0.41, 0.917],
      ]),
    },
    rim: 0.002,
    cut: { recess: 0.05, floor: 'cabinDark' },
    src: {
      outline: 'A.2.1 profile, measured: the pane inside its frame, whose own outer edge is z 0.688 to 0.932',
      cut: 'Estimate: a dark box behind the pane until the interior is drawn',
      '*': byEye,
    },
  },
  {
    id: 'window',
    op: 'extrude',
    mirror: true,
    // Bent with the trunk, over the edge of the opening and out to the middle of the frame.
    on: 'cabinTrunk',
    outline: { outlineOf: 'windowOpening', offset: 0.011 },
    thickness: 0.006,
    edgeRadius: 0.001,
    finish: 'acrylicTinted',
    src: { thickness: 'A.2.1, "6 mm acrylic" printed', '*': byEye },
  },
  {
    id: 'windowFrame',
    op: 'sweep',
    mirror: true,
    path: { along: { outlineOf: 'window' } },
    up: [0, 1, 0],
    // From inside the trunk's skin to just over the pane.
    profile: { points: box(-0.011, -0.004, 0.011, 0.009, 0.003) },
    finish: 'sealantBlack',
    src: { profile: 'A.2.1 profile, the breadth measured; the height Estimate: by eye', '*': byEye },
  },
  {
    id: 'handrail',
    op: 'sweep',
    mirror: true,
    path: { points: [HANDRAIL.aft, 0, HANDRAIL.forward].map((x) => [x, HANDRAIL.y, roofAt(x, HANDRAIL.y) + 0.049]) },
    profile: { rect: [0.025, 0.025], radius: 0.0125 },
    ends: { start: { capped: 0.006 }, end: { capped: 0.006 } },
    finish: 'teakSolid',
    src: {
      path: 'A.2.1 plan, "Handrail compulsory", the place measured; A.3.4, the height over the roof measured',
      profile: 'A.3.4, measured',
      '*': byEye,
    },
  },
  ...(
    [
      ['handrailFootAft', HANDRAIL.aft + HANDRAIL.footLength / 2],
      ['handrailFootForward', HANDRAIL.forward - HANDRAIL.footLength / 2],
    ] as const
  ).map(([id, middle]): Part => {
    // Broad on the roof and drawn in on a hollow curve to the rod, which it holds from below.
    const top = roofAt(middle, HANDRAIL.y) + 0.052
    const hollow = (y: number): Pair => [y, roofAt(middle, y) + 0.014]
    const onRoof = (y: number): StripPoint => ({ y, landsOn: 'cabinTop', fillet: 0.01 })
    return {
      id,
      op: 'loft',
      mirror: true,
      strips: ['inner', 'top', 'outer'],
      corners: [0.008, 0.008],
      ends: { aft: { capped: 0.004 }, forward: { capped: 0.004 } },
      sections: [middle - HANDRAIL.footLength / 2, middle + HANDRAIL.footLength / 2].map((x) => ({
        x,
        strips: {
          inner: [onRoof(HANDRAIL.y - 0.06), hollow(HANDRAIL.y - 0.034), [HANDRAIL.y - 0.016, top]],
          top: [[HANDRAIL.y + 0.016, top]],
          outer: [hollow(HANDRAIL.y + 0.034), onRoof(HANDRAIL.y + 0.06)],
        },
      })),
      finish: 'gelcoatWhite',
      src: {
        '*': 'A.3.4, 0.12 broad at the base, measured, and its hollow sides; the rest Estimate: by eye. A.2.1 draws a foot at each end',
      },
    }
  }),
  ...(
    [
      ['mastMarkForward', -0.803 + MARK.long / 2],
      ['mastMarkAft', -0.883 - MARK.long / 2],
    ] as const
  ).map(([id, fromStation8]): Part => {
    // The mast's forward face must stand between the edges the marks turn to each other.
    const x = station(8) + fromStation8
    const y = 0.085
    return {
      id,
      op: 'region',
      on: 'cabinTop',
      outline: {
        from: 'above',
        points: box(x - MARK.long / 2, y - MARK.broad / 2, x + MARK.long / 2, y + MARK.broad / 2, 0),
      },
      finish: 'markPaint',
      src: {
        outline:
          'A.2.1, "803" and "883" abaft station 8 to the facing edges and "20" by "50" printed, CR2022 3.5.2.3; the y measured',
      },
    }
  }),
]

/**
 * The tiller's reach and rise from heel to tip, A.2.1 profile, measured, and how far it is drawn below the mass item's
 * rod, whose height is an estimate: A.2.1 draws it 0.014 lower still, where it would lie on the rudder's collar.
 */
const TILLER = { reach: 0.62, rise: 0.104, below: 0.032 }
const TILLER_LENGTH = toward([0, 0], [TILLER.reach, TILLER.rise]).length
/** A point a share `t` along the tiller's middle line and `above` it. */
const onTiller = (t: number, above: number): [number, number, number] => [
  TILLER_HEEL[0] + t * TILLER.reach,
  TILLER_HEEL[1],
  TILLER_HEEL[2] - TILLER.below + t * TILLER.rise + above,
]
/** Half the breadth and half the depth of the tiller at a share `t` of its length. */
const tillerSection = (t: number, breadth: number, depth: number): Section => {
  const [x, , z] = onTiller(t, 0)
  return {
    x,
    strips: {
      top: [
        [0, z + depth],
        [breadth, z + depth],
      ],
      side: [[breadth, z - depth]],
      under: [[0, z - depth]],
    },
  }
}
// The tiller turns about the stock, rigid with the blade. A positive helm carries the blade's trailing edge to port, so
// the tiller, forward of the stock, goes to starboard: right-handed about an axis pointing down. The hull block's hinge
// is the forward end of the blade and not this axis.
const turnsWith: NonNullable<Loft['turnsWith']> = {
  control: 'helm',
  about: { point: RUDDER_STOCK_HEAD, direction: [0, 0, -1] },
}
/**
 * The extension: the share of the tiller it is hinged at, its length and its grip's in tiller lengths, and its height
 * over the tiller's middle line at the hinge and at its free end, which is held up off the raised deck and its hatch.
 */
const EXTENSION = { hinge: 0.94, long: 1.03 / TILLER_LENGTH, grip: 0.2 / TILLER_LENGTH, above: [0.036, 0.07] } as const
/** A point `back` tiller lengths along the extension from its hinge. */
const onExtension = (back: number): [number, number, number] => {
  const [hinge, end] = EXTENSION.above
  return onTiller(EXTENSION.hinge - back, hinge + ((end - hinge) * back) / EXTENSION.long)
}

const steering: Part[] = [
  {
    id: 'rudderTube',
    op: 'revolve',
    axis: { point: RUDDER_STOCK_FOOT, direction: [0, 0, 1] },
    // From under the aft deck down to the hull, measured up from the foot of the stock. The shut aft hatch hides it.
    profile: [
      [0.0225, 1.17],
      [0.0225, 0.25],
    ],
    finish: 'gelcoatWhite',
    src: { profile: 'A.2.1 profile, measured', '*': byEye },
  },
  {
    id: 'rudderHead',
    op: 'revolve',
    axis: { point: RUDDER_STOCK_HEAD, direction: [0, 0, 1] },
    // The nut on top of the strap, then the stock down through the tiller into the collar.
    profile: [
      [0, 0.054],
      corner(0.011, 0.054, 0.002),
      corner(0.011, 0.044, 0),
      corner(0.0125, 0.044, 0),
      corner(0.0125, -0.02, 0),
    ],
    turnsWith,
    finish: 'stainless',
    src: { profile: 'CR2022 3.4.2 and A.3.3, a stock of 25 mm; the nut Estimate: by eye', '*': byEye },
  },
  {
    id: 'tillerStrap',
    op: 'sweep',
    // Over the heel of the tiller and down both of its sides.
    path: {
      points: [
        [TILLER_HEEL[0], 0.02, TILLER_HEEL[2] - TILLER.below - 0.022],
        { at: [TILLER_HEEL[0], 0.02, TILLER_HEEL[2] - TILLER.below + 0.023], radius: 0.006 },
        { at: [TILLER_HEEL[0], -0.02, TILLER_HEEL[2] - TILLER.below + 0.023], radius: 0.006 },
        [TILLER_HEEL[0], -0.02, TILLER_HEEL[2] - TILLER.below - 0.022],
      ],
    },
    // Its breadth lies fore and aft all the way round.
    up: [1, 0, 0],
    profile: { rect: [0.004, 0.045], radius: 0.001 },
    ends: { start: { capped: 0.001 }, end: { capped: 0.001 } },
    turnsWith,
    finish: 'stainless',
    src: { '*': 'Estimate: by eye; A.3.3 gives the stock and no head' },
  },
  {
    id: 'tiller',
    op: 'loft',
    mirror: true,
    strips: ['top', 'side', 'under'],
    corners: [0.01, 0.01],
    ends: { aft: { capped: 0.005 }, forward: { capped: 0.005 } },
    // The heel runs on abaft the stock, which passes through it.
    sections: [tillerSection(-0.04, 0.018, 0.021), tillerSection(1, 0.013, 0.012)],
    turnsWith,
    finish: 'ashVarnished',
    src: {
      sections:
        'A.2.1 profile, measured: its length, its rise and its depths; its height over the deck kept clear of the collar; the breadths and the 26 of heel abaft the stock Estimate: by eye',
      '*': 'Estimate: by eye; CR2022 3.4.6 leaves the tiller free',
    },
  },
  {
    id: 'tillerExtension',
    op: 'sweep',
    // Folded back along the tiller. Nobody is aboard to hold it, and lying so it clears both coamings with the helm hard
    // over.
    path: { points: [onExtension(0), onExtension(EXTENSION.long)] },
    profile: { rect: [0.02, 0.02], radius: 0.01 },
    ends: { start: { capped: 0.003 }, end: { capped: 0.003 } },
    turnsWith,
    finish: 'carbon',
    src: {
      path: 'Ronstan RF3130C, 1030 mm long; that it is folded back Estimate: by eye',
      profile: 'The same, whose retailers give 20 or 23 mm for the tube',
      '*': 'Estimate: by eye; A.2.1 draws an extension of no stated length',
    },
  },
  {
    id: 'tillerGrip',
    op: 'sweep',
    // Over the free end of the extension and a millimetre past it.
    path: {
      points: [onExtension(EXTENSION.long - EXTENSION.grip), onExtension(EXTENSION.long + 0.001 / TILLER_LENGTH)],
    },
    profile: { rect: [0.025, 0.025], radius: 0.0125 },
    ends: { start: { capped: 0.002 }, end: { capped: 0.004 } },
    turnsWith,
    finish: 'gripBlack',
    src: { '*': 'Estimate: by eye on the same Ronstan extension' },
  },
  {
    id: 'footstrap',
    op: 'sweep',
    mirror: true,
    // Between two places on the seat front, hanging 40 mm in the middle.
    path: {
      points: [
        [-2.5, wellAt(-2.5).edge - 0.002, 0.4],
        [-1.66, 0.297, 0.365],
        [-0.82, wellAt(-0.82).edge - 0.002, 0.41],
      ],
    },
    // Its broad side to the seat front.
    up: [0, 1, 0],
    profile: { rect: [0.05, 0.003], radius: 0.001 },
    ends: { start: { capped: 0.001 }, end: { capped: 0.001 } },
    finish: 'webbingBlack',
    src: { '*': 'Estimate: by eye; CR2022 3.8.4 allows foot straps, hwiki (Roikkumaremmit) anchors them so' },
  },
]

/** A field of non-skid, drawn clear of whatever stands on its surface. */
const field = (id: string, on: string, mirror: boolean, points: (Pair | Corner)[]): Part => ({
  id,
  op: 'region',
  mirror,
  on,
  outline: { from: 'above', points },
  finish: 'nonSkid',
  src: { '*': 'Estimate: by eye; A.2.1 only hatches samples on the side deck, the foredeck and the sole' },
})
const nonSkid: Part[] = [
  // Out from the centre strip, aft along the rail to before the jib's track, and back round the cabin front.
  field('nonSkidForedeck', 'deck', true, [
    corner(1.99, 0.1, 0.05),
    corner(3.78, 0.075, 0.015),
    corner(3.78, 0.125, 0.015),
    [3.4, 0.285],
    [2.87, 0.483],
    [2.1, 0.704],
    [1.5, 0.836],
    corner(1.02, 0.91, 0.05),
    corner(1.02, 0.665, 0.05),
    [1.26, 0.57],
    [1.4, 0.522],
    [1.6, 0.457],
    [1.8, 0.382],
    corner(1.99, 0.29, 0.05),
  ]),
  // From abaft the shrouds to the winch.
  field('nonSkidSideDeck', 'deck', true, [
    corner(0.3, 0.785, 0.05),
    corner(0.3, 0.998, 0.05),
    [0, 1.022],
    [-0.3, 1.03],
    [-0.65, 1.026],
    [-1, 1.007],
    corner(-1.42, 0.973, 0.035),
    corner(-1.42, 0.888, 0.035),
    [-1.26, 0.883],
    [-1.05, 0.862],
    [-0.75, 0.829],
    [-0.35, 0.825],
    [0, 0.815],
  ]),
  // Before the collar of the rudder.
  field(
    'nonSkidAftDeck',
    'aftDeckTop',
    false,
    polygon(0.04, [
      [-2.76, -0.455],
      [-2.61, -0.53],
      [-2.61, 0.53],
      [-2.76, 0.455],
    ]),
  ),
  // The sole, on either side of the gutter.
  field(
    'nonSkidSoleAft',
    'cockpitSole',
    false,
    polygon(0.03, [
      [-2.51, -0.205],
      [-1.58, -0.222],
      [-1.58, 0.222],
      [-2.51, 0.205],
    ]),
  ),
  field(
    'nonSkidSoleForward',
    'cockpitSole',
    false,
    polygon(0.03, [
      [-1.48, -0.224],
      [-0.82, -0.22],
      [-0.82, 0.22],
      [-1.48, 0.224],
    ]),
  ),
]

export const structure: DressingInput['structure'] = [
  ...deckAndTrunk,
  ...cockpitAndAftDeck,
  ...openingsAndTrim,
  ...steering,
  ...nonSkid,
]
