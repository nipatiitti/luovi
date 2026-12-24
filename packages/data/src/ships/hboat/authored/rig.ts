import type { AuthoredShip, CitedValue } from '@luovi/core'

// The H-boat's rig in the rig contract's vocabulary (ADR 0015, ADR 0016): a base that is always rigged and the jib and
// the spinnaker as sail sets. Positions are the drawing's body frame: x forward from station 5, y to port, z up from the
// construction waterline (KVL). The class model (the owner's H-boat model, read from the plans and rules its sources
// list) gives the mast as a straight spar raked 4.912 degrees, the pose its digitiser solved for Fritz's 136 cm forestay
// mark. The gooseneck, the luff and the boom's fittings are put on the mast's axis, half the 116 mm section forward of
// the aft face the class measures them from. The backstay crane is not: its tip stands off the masthead where A.3.2
// prints it, beyond the head and aft of the section, so the backstay pulls on the lever the plate gives it.

const cited = (value: number, src: string): CitedValue => ({ value, src })

/**
 * The mast heel on the reference surface: CR2022 3.5.2.14 puts the forestay pin 1580 mm forward of station 8, North
 * puts the mast face 2.42 m aft of it, less half the 116 mm section (ORC2020 DiaL); A.4.1 puts the surface 1050 above
 * CWL.
 */
const HEEL: [number, number, number] = [0.992, 0, 1.05]
/** The masthead, 9.4 m up the mast (A.3.2 "~9400") at the class model's 4.912 degree rake. */
const MASTHEAD: [number, number, number] = [0.1874, 0, 10.4105]
/** m, the mast from heel to head: A.3.2 "~9400". */
export const MAST_LENGTH = 9.4
/** m, the mast's section fore and aft: ORC2020 DiaL, 116 mm. */
export const MAST_FORE_AND_AFT = 0.116
/** m, the mast's section athwartships: ORC2020 DiaT, 80 mm. */
export const MAST_ATHWARTSHIPS = 0.08
// Fractions of the mast from the heel.
/** Band 1, the gooseneck and the tack of the main: CR2022 3.5.2.7, 550 above the reference surface. */
const AT_BAND1 = 0.55 / MAST_LENGTH
/** The forestay and upper shroud tang, 50 below band 2: CR2022 3.5.2.12 and 3.5.2.10. The mast is held sideways here. */
const AT_HOUNDS = 7.545 / MAST_LENGTH
/** The head of the main at band 3, its greatest height: CR2022 3.5.2.7, 8700 above band 1 (ORC2020 P 8.70). */
const AT_BAND3 = 9.25 / MAST_LENGTH
/**
 * m up the mast from the heel to the tip of the backstay crane, the plate on the masthead: A.3.2 prints the tip at
 * most 250 above band 3, which is 9.25 up, so the tip is 0.10 beyond the 9.4 masthead. The figure is a class maximum
 * ("max") and the tip is taken at it.
 */
const CRANE_STATION = 9.5
/**
 * m from the mast's axis aft to the crane's tip, square to the mast: A.3.2 prints the tip at most 150 aft of the mast's
 * aft face, a class maximum ("max") taken as the tip's place, and the face is half the section aft of the axis.
 */
const CRANE_AFT = 0.15 + MAST_FORE_AND_AFT / 2
/** The spinnaker pole's ring: CR2022 3.5.4, 950 above band 1. */
const AT_POLE = 1.5 / MAST_LENGTH
/** The spinnaker halyard sheave: CR2022 3.5.2.16, at most 100 above band 2; the class model puts it 80 above. */
const AT_SPINNAKER_HALYARD = 7.675 / MAST_LENGTH
/** The pole's lift sheave: A.3.2 draws it just below the forestay; the class model puts it 150 below the tang. */
const AT_POLE_LIFT = 7.395 / MAST_LENGTH
/** The pole downhaul's cheek block: A.3.2 draws it near the heel; the class model puts it 150 above. */
const AT_POLE_DOWNHAUL = 0.15 / MAST_LENGTH

/** m: CR2022 3.5.3.2, the black band 3000 from the mast, and the class model's 0.1 m end fitting beyond it. */
const BOOM_LENGTH = 3.1
const onMast = (at: number): [number, number, number] => [
  HEEL[0] + at * (MASTHEAD[0] - HEEL[0]),
  0,
  HEEL[2] + at * (MASTHEAD[2] - HEEL[2]),
]
// The crane's tip from the masthead its plate is bolted to: on along the mast and aft square to it.
const craneOffset: [number, number, number] = [
  ((CRANE_STATION - MAST_LENGTH) * (MASTHEAD[0] - HEEL[0]) - CRANE_AFT * (MASTHEAD[2] - HEEL[2])) / MAST_LENGTH,
  0,
  ((CRANE_STATION - MAST_LENGTH) * (MASTHEAD[2] - HEEL[2]) + CRANE_AFT * (MASTHEAD[0] - HEEL[0])) / MAST_LENGTH,
]
const gooseneck = onMast(AT_BAND1)
// The boom starts square to the mast, the class model's measurement pose.
const boomEnd: [number, number, number] = [
  gooseneck[0] - (BOOM_LENGTH * (MASTHEAD[2] - HEEL[2])) / MAST_LENGTH,
  0,
  gooseneck[2] + (BOOM_LENGTH * (MASTHEAD[0] - HEEL[0])) / MAST_LENGTH,
]

const wire4mm = cited(
  1.25e6,
  'Estimate: 4 mm 1x19 stainless (CR2022 3.5.2.9 minimum), metal area 9.6e-6 m^2 at an effective 130 GPa, catalogue values for 316 wire',
)
// A tackle of n parts is n squared times as stiff as one part of its rope over the tackle's length, and a control here
// is the one span the tackle shortens, so each running line carries its tackle's stiffness.
const mainsheetTackle = cited(
  1.0e6,
  'Estimate: 5:1 of 8 mm polyester braid, 2e5 N a part; the class leaves the sheeting free and the class model takes 5:1',
)
const vangTackle = cited(
  2.0e6,
  'Estimate: 16:1 of 6 mm braid, 1.2e5 N a part; Fritz rigs the vang 16:1 outside the boom',
)
const backstayTackle = cited(
  7.0e5,
  'Estimate: 3 mm 1x19 stainless (CR2022 3.5.2.9 minimum), 5.4e-6 m^2 at an effective 130 GPa, on the 16:1 cascade Fritz rigs, stiffer than the wire',
)
const rope8mm = cited(2.0e5, 'Estimate: 8 mm polyester double braid, about 1% stretch at 2 kN')
const rope6mm = cited(1.2e5, 'Estimate: 6 mm polyester braid, about 1% stretch at 1.2 kN')
const clothStiffness = cited(2.0e5, 'Estimate: woven polyester sailcloth of this weight, about 1% stretch at 2 kN/m')
const leechTape = cited(3.0e5, 'Estimate: the leech tabling and the cloth beside it, as a band 0.3 m wide of 1e6 N/m')
const spinnakerTape = cited(5.0e4, 'Estimate: the leech tape of a small spinnaker, about 2% stretch at 1 kN')
const spinnakerTapeMass = cited(0.02, 'Estimate: the leech tape of a small spinnaker and its stitching, about 20 g/m')
const hand = cited(1, 'Estimate: a hand hauling a sheet')

/** Cloth across a triangle of this straight width when it is cut for this depth: an arc's length, 1 + 8/3 kappa^2. */
const cut = (width: number, depth: number): number => width * (1 + (8 / 3) * depth * depth)

type RigBlock = NonNullable<AuthoredShip['rig']>
type RigPart = RigBlock['base']

/** Mast, boom, backstay and mainsail with its sheet, traveller, vang and outhaul: what the boat always carries. */
const base: RigPart = {
  nodes: [
    { id: 'mastHeel', kind: 'hull', position: HEEL },
    { id: 'mastHead', kind: 'hull', position: MASTHEAD },
    { id: 'gooseneck', kind: 'spar', spar: 'mast', at: AT_BAND1 },
    { id: 'hounds', kind: 'spar', spar: 'mast', at: AT_HOUNDS },
    { id: 'mainHead', kind: 'spar', spar: 'mast', at: AT_BAND3 },
    { id: 'crane', kind: 'spar', spar: 'mast', at: 1, offset: craneOffset },
    // The deck and transom joint on the centreline, where the backstay's chainplate is: A.4.1, as the class model
    // reads it.
    { id: 'transom', kind: 'hull', position: [-3.91, 0, 0.6593] },
    { id: 'boomEnd', kind: 'free', position: boomEnd, mass: cited(0, 'The end fitting is in the boom mass') },
    // The vang and mainsheet fittings: A.3.2, about 800 and 2600 from the mast.
    { id: 'boomVang', kind: 'spar', spar: 'boom', at: 0.8 / BOOM_LENGTH },
    { id: 'boomSheet', kind: 'spar', spar: 'boom', at: 2.6 / BOOM_LENGTH },
    // The clew rides the outhaul between 200 inside the black band and the band itself (CR2022 3.5.3.2).
    { id: 'clewIn', kind: 'spar', spar: 'boom', at: 2.8 / BOOM_LENGTH },
    { id: 'clewOut', kind: 'spar', spar: 'boom', at: 3.0 / BOOM_LENGTH },
    { id: 'mainClew', kind: 'slide', from: 'clewIn', to: 'clewOut', control: 'outhaul' },
    // The traveller under the boom's mainsheet fitting, 0.35 m each side: the class leaves the sheeting free (A.2.1)
    // and the class model places it so, wide enough for Fritz's 25 cm to windward. The node is the car's pin: A.2.1
    // draws the track on a beam at seat level with its top 510 above KVL, and the pin stands 20 mm over it (Estimate:
    // the pin height of a ball car of the track's size).
    { id: 'travellerPort', kind: 'hull', position: [-1.6954, 0.35, 0.53] },
    { id: 'travellerStarboard', kind: 'hull', position: [-1.6954, -0.35, 0.53] },
    { id: 'travellerCar', kind: 'slide', from: 'travellerStarboard', to: 'travellerPort', control: 'traveller' },
  ],
  spars: [
    {
      id: 'mast',
      heel: 'mastHeel',
      tip: 'mastHead',
      // Its fittings, spreaders, wires and halyards are mass items.
      mass: cited(
        21.62,
        'Estimate: 9.4 m (A.3.2) of extrusion at 2.30 kg/m, the class model figure over the 2.20 kg/m minimum of CR2022 3.5.2.5 (Selden C116 2.26)',
      ),
      diameter: cited(
        MAST_ATHWARTSHIPS,
        'ORC2020 DiaT: the section is 80 mm athwartships, the width a wind from ahead meets; fore and aft it is 116 (DiaL)',
      ),
      flex: {
        support: AT_HOUNDS,
        stiffness: cited(
          9.1e4,
          'Estimate: fore-and-aft second moment 1.3e-6 m^4, scaled from the Selden C116 section by the class model (no class profile is published), of aluminium at 70 GPa',
        ),
      },
    },
    {
      id: 'boom',
      heel: 'gooseneck',
      tip: 'boomEnd',
      mass: cited(
        5.6,
        'Estimate: the class model 3.1 m at 1.4 kg/m with 1.3 kg of fittings, over the 1.25 kg/m minimum of CR2022 3.5.3.1',
      ),
      diameter: cited(
        0.09,
        'CR2022 3.5.3.1: the boom is 90 +/- 15 mm deep, the class model takes 90; its depth is the width a wind across it meets',
      ),
    },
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
  ],
  sails: [
    {
      id: 'main',
      corners: { a0: 'gooseneck', b0: 'mainClew', a1: 'mainHead', b1: 'mainHead' },
      edgeA: { attach: 'spar', spar: 'mast', from: AT_BAND1, to: AT_BAND3 },
      // The greatest leech, 9190: CR2022 3.6.2.2.
      edgeB: {
        attach: 'free',
        length: 9.19,
        stiffness: leechTape,
        linearMass: cited(
          0.05,
          'Estimate: the leech tabling, two more layers of the 270 g/m^2 cloth about 0.09 m wide, with its tape',
        ),
      },
      // The class model's roach beyond the straight leech: 0.35 at half height and 0.27 at three quarters from the
      // greatest girths (CR2022 3.6.2.3), 0.17 at seven eighths from ORC2020 MUW 0.65, the 0.12 headboard (CR2022
      // 3.6.2.4) and an estimated 0.24 at a quarter; the foot is the 3.00 boom band (ORC2020 E). The cloth inside the
      // triangle is cut for about a tenth of depth on a straight mast (Estimate: the class rules do not fix the depth;
      // the class model's own targets are 10 to 12%).
      girths: [
        { at: 0, length: cut(3.0, 0.06) },
        { at: 0.25, length: cut(2.25, 0.1), roach: 0.24 },
        { at: 0.5, length: cut(1.5, 0.11), roach: 0.35 },
        { at: 0.75, length: cut(0.75, 0.11), roach: 0.27 },
        { at: 0.875, length: cut(0.375, 0.1), roach: 0.17 },
        { at: 1, length: 0, roach: 0.12 },
      ],
      cloth: {
        arealMass: cited(
          0.27,
          'Estimate: woven polyester racing mainsail cloth, the class model takes 270 g/m^2 over the 200 of CR2022 3.6.1.2',
        ),
        stiffness: clothStiffness,
      },
    },
  ],
  // A line control's range and rest are measured against its span with the boom square to the mast, the class model's
  // measurement pose: the mainsheet's 0.85 m from the boom's fitting to the car, the vang's 0.97 m from the boom to the
  // heel and the backstay's 10.57 m from the crane's tip to the transom with the mast straight.
  controls: [
    {
      id: 'mainsheet',
      kind: 'line',
      min: 0.67,
      max: 4,
      rest: 0.82,
      src: 'Estimate: 0.18 m inside the span the tackle near two-blocked, out to 4 m past the 3.9 m span with the boom out square to the hull, and at rest sheeted 3 cm inside the span',
      rate: cited(1, 'Estimate: a hand hauling a 5:1 tackle'),
    },
    {
      id: 'traveller',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.5,
      src: 'Estimate: the whole of the class model track, and at rest the car centred under the boom',
      rate: cited(1, 'Estimate: a car let run across in a second'),
    },
    {
      id: 'vang',
      kind: 'line',
      min: 0.93,
      max: 1.6,
      rest: 1.2,
      src: 'Estimate: hard on 4 cm inside the span, let off 0.63 m past it, and at rest 0.23 m slack so the boom lifts freely',
      rate: cited(0.1, 'Estimate: a hand on a 16:1 tackle'),
    },
    {
      id: 'outhaul',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.7,
      src: 'The whole slide, 200 mm inside the black band to the band (CR2022 3.5.3.2); at rest the clew 6 cm in (Estimate: a little fuller than the light-air 3 cm of North, which a tuning sets)',
      rate: cited(0.5, 'Estimate: a hand on a 10:1 tackle, Fritz rigs 8:1 to 12:1'),
    },
    {
      id: 'backstay',
      kind: 'line',
      min: 10.33,
      max: 10.63,
      rest: 10.57,
      src: 'Estimate: at rest just taut on the span, hard on 0.24 m inside it (3.8 m of tail on the 16:1 cascade Fritz rigs), let off 6 cm slack',
      rate: cited(0.05, 'Estimate: a hand on the 16:1 cascade'),
    },
  ],
}

/** Each jib sheet's span from the clew at its measurement pose to the car in the middle of its track is 0.86 m. */
const jibSheetRange =
  'Estimate: in to 3 cm, the clew at the lead block; out to 4 m, and at rest 3 m, both of which leave the jib free to fly'
const jibCarRange =
  'The whole track, 0.15 m each way of the lead (Estimate: the class model track); at rest the middle, the lead block 2.88 m from the forestay pin (North)'

const jibCloth = {
  arealMass: cited(
    0.25,
    'Estimate: woven polyester single-ply jib cloth, the class model takes 250 g/m^2 over the class minimum of 200 (CR2022)',
  ),
  stiffness: clothStiffness,
}

/**
 * The jib, hanked to the forestay: the stay below its head is the sail's luff, the stay above it a line to the hounds,
 * and a sheet each side through a car on a track on the side deck.
 */
const jib: RigPart = {
  nodes: [
    // The tack 37.5 mm up the forestay from the deck (Fritz 3.5 to 4 cm), the forestay meeting the deck 1580 forward of
    // station 8 (CR2022 3.5.2.14).
    { id: 'jibTack', kind: 'hull', position: [3.4552, 0, 0.8327] },
    // The head 7.58 up the stay (CR2022 3.6.3.2) and the clew in the centreplane, the class model's measurement pose.
    {
      id: 'jibHead',
      kind: 'free',
      position: [0.6736, 0, 7.8839],
      mass: cited(0.2, 'Estimate: the head ring or board, its patches and the halyard shackle'),
    },
    {
      id: 'jibClew',
      kind: 'free',
      position: [0.6263, 0, 0.754],
      mass: cited(0.2, 'Estimate: the clew ring, its patches and the two sheets knotted to it'),
    },
    // Each lead block 2.88 m from the forestay pin (North; Fritz 2.85 to 2.89) on a track 0.15 m each way, 0.85 m out on
    // the side deck (Estimate: the class model's placing outboard of the cabin side).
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
  spars: [],
  lines: [
    // The forestay above the jib's head: the luff below it is the same wire, as the jib's edge A. Its length with the
    // luff's is the stay's 8.355 m (the class model's, from Fritz's 136 cm mark) less its pretension.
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
      id: 'jib',
      corners: { a0: 'jibTack', b0: 'jibClew', a1: 'jibHead', b1: 'jibHead' },
      // The luff is the forestay: 10 mm shorter than the 7.58 span it hangs in (CR2022 3.6.3.2), which is the stay's
      // pretension.
      edgeA: {
        attach: 'free',
        length: 7.57,
        stiffness: wire4mm,
        linearMass: cited(
          0.02,
          'Estimate: the hanks and the luff tape alone, since the forestay wire is in the standing rigging mass item',
        ),
      },
      // The greatest leech, 7.13 (CR2022 3.6.3.2). It ends a hand's breadth above and inboard of the lead on the side
      // deck, so the short sheet from clew to lead pulls down on the leech or aft on the foot as the car goes forward or
      // aft.
      edgeB: {
        attach: 'free',
        length: 7.13,
        stiffness: leechTape,
        linearMass: cited(
          0.03,
          'Estimate: the leech tabling, two more layers of the 250 g/m^2 cloth about 0.06 m wide, with its tape',
        ),
      },
      // The greatest foot, 2.83 (CR2022 3.6.3.2), cut for 9% of depth (Estimate: the class model's targets are 11 to
      // 12% at mid height).
      girths: [
        { at: 0, length: cut(2.83, 0.09) },
        { at: 1, length: 0 },
      ],
      cloth: jibCloth,
    },
  ],
  controls: [
    { id: 'jibSheetPort', kind: 'line', min: 0.03, max: 4, rest: 3, src: jibSheetRange, rate: hand },
    { id: 'jibSheetStarboard', kind: 'line', min: 0.03, max: 4, rest: 3, src: jibSheetRange, rate: hand },
    {
      id: 'jibCarPort',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.5,
      src: jibCarRange,
      rate: cited(1, 'Estimate: a car moved by hand'),
    },
    {
      id: 'jibCarStarboard',
      kind: 'slide',
      min: 0,
      max: 1,
      rest: 0.5,
      src: jibCarRange,
      rate: cited(1, 'Estimate: a car moved by hand'),
    },
  ],
}

/**
 * The spinnaker on its pole, set from starboard: pole to starboard, sheet to port. The head hangs at the halyard
 * sheave, the tack is the end of a pole the guy swings about the mast, the clew is held by the sheet alone, and both
 * leeches are on tape. The class measures the sail flat (CR2022 3.6.4.2): luffs 7.30, half foot 2.40 and half width
 * 2.65 at 3.5 m from the head, which with straight seams is the class model's layout; its shoulders in three dimensions
 * are the cloth's to find.
 */
const spinnaker: RigPart = {
  nodes: [
    { id: 'spinnakerHead', kind: 'spar', spar: 'mast', at: AT_SPINNAKER_HALYARD },
    { id: 'poleHeel', kind: 'spar', spar: 'mast', at: AT_POLE },
    { id: 'poleLiftSheave', kind: 'spar', spar: 'mast', at: AT_POLE_LIFT },
    { id: 'poleDownhaulCheek', kind: 'spar', spar: 'mast', at: AT_POLE_DOWNHAUL },
    // The pole starts level (North: pole horizontal) and 45 degrees off the bow to starboard (Estimate: a broad reach).
    {
      id: 'poleEnd',
      kind: 'free',
      position: [2.5607, -1.6971, 2.5437],
      mass: cited(0, 'The end fitting is in the pole mass'),
    },
    // Estimate: a starting pose to leeward with both luffs and the foot a little slack; the sail settles from it.
    {
      id: 'spinnakerClew',
      kind: 'free',
      position: [0.5, 2.5, 2.6],
      mass: cited(0.1, 'Estimate: the clew ring and patch of a light spinnaker and the sheet snap shackle'),
    },
    // The spinnaker sheet blocks on the aft quarters, 40 mm inboard of the sheer: A.2.1, as the class model reads it.
    { id: 'spinnakerBlockPort', kind: 'hull', position: [-3.011, 0.6984, 0.6394] },
    { id: 'spinnakerBlockStarboard', kind: 'hull', position: [-3.011, -0.6984, 0.6394] },
  ],
  spars: [
    // 2.4 m (A.3.2; ORC2020 SPL 2.415 with its fitting).
    {
      id: 'pole',
      heel: 'poleHeel',
      tip: 'poleEnd',
      mass: cited(2.0, 'Estimate: the class model figure; A.3.2 and CR2022 3.5.4 give the length, not the section'),
      diameter: cited(0.05, 'Estimate: the class model 50 mm tube; the section is not specified'),
    },
  ],
  lines: [
    // The lift ends on the mast, so the pole swings about it at a fixed height: its length is the span from the sheave
    // to the pole's end where it starts. The guy holds the pole aft against the sail and the downhaul down against the
    // lift.
    { id: 'poleLift', path: ['poleEnd', 'poleLiftSheave'], stiffness: rope6mm, length: { fixed: 6.4952 } },
    {
      id: 'poleDownhaul',
      path: ['poleEnd', 'poleDownhaulCheek'],
      stiffness: rope6mm,
      length: { control: 'poleDownhaul' },
    },
    { id: 'guy', path: ['poleEnd', 'spinnakerBlockStarboard'], stiffness: rope6mm, length: { control: 'guy' } },
    {
      id: 'spinnakerSheet',
      path: ['spinnakerClew', 'spinnakerBlockPort'],
      stiffness: rope6mm,
      length: { control: 'spinnakerSheet' },
    },
  ],
  sails: [
    {
      id: 'spinnaker',
      corners: { a0: 'poleEnd', b0: 'spinnakerClew', a1: 'spinnakerHead', b1: 'spinnakerHead' },
      edgeA: { attach: 'free', length: 7.3, stiffness: spinnakerTape, linearMass: spinnakerTapeMass },
      edgeB: { attach: 'free', length: 7.3, stiffness: spinnakerTape, linearMass: spinnakerTapeMass },
      // Twice the half foot and the half width; 3.5 m down a 7.3 m luff is 0.5205 of the height from the foot.
      girths: [
        { at: 0, length: 4.8 },
        { at: 0.5205, length: 5.3 },
        { at: 1, length: 0 },
      ],
      cloth: {
        arealMass: cited(
          0.04,
          'Estimate: spinnaker nylon, the class model takes 40 g/m^2 over the class minimum of 35 (CR2022)',
        ),
        stiffness: cited(3.0e4, 'Estimate: spinnaker nylon, about 3% stretch at 1 kN/m'),
      },
    },
  ],
  // Spans at the starting pose: the guy 5.97 m, the downhaul 2.68 m and the sheet 4.41 m.
  controls: [
    {
      id: 'guy',
      kind: 'line',
      min: 3.6,
      max: 7.2,
      rest: 5.78,
      src: 'Estimate: from 3.6 m, the pole 30 degrees aft of square, to past the 6.6 m that puts it on the forestay; at rest 0.19 m inside the span, as the rig benchmarks first set it',
      rate: hand,
    },
    {
      id: 'poleDownhaul',
      kind: 'line',
      min: 1,
      max: 5,
      rest: 2.78,
      src: 'Estimate: hauled 1.7 m inside the span with the pole level, or let 2.3 m outside it; at rest 0.1 m slack, as the rig benchmarks first set it',
      rate: hand,
    },
    {
      id: 'spinnakerSheet',
      kind: 'line',
      min: 0.5,
      max: 9,
      rest: 4,
      src: 'Estimate: from the clew near the block to past the 8.7 m from the halyard sheave to the block, where the sail streams; at rest 0.41 m inside the span, as the rig benchmarks first set it',
      rate: hand,
    },
  ],
}

export const rig: RigBlock = { base, sailSets: { jib, spinnaker } }
