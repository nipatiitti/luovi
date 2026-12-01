import type { RigDefinitionInput } from '@luovi/core'
import { cos, sin } from '@luovi/core/math'

// Two masts, each with a course and a topsail above it, for the rig benchmarks: not a ship, a test piece that has what
// a square-rigged ship has and one sail on one yard lacks. The sails of the after mast stand in the wind of the fore
// mast's or shadow them, a topsail's clews are sheeted home to the yardarms of the course below it, and each yard is
// braced on its own. Each mast is the single square sail of squareSail.ts with a topsail added. Body frame: x forward,
// y to port, z up from the water.

const cited = (value: number, src: string): { value: number; src: string } => ({ value, src })

const COURSE_YARD = 11
const TOPSAIL_YARD = 17
const HALF_COURSE_YARD = 4
const HALF_TOPSAIL_YARD = 3.3
const CLEW_HEIGHT = 4
const HALF_FOOT = 4.2
/** The yards hang this far ahead of their mast, on trusses. */
const TRUSS = 0.2
/** Where a mast's braces lead, from its foot: well aft, on the rail. */
const BRACE_LEAD: readonly [number, number, number] = [-9, 2.5, 3]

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
/** Running rigging whose range the benchmarks never reach the ends of. */
const braceRange = 'Tunnel article: wide enough to brace the yard either way; at rest square'
const sheetRange = 'Tunnel article: wide enough for every trim the benchmarks set; at rest the clew below its yardarm'

const length = (dx: number, dy: number, dz: number): number => Math.sqrt(dx * dx + dy * dy + dz * dz)
/** Cloth across this width cut for a tenth of belly: an arc's length, 1 + 8/3 of the camber squared. */
const bellied = (width: number): number => width * (1 + (8 / 3) * 0.1 * 0.1)

const courseLeech = length(0, HALF_FOOT - HALF_COURSE_YARD, COURSE_YARD - CLEW_HEIGHT)
const topsailLeech = length(0, HALF_COURSE_YARD - HALF_TOPSAIL_YARD, TOPSAIL_YARD - COURSE_YARD)

/** Lengths of a yard's two braces with its port yardarm swung `angle` radians forward of square. */
const braced = (
  halfYard: number,
  height: number,
  angle: number,
): { readonly port: number; readonly starboard: number } => {
  const along = halfYard * sin(angle)
  const across = halfYard * cos(angle)
  return {
    port: length(TRUSS + along - BRACE_LEAD[0], across - BRACE_LEAD[1], height - BRACE_LEAD[2]),
    starboard: length(TRUSS - along - BRACE_LEAD[0], -across + BRACE_LEAD[1], height - BRACE_LEAD[2]),
  }
}

/** The four brace lengths of one mast with both its yards swung `angle` radians, by control id. */
export const bracedMast = (mast: string, angle: number): Record<string, number> => {
  const course = braced(HALF_COURSE_YARD, COURSE_YARD, angle)
  const topsail = braced(HALF_TOPSAIL_YARD, TOPSAIL_YARD, angle)
  return {
    [`${mast}CourseBracePort`]: course.port,
    [`${mast}CourseBraceStarboard`]: course.starboard,
    [`${mast}TopsailBracePort`]: topsail.port,
    [`${mast}TopsailBraceStarboard`]: topsail.starboard,
  }
}

const mast = (name: string, x: number): RigDefinitionInput => {
  const id = (part: string): string => `${name}${part}`
  const squareCourse = braced(HALF_COURSE_YARD, COURSE_YARD, 0)
  const squareTopsail = braced(HALF_TOPSAIL_YARD, TOPSAIL_YARD, 0)
  return {
    nodes: [
      { id: id('Heel'), kind: 'hull', position: [x, 0, 1] },
      { id: id('Cap'), kind: 'hull', position: [x, 0, 14] },
      { id: id('Head'), kind: 'hull', position: [x, 0, 20] },
      { id: id('CourseTruss'), kind: 'hull', position: [x + TRUSS, 0, COURSE_YARD] },
      { id: id('TopsailTruss'), kind: 'hull', position: [x + TRUSS, 0, TOPSAIL_YARD] },
      { id: id('CourseYardPort'), kind: 'free', position: [x + TRUSS, HALF_COURSE_YARD, COURSE_YARD], mass: yardarm },
      {
        id: id('CourseYardStarboard'),
        kind: 'free',
        position: [x + TRUSS, -HALF_COURSE_YARD, COURSE_YARD],
        mass: yardarm,
      },
      {
        id: id('TopsailYardPort'),
        kind: 'free',
        position: [x + TRUSS, HALF_TOPSAIL_YARD, TOPSAIL_YARD],
        mass: yardarm,
      },
      {
        id: id('TopsailYardStarboard'),
        kind: 'free',
        position: [x + TRUSS, -HALF_TOPSAIL_YARD, TOPSAIL_YARD],
        mass: yardarm,
      },
      { id: id('ClewPort'), kind: 'free', position: [x + TRUSS, HALF_FOOT, CLEW_HEIGHT], mass: clew },
      { id: id('ClewStarboard'), kind: 'free', position: [x + TRUSS, -HALF_FOOT, CLEW_HEIGHT], mass: clew },
      { id: id('BraceLeadPort'), kind: 'hull', position: [x + BRACE_LEAD[0], BRACE_LEAD[1], BRACE_LEAD[2]] },
      { id: id('BraceLeadStarboard'), kind: 'hull', position: [x + BRACE_LEAD[0], -BRACE_LEAD[1], BRACE_LEAD[2]] },
      { id: id('SheetLeadPort'), kind: 'hull', position: [x - 4, 4.6, 2] },
      { id: id('SheetLeadStarboard'), kind: 'hull', position: [x - 4, -4.6, 2] },
      { id: id('TackLeadPort'), kind: 'hull', position: [x + 5, 4.4, 2] },
      { id: id('TackLeadStarboard'), kind: 'hull', position: [x + 5, -4.4, 2] },
    ],
    spars: [
      {
        id: id('Mast'),
        heel: id('Heel'),
        tip: id('Head'),
        mass: cited(600, 'Tunnel article: a mast fixed to the hull, whose mass nothing reads'),
        diameter: cited(0.3, 'Tunnel article: a lower mast of a small square-rigger, chosen'),
      },
      {
        id: id('CourseYard'),
        heel: id('CourseYardStarboard'),
        tip: id('CourseYardPort'),
        mass: cited(80, 'Tunnel article: a course yard of a small square-rigger, chosen'),
        diameter: cited(0.15, 'Tunnel article: a course yard of a small square-rigger, chosen'),
        pivot: { node: id('CourseTruss'), at: 0.5 },
      },
      {
        id: id('TopsailYard'),
        heel: id('TopsailYardStarboard'),
        tip: id('TopsailYardPort'),
        mass: cited(50, 'Tunnel article: a topsail yard of a small square-rigger, chosen'),
        diameter: cited(0.12, 'Tunnel article: a topsail yard of a small square-rigger, chosen'),
        pivot: { node: id('TopsailTruss'), at: 0.5 },
      },
    ],
    lines: [
      ...(['Port', 'Starboard'] as const).flatMap((side) => [
        {
          id: id(`CourseLift${side}`),
          path: [id(`CourseYard${side}`), id('Cap')],
          stiffness: hemp,
          length: { fixed: 5.01 },
        },
        {
          id: id(`TopsailLift${side}`),
          path: [id(`TopsailYard${side}`), id('Head')],
          stiffness: hemp,
          length: { fixed: 4.47 },
        },
        {
          id: id(`CourseBrace${side}`),
          path: [id(`CourseYard${side}`), id(`BraceLead${side}`)],
          stiffness: hemp,
          length: { control: id(`CourseBrace${side}`) },
        },
        {
          id: id(`TopsailBrace${side}`),
          path: [id(`TopsailYard${side}`), id(`BraceLead${side}`)],
          stiffness: hemp,
          length: { control: id(`TopsailBrace${side}`) },
        },
        {
          id: id(`Sheet${side}`),
          path: [id(`Clew${side}`), id(`SheetLead${side}`)],
          stiffness: hemp,
          length: { control: id(`Sheet${side}`) },
        },
        {
          id: id(`Tack${side}`),
          path: [id(`Clew${side}`), id(`TackLead${side}`)],
          stiffness: hemp,
          length: { control: id(`Tack${side}`) },
        },
      ]),
    ],
    sails: [
      {
        id: id('Course'),
        corners: {
          a0: id('ClewStarboard'),
          b0: id('ClewPort'),
          a1: id('CourseYardStarboard'),
          b1: id('CourseYardPort'),
        },
        edgeA: { attach: 'free', length: courseLeech, stiffness: boltRope, linearMass: leechMass },
        edgeB: { attach: 'free', length: courseLeech, stiffness: boltRope, linearMass: leechMass },
        girths: [
          { at: 0, length: bellied(2 * HALF_FOOT) },
          { at: 1, length: 2 * HALF_COURSE_YARD },
        ],
        cloth: canvas,
      },
      {
        id: id('Topsail'),
        // Sheeted home: the clews are the yardarms of the course yard.
        corners: {
          a0: id('CourseYardStarboard'),
          b0: id('CourseYardPort'),
          a1: id('TopsailYardStarboard'),
          b1: id('TopsailYardPort'),
        },
        edgeA: { attach: 'free', length: topsailLeech, stiffness: boltRope, linearMass: leechMass },
        edgeB: { attach: 'free', length: topsailLeech, stiffness: boltRope, linearMass: leechMass },
        girths: [
          { at: 0, length: bellied(2 * HALF_COURSE_YARD) },
          { at: 1, length: 2 * HALF_TOPSAIL_YARD },
        ],
        cloth: canvas,
      },
    ],
    controls: [
      {
        id: id('CourseBracePort'),
        kind: 'line',
        min: 6,
        max: 18,
        rest: squareCourse.port,
        src: braceRange,
        rate: hand,
      },
      {
        id: id('CourseBraceStarboard'),
        kind: 'line',
        min: 6,
        max: 18,
        rest: squareCourse.starboard,
        src: braceRange,
        rate: hand,
      },
      {
        id: id('TopsailBracePort'),
        kind: 'line',
        min: 10,
        max: 22,
        rest: squareTopsail.port,
        src: braceRange,
        rate: hand,
      },
      {
        id: id('TopsailBraceStarboard'),
        kind: 'line',
        min: 10,
        max: 22,
        rest: squareTopsail.starboard,
        src: braceRange,
        rate: hand,
      },
      { id: id('SheetPort'), kind: 'line', min: 2, max: 12, rest: 4.7, src: sheetRange, rate: hand },
      { id: id('SheetStarboard'), kind: 'line', min: 2, max: 12, rest: 4.7, src: sheetRange, rate: hand },
      { id: id('TackPort'), kind: 'line', min: 2, max: 12, rest: 6, src: sheetRange, rate: hand },
      { id: id('TackStarboard'), kind: 'line', min: 2, max: 12, rest: 6, src: sheetRange, rate: hand },
    ],
  }
}

const fore = mast('fore', 7)
const main = mast('main', -5)

export const brigRig: RigDefinitionInput = {
  nodes: [...fore.nodes, ...main.nodes],
  spars: [...fore.spars, ...main.spars],
  lines: [...fore.lines, ...main.lines],
  sails: [...fore.sails, ...main.sails],
  controls: [...fore.controls, ...main.controls],
}
