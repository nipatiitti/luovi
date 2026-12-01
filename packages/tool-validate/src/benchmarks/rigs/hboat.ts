import type { RigDefinitionInput } from '@luovi/core'

// The H-boat's rig as a rig definition (ADR 0015), for the rig benchmarks until the ship data contract (#56) carries
// rigs and tool-bake writes them. Geometry is the class data digitised in the unified physics session (archive branch
// claude/project-thread-mqnuze, experiments/unified-physics/reference-model/data/class/hboat.json), turned into this
// repo's body frame: x forward from station 5, y to port, z up from the construction waterline.

const classData = 'H-boat class data hboat.json (archive branch claude/project-thread-mqnuze)'
const cited = (value: number, src: string): { value: number; src: string } => ({ value, src })

// The mast stands raked 4.9 degrees from its heel on the cabin top to the masthead 9.4 m up it.
const HEEL: [number, number, number] = [0.992, 0, 1.05]
const MASTHEAD: [number, number, number] = [0.1874, 0, 10.4105]
const MAST_LENGTH = 9.4
/** Fractions of the mast: lower band and gooseneck, forestay and shrouds, upper band, backstay crane. */
const AT_BAND1 = 0.55 / MAST_LENGTH
const AT_HOUNDS = 7.545 / MAST_LENGTH
const AT_BAND3 = 9.25 / MAST_LENGTH
const AT_CRANE = 9.3 / MAST_LENGTH

const BOOM_LENGTH = 3.1
const onMast = (at: number): [number, number, number] => [
  HEEL[0] + at * (MASTHEAD[0] - HEEL[0]),
  0,
  HEEL[2] + at * (MASTHEAD[2] - HEEL[2]),
]
const gooseneck = onMast(AT_BAND1)
// The boom starts square to the mast, as the class data's reference pose has it.
const boomEnd: [number, number, number] = [
  gooseneck[0] - (BOOM_LENGTH * (MASTHEAD[2] - HEEL[2])) / MAST_LENGTH,
  0,
  gooseneck[2] + (BOOM_LENGTH * (MASTHEAD[0] - HEEL[0])) / MAST_LENGTH,
]

const wire4mm = cited(1.25e6, `${classData}: 4 mm 1x19 wire, metal area 9.6e-6 m^2 at an effective 130 GPa`)
// A tackle of n parts is n squared times as stiff as one part of its rope over the tackle's length, and a control here
// is the one span the tackle shortens, so each running line carries its tackle's stiffness.
const mainsheetTackle = cited(1.0e6, `Estimate: 5:1 of 8 mm polyester braid, 2e5 N a part (${classData}: purchase 5)`)
const vangTackle = cited(2.0e6, `Estimate: 16:1 of 6 mm braid, 1.2e5 N a part (${classData}: purchase 16)`)
const backstayTackle = cited(
  7.0e5,
  `${classData}: 3 mm 1x19 wire, 5.4e-6 m^2 at 130 GPa, on a 16:1 cascade stiffer than it`,
)
const rope8mm = cited(2.0e5, 'Estimate: 8 mm polyester double braid, about 1% stretch at 2 kN')
const dacron = {
  arealMass: cited(0.27, `${classData}: woven polyester mainsail cloth`),
  stiffness: cited(2.0e5, 'Estimate: woven polyester sailcloth of this weight, about 1% stretch at 2 kN/m'),
}
const leechTape = cited(3.0e5, 'Estimate: the leech tabling and the cloth beside it, as a band 0.3 m wide of 1e6 N/m')

/** Cloth across a triangle of this straight width when it is cut for this depth: an arc's length, 1 + 8/3 kappa^2. */
const cut = (width: number, depth: number): number => width * (1 + (8 / 3) * depth * depth)

export const hboatRig: RigDefinitionInput = {
  nodes: [
    { id: 'mastHeel', kind: 'hull', position: HEEL },
    { id: 'mastHead', kind: 'hull', position: MASTHEAD },
    { id: 'gooseneck', kind: 'spar', spar: 'mast', at: AT_BAND1 },
    { id: 'hounds', kind: 'spar', spar: 'mast', at: AT_HOUNDS },
    { id: 'mainHead', kind: 'spar', spar: 'mast', at: AT_BAND3 },
    { id: 'crane', kind: 'spar', spar: 'mast', at: AT_CRANE },
    { id: 'transom', kind: 'hull', position: [-3.91, 0, 0.6593] },
    { id: 'boomEnd', kind: 'free', position: boomEnd, mass: 0 },
    { id: 'boomVang', kind: 'spar', spar: 'boom', at: 0.8 / BOOM_LENGTH },
    { id: 'boomSheet', kind: 'spar', spar: 'boom', at: 2.6 / BOOM_LENGTH },
    { id: 'clewIn', kind: 'spar', spar: 'boom', at: 2.8 / BOOM_LENGTH },
    { id: 'clewOut', kind: 'spar', spar: 'boom', at: 3.0 / BOOM_LENGTH },
    { id: 'mainClew', kind: 'slide', from: 'clewIn', to: 'clewOut', control: 'outhaul' },
    { id: 'travellerPort', kind: 'hull', position: [-1.6954, 0.35, 0.45] },
    { id: 'travellerStarboard', kind: 'hull', position: [-1.6954, -0.35, 0.45] },
    { id: 'travellerCar', kind: 'slide', from: 'travellerStarboard', to: 'travellerPort', control: 'traveller' },
    { id: 'jibTack', kind: 'hull', position: [3.4552, 0, 0.8327] },
    { id: 'jibHead', kind: 'free', position: [0.6736, 0, 7.8839], mass: 0.2 },
    { id: 'jibClew', kind: 'free', position: [0.6263, 0, 0.754], mass: 0.2 },
    { id: 'jibTrackAftPort', kind: 'hull', position: [0.5704, 0.85, 0.6876] },
    { id: 'jibTrackForePort', kind: 'hull', position: [0.8704, 0.85, 0.6876] },
    { id: 'jibCarPort', kind: 'slide', from: 'jibTrackAftPort', to: 'jibTrackForePort', control: 'jibCarPort' },
    { id: 'jibTrackAftStarboard', kind: 'hull', position: [0.5704, -0.85, 0.6876] },
    { id: 'jibTrackForeStarboard', kind: 'hull', position: [0.8704, -0.85, 0.6876] },
    {
      id: 'jibCarStarboard',
      kind: 'slide',
      from: 'jibTrackAftStarboard',
      to: 'jibTrackForeStarboard',
      control: 'jibCarStarboard',
    },
  ],
  spars: [
    {
      id: 'mast',
      heel: 'mastHeel',
      tip: 'mastHead',
      mass: 21.6,
      diameter: 0.08,
      flex: {
        support: AT_HOUNDS,
        stiffness: cited(9.1e4, `${classData}: fore-and-aft second moment 1.3e-6 m^4 of aluminium at 70 GPa`),
      },
    },
    { id: 'boom', heel: 'gooseneck', tip: 'boomEnd', mass: 5.6, diameter: 0.09 },
  ],
  lines: [
    { id: 'backstay', path: ['crane', 'transom'], stiffness: backstayTackle, length: { control: 'backstay' } },
    {
      id: 'mainsheet',
      path: ['boomSheet', 'travellerCar'],
      stiffness: mainsheetTackle,
      length: { control: 'mainsheet' },
    },
    { id: 'vang', path: ['boomVang', 'mastHeel'], stiffness: vangTackle, length: { control: 'vang' } },
    // The forestay above the jib's head: the luff below it is the same wire, as the jib's edge A.
    { id: 'forestayTop', path: ['jibHead', 'hounds'], stiffness: wire4mm, length: { fixed: 0.735 } },
    { id: 'jibSheetPort', path: ['jibClew', 'jibCarPort'], stiffness: rope8mm, length: { control: 'jibSheetPort' } },
    {
      id: 'jibSheetStarboard',
      path: ['jibClew', 'jibCarStarboard'],
      stiffness: rope8mm,
      length: { control: 'jibSheetStarboard' },
    },
  ],
  sails: [
    {
      id: 'main',
      corners: { a0: 'gooseneck', b0: 'mainClew', a1: 'mainHead', b1: 'mainHead' },
      edgeA: { attach: 'spar', spar: 'mast', from: AT_BAND1, to: AT_BAND3 },
      edgeB: {
        attach: 'free',
        length: 9.19,
        stiffness: leechTape,
        linearMass: 0.05,
      },
      // The class's girths less the straight triangle from clew to head are roach; the cloth inside the triangle is cut
      // for about a tenth of depth on a straight mast (Estimate: the class rules do not fix the depth).
      girths: [
        { at: 0, length: cut(3.0, 0.06) },
        { at: 0.25, length: cut(2.25, 0.1), roach: 0.24 },
        { at: 0.5, length: cut(1.5, 0.11), roach: 0.35 },
        { at: 0.75, length: cut(0.75, 0.11), roach: 0.27 },
        { at: 0.875, length: cut(0.375, 0.1), roach: 0.17 },
        { at: 1, length: 0, roach: 0.12 },
      ],
      cloth: dacron,
    },
    {
      id: 'jib',
      corners: { a0: 'jibTack', b0: 'jibClew', a1: 'jibHead', b1: 'jibHead' },
      // The luff is the forestay: a little shorter than the span it hangs in, which is the stay's pretension.
      edgeA: { attach: 'free', length: 7.57, stiffness: wire4mm, linearMass: 0.1 },
      // The class leech. It ends a hand's breadth above and inboard of the lead on the side deck, so the short sheet
      // from clew to lead pulls down on the leech or aft on the foot as the car goes forward or aft.
      edgeB: { attach: 'free', length: 7.13, stiffness: leechTape, linearMass: 0.03 },
      girths: [
        { at: 0, length: cut(2.86, 0.09) },
        { at: 1, length: 0 },
      ],
      cloth: dacron,
    },
  ],
  controls: [
    {
      id: 'mainsheet',
      kind: 'line',
      min: 0.75,
      max: 4,
      rest: 0.9,
      rate: cited(1, 'Estimate: a hand hauling a 5:1 tackle'),
    },
    {
      id: 'traveller',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.5,
      rate: cited(1, 'Estimate: a car let run across in a second'),
    },
    { id: 'vang', kind: 'line', min: 0.93, max: 1.6, rest: 1.2, rate: cited(0.1, 'Estimate: a hand on a 16:1 tackle') },
    { id: 'outhaul', kind: 'slide', min: 0, max: 1, rest: 0.7, rate: cited(0.5, 'Estimate: a hand on a 10:1 tackle') },
    {
      id: 'backstay',
      kind: 'line',
      min: 10.25,
      max: 10.55,
      rest: 10.49,
      rate: cited(0.05, 'Estimate: a hand on a 16:1 cascade'),
    },
    {
      id: 'jibSheetPort',
      kind: 'line',
      min: 0.03,
      max: 4,
      rest: 3,
      rate: cited(1, 'Estimate: a hand hauling a sheet'),
    },
    {
      id: 'jibSheetStarboard',
      kind: 'line',
      min: 0.03,
      max: 4,
      rest: 3,
      rate: cited(1, 'Estimate: a hand hauling a sheet'),
    },
    { id: 'jibCarPort', kind: 'slide', min: 0, max: 1, rest: 0.5, rate: cited(1, 'Estimate: a car moved by hand') },
    {
      id: 'jibCarStarboard',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.5,
      rate: cited(1, 'Estimate: a car moved by hand'),
    },
  ],
}
