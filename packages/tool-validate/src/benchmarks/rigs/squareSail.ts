import type { RigDefinitionInput } from '@luovi/core'

// One square sail on a yard, for the rig benchmarks: not a ship, a test piece that has what a square rig has and a fore
// and aft rig lacks. The yard swings on a truss at the mast and is held by braces and lifts; the sail hangs from it by
// two free leeches to two clews, each held by a sheet led aft and a tack led forward to the ship's side, outboard of
// the clew so that the pair spreads the foot. Either leech can meet the wind
// first, and the wind can come on either face. Body frame: x forward, y to port, z up from the water.

const cited = (value: number, src: string): { value: number; src: string } => ({ value, src })

const YARD_HEIGHT = 11
const HALF_YARD = 4
const CLEW_HEIGHT = 4
const HALF_FOOT = 4.2
const DROP = YARD_HEIGHT - CLEW_HEIGHT

const hemp = cited(4.0e5, 'Estimate: 20 mm hemp rope, modulus near 1.3 GPa over 3e-4 m^2')
const canvas = {
  arealMass: cited(0.6, 'Estimate: flax canvas No. 4, about 600 g/m^2'),
  stiffness: cited(1.0e5, 'Estimate: flax canvas, about 1% stretch at 1 kN/m'),
}
const boltRope = cited(4.0e5, 'Estimate: the leech bolt rope, hemp as the running rigging')
const hand = cited(0.5, 'Estimate: a watch hauling a brace, half a metre a second')
const yardarm = cited(0, 'Tunnel article: the yardarm is in the yard mass')
const clew = cited(2, 'Tunnel article: a clew cringle with its blocks, chosen of the order of a small square-rigger')
const leechMass = cited(0.3, 'Tunnel article: a hemp bolt rope of about 20 mm, chosen')
const braceRange = 'Tunnel article: wide enough to brace the yard either way; at rest square, both braces just taut'
const sheetRange = 'Tunnel article: wide enough for every trim the benchmarks set; at rest the clew below its yardarm'

/** Edge to edge distance of the leeches, corner to corner. */
const leech = Math.sqrt(DROP * DROP + (HALF_FOOT - HALF_YARD) * (HALF_FOOT - HALF_YARD))

export const squareSailRig: RigDefinitionInput = {
  nodes: [
    { id: 'mastHeel', kind: 'hull', position: [0, 0, 1] },
    { id: 'mastHead', kind: 'hull', position: [0, 0, 14] },
    // The yard hangs just ahead of the mast, on a truss that stands off it.
    { id: 'truss', kind: 'hull', position: [0.2, 0, YARD_HEIGHT] },
    { id: 'yardPort', kind: 'free', position: [0.2, HALF_YARD, YARD_HEIGHT], mass: yardarm },
    { id: 'yardStarboard', kind: 'free', position: [0.2, -HALF_YARD, YARD_HEIGHT], mass: yardarm },
    { id: 'clewPort', kind: 'free', position: [0.2, HALF_FOOT, CLEW_HEIGHT], mass: clew },
    { id: 'clewStarboard', kind: 'free', position: [0.2, -HALF_FOOT, CLEW_HEIGHT], mass: clew },
    { id: 'braceLeadPort', kind: 'hull', position: [-9, 2.5, 3] },
    { id: 'braceLeadStarboard', kind: 'hull', position: [-9, -2.5, 3] },
    { id: 'sheetLeadPort', kind: 'hull', position: [-4, 4.6, 2] },
    { id: 'sheetLeadStarboard', kind: 'hull', position: [-4, -4.6, 2] },
    { id: 'tackLeadPort', kind: 'hull', position: [5, 4.4, 2] },
    { id: 'tackLeadStarboard', kind: 'hull', position: [5, -4.4, 2] },
  ],
  spars: [
    {
      id: 'mast',
      heel: 'mastHeel',
      tip: 'mastHead',
      mass: cited(400, 'Tunnel article: a mast fixed to the hull, whose mass nothing reads'),
      diameter: cited(0.3, 'Tunnel article: a lower mast of a small square-rigger, chosen'),
    },
    {
      id: 'yard',
      heel: 'yardStarboard',
      tip: 'yardPort',
      mass: cited(80, 'Tunnel article: a course yard of a small square-rigger, chosen'),
      diameter: cited(0.15, 'Tunnel article: a course yard of a small square-rigger, chosen'),
      pivot: { node: 'truss', at: 0.5 },
    },
  ],
  lines: [
    { id: 'liftPort', path: ['yardPort', 'mastHead'], stiffness: hemp, length: { fixed: 5.01 } },
    { id: 'liftStarboard', path: ['yardStarboard', 'mastHead'], stiffness: hemp, length: { fixed: 5.01 } },
    { id: 'bracePort', path: ['yardPort', 'braceLeadPort'], stiffness: hemp, length: { control: 'bracePort' } },
    {
      id: 'braceStarboard',
      path: ['yardStarboard', 'braceLeadStarboard'],
      stiffness: hemp,
      length: { control: 'braceStarboard' },
    },
    { id: 'sheetPort', path: ['clewPort', 'sheetLeadPort'], stiffness: hemp, length: { control: 'sheetPort' } },
    {
      id: 'sheetStarboard',
      path: ['clewStarboard', 'sheetLeadStarboard'],
      stiffness: hemp,
      length: { control: 'sheetStarboard' },
    },
    { id: 'tackPort', path: ['clewPort', 'tackLeadPort'], stiffness: hemp, length: { control: 'tackPort' } },
    {
      id: 'tackStarboard',
      path: ['clewStarboard', 'tackLeadStarboard'],
      stiffness: hemp,
      length: { control: 'tackStarboard' },
    },
  ],
  sails: [
    {
      id: 'course',
      // Edge A is the starboard leech and edge B the port one; the head is the rung along the yard.
      corners: { a0: 'clewStarboard', b0: 'clewPort', a1: 'yardStarboard', b1: 'yardPort' },
      edgeA: { attach: 'free', length: leech, stiffness: boltRope, linearMass: leechMass },
      edgeB: { attach: 'free', length: leech, stiffness: boltRope, linearMass: leechMass },
      // Bent flat to the yard, with a tenth of belly cut into the foot.
      girths: [
        { at: 0, length: 2 * HALF_FOOT * (1 + (8 / 3) * 0.1 * 0.1) },
        { at: 1, length: 2 * HALF_YARD },
      ],
      cloth: canvas,
    },
  ],
  controls: [
    // A yard free to swing would turn its sail out of the wind, so at rest both braces hold it square.
    { id: 'bracePort', kind: 'line', min: 6, max: 16, rest: 12.2, src: braceRange, rate: hand },
    { id: 'braceStarboard', kind: 'line', min: 6, max: 16, rest: 12.2, src: braceRange, rate: hand },
    { id: 'sheetPort', kind: 'line', min: 2, max: 12, rest: 4.7, src: sheetRange, rate: hand },
    { id: 'sheetStarboard', kind: 'line', min: 2, max: 12, rest: 4.7, src: sheetRange, rate: hand },
    { id: 'tackPort', kind: 'line', min: 2, max: 12, rest: 6, src: sheetRange, rate: hand },
    { id: 'tackStarboard', kind: 'line', min: 2, max: 12, rest: 6, src: sheetRange, rate: hand },
  ],
}
