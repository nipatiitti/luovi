import type { DressingInput } from '@luovi/core'
import { MAST_ATHWARTSHIPS, MAST_FORE_AND_AFT, MAST_LENGTH } from '../authored/rig.ts'
import { BOOM_DEPTH, BOOM_HEEL } from './spars.ts'
import { EYE_HEIGHT, STEM_PIN } from './wires.ts'

// The H-boat's running rigging hardware: mainsheet and traveller, vang, outhaul, cunningham, main halyard, jib sheets.
//
// Frames. A fitting's origin is its mount point, +x forward, +y to port and +z up out of what it stands on, right
// handed. Under the boom +z is down out of its bottom face and +x runs from heel to tip. A hanging block's origin is its
// head pin: +z points out of the head, away from the load, so the sheaves lie at negative z; +y is the sheaves' axis and
// +x follows. Hence +x is forward on the block under the boom, and aft on the one that stands on the car.
// On the mast +x runs up it, so +y is to port on its after face, to starboard on its fore face and aft on its
// starboard side.

type Fitting = NonNullable<DressingInput['fittings']>[number]

const byEye = 'Estimate: by eye'
/** m, from the mast's axis to its fore and after faces and to its sides. */
const [MAST_FACE, MAST_SIDE] = [MAST_FORE_AND_AFT / 2, MAST_ATHWARTSHIPS / 2]
/** The share of the mast at a height, m, over its heel. */
const upMast = (height: number): number => height / MAST_LENGTH
/** The share of the 3.1 m boom of authored/rig.ts at a distance, m, from the gooseneck. */
const alongBoom = (distance: number): number => distance / 3.1
/** m, half the boom's depth: CR2022 3.5.3.1. */
const BOOM_FACE = BOOM_DEPTH / 2
const blockSource = (part: string): Record<string, string> => ({
  '*': byEye,
  sheaves: part,
  sheaveDiameter: part,
  length: part,
  'head.pin': part,
  grooveRadius: "Estimate: 0.85 of the sheave's radius; the maker gives the outer diameter alone",
  headToSheave:
    "Derived: the maker's length less the cheek's radius below the sheave, and less the becket where there is one",
})

/** What the two blocks share: they are of one family, 57 mm sheaves 18 mm apart between moulded cheeks. */
const carbo57 = {
  kind: 'block',
  body: 'open',
  sheaveDiameter: 0.057,
  grooveRadius: 0.0245,
  pitch: 0.018,
  // The moulded cheeks, a disc round each sheave with a hub, that give the block its outline and its breadth.
  cheek: { radius: 0.032, thickness: 0.003, hubRadius: 0.011, neck: 0.02 },
  // The shackle or swivel post at the head, drawn from the pin down to the neck.
  head: { pin: 0.006, bow: 0.005, width: 0.014 },
  edgeRadius: 0.0015,
  finish: 'compositeBlack',
  // Pins, shackles, becket and rivets are of another material than the body.
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'block' }>>

/**
 * A strap up both sides of the boom and across below it, whose pin holds a block. It is drawn flat, x along the boom and
 * y round it from the middle of the strap's bottom, and folded up.
 */
const boomStrap = {
  kind: 'plate',
  outline: [
    { at: [-0.0125, -0.094], radius: 0.01 },
    { at: [0.0125, -0.094], radius: 0.01 },
    { at: [0.0125, 0.094], radius: 0.01 },
    { at: [-0.0125, 0.094], radius: 0.01 },
  ],
  thickness: 0.003,
  // Several folds. Out from a flat 18 broad under the boom to its bottom edges, then up its flat sides.
  bends: [
    { across: 'x', at: -0.0438, angle: 0.96, radius: 0.004 },
    { across: 'x', at: -0.009, angle: 0.611, radius: 0.004 },
    { across: 'x', at: 0.009, angle: 0.611, radius: 0.004 },
    { across: 'x', at: 0.0438, angle: 0.96, radius: 0.004 },
  ],
  holes: { pin: { at: [0, 0], radius: 0.0035 } },
  // The heads of the rivets that hold it to the boom's sides.
  fixings: {
    radius: 0.0048,
    height: 0.0015,
    at: [
      [0, -0.084],
      [0, -0.066],
      [0, 0.066],
      [0, 0.084],
    ],
  },
  edgeRadius: 0.0008,
  finish: 'stainless',
  src: {
    '*': byEye,
    bends:
      "Derived: round a boom 90 deep and 75 wide (CR2022 3.5.3.1) to the strap's bottom; the 75 waits on the renderer, whose boom has no width of its own yet; the radii by eye",
  },
} satisfies Partial<Extract<Fitting, { kind: 'plate' }>>

/** The 29 mm carbon blocks of the small tackles. */
const carbo29 = {
  kind: 'block',
  body: 'open',
  sheaveDiameter: 0.029,
  grooveRadius: 0.012,
  pitch: 0.014,
  headToSheave: 0.055,
  cheek: { radius: 0.0175, thickness: 0.002, hubRadius: 0.006, neck: 0.012 },
  head: { pin: 0.005, bow: 0.004, width: 0.01 },
  edgeRadius: 0.001,
  finish: 'compositeBlack',
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'block' }>>

/** The 150 Cam-Matic, for rope of 3 to 12 mm. Its frame's +x is the way the rope is hauled through. */
const camMatic = {
  kind: 'camCleat',
  length: 0.065,
  width: 0.032,
  height: 0.03,
  jawHeight: 0.015,
  rope: [0.003, 0.012],
  edgeRadius: 0.0015,
  finish: 'anodisedBlack',
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'camCleat' }>>
const camSource = { '*': 'Harken 150 (catalogue page 66)', edgeRadius: byEye, jawHeight: byEye }

/** The 471 Carbo-Cam, for rope of 3 to 6 mm. */
const microCam = {
  kind: 'camCleat',
  length: 0.048,
  width: 0.024,
  height: 0.022,
  jawHeight: 0.011,
  rope: [0.003, 0.006],
  edgeRadius: 0.001,
  finish: 'compositeBlack',
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'camCleat' }>>
const microCamSource = { '*': 'Harken 471 (catalogue page 66)', edgeRadius: byEye, jawHeight: byEye }

/** A sheave let into the fore face of the mast, its rim a little proud. */
const mastSheave = {
  kind: 'sheaveBox',
  sheaves: 1,
  sheaveDiameter: 0.038,
  grooveRadius: 0.016,
  sheaveAt: [0, 0, -0.012],
  // To port, as everywhere else a sheave stands athwartships.
  axis: [0, -1, 0],
  slotLength: 0.05,
  slotWidth: 0.014,
  edgeRadius: 0.001,
  finish: 'compositeBlack',
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'sheaveBox' }>>
const mastSheaveSource = { sheaveDiameter: 'A.3.2, measured', '*': byEye }

/** A riveted plate that takes the T terminal of a wire of the standing rigging; x runs up the mast. */
const tang = {
  kind: 'plate',
  outline: [
    { at: [-0.044, -0.0135], radius: 0.008 },
    { at: [0.044, -0.0135], radius: 0.008 },
    { at: [0.044, 0.0135], radius: 0.008 },
    { at: [-0.044, 0.0135], radius: 0.008 },
  ],
  thickness: 0.002,
  fixings: {
    radius: 0.004,
    height: 0.0015,
    at: [
      [-0.035, 0],
      [0.022, 0],
      [0.035, 0],
    ],
  },
  edgeRadius: 0.0005,
  finish: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'plate' }>>
const tangSource = { '*': 'Estimate: by eye, 88 by 27 as such plates are sold for this wire' }

/** m, between the two eye bolts of a side, whose places authored/mass.ts holds. */
const EYE_BOLTS = 0.1218
const eyeBolt = {
  kind: 'eye',
  // Thinner than the bolt, for the turnbuckle's fork, which opens 8 mm, to go over it.
  rodRadius: 0.003,
  width: 0.014,
  height: EYE_HEIGHT,
  base: 'bolt',
  // The pin through it lies athwartships.
  normal: [1, 0, 0],
  finish: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'eye' }>>
const eyeBoltSource = { base: 'A.3.4, "Eyebolt 8"', 'mount.offset': 'authored/mass.ts', '*': byEye }

/** A bridge riveted to the mast's side, its feet up and down the mast, whose pin holds a block. */
const mastBridge = {
  kind: 'plate',
  outline: [
    { at: [-0.036, -0.009], radius: 0.006 },
    { at: [0.036, -0.009], radius: 0.006 },
    { at: [0.036, 0.009], radius: 0.006 },
    { at: [-0.036, 0.009], radius: 0.006 },
  ],
  thickness: 0.002,
  bends: [
    { across: 'y', at: -0.024, angle: -0.9, radius: 0.003 },
    { across: 'y', at: -0.008, angle: 0.9, radius: 0.003 },
    { across: 'y', at: 0.008, angle: 0.9, radius: 0.003 },
    { across: 'y', at: 0.024, angle: -0.9, radius: 0.003 },
  ],
  holes: { pin: { at: [0, 0], radius: 0.003 } },
  finish: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'plate' }>>

/** A cheek block on the mast's side that sends a tail aft, high enough for it to clear the hatch runner. */
const mastFootTurn = {
  kind: 'block',
  body: 'cheek',
  base: { size: [0.053, 0.03], corner: 0.012, thickness: 0.0025 },
  height: 0.022,
  sheaves: 1,
  sheaveDiameter: 0.029,
  grooveRadius: 0.012,
  sheaveAt: [0, 0, 0.012],
  cheek: { radius: 0.0165, thickness: 0.002, hubRadius: 0.006, neck: 0 },
  edgeRadius: 0.001,
  finish: 'anodisedBlack',
  metal: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'block' }>>
const mastFootTurnSource = {
  sheaveDiameter: 'Harken 350 (catalogue page 12)',
  'base.size': 'Harken 350, 53 long (catalogue page 12); the breadth Estimate: by eye',
  '*': byEye,
}

const hornCleat = {
  kind: 'hornCleat',
  length: 0.145,
  height: 0.045,
  hornRadius: 0.009,
  base: [0.06, 0.028],
  finish: 'stainless',
} satisfies Partial<Extract<Fitting, { kind: 'hornCleat' }>>
const hornCleatSource = { length: 'A.2.1, measured on the stern one', '*': byEye }

const sideLight = {
  kind: 'lamp',
  length: 0.065,
  width: 0.05,
  height: 0.045,
  edgeRadius: 0.004,
  finish: 'compositeBlack',
} satisfies Partial<Extract<Fitting, { kind: 'lamp' }>>
const sideLightSource = { mount: 'A.2.1, measured', '*': byEye }

export const fittings: Fitting[] = [
  {
    id: 'boomSheetStrap',
    ...boomStrap,
    mount: { spar: 'boom', node: 'boomSheet', face: 'bottom', standOff: 0.065 },
  },
  {
    id: 'boomSheetBlock',
    ...carbo57,
    // The block swivels until its sheaves lie parallel to those of the block its parts lead to. Taking
    // the axis from the boom instead crosses the tackle by more than a right angle once the boom is well out.
    mount: { hang: 'boomSheetStrap.pin', rest: 'hang', turnsTo: 'mainsheetBlock' },
    sheaves: 2,
    headToSheave: 0.089,
    length: 0.142,
    becket: { at: [0, 0, -0.135], inner: 0.006, rod: 0.003 },
    src: {
      ...blockSource('Harken 2603, a swivelling double with becket (catalogue page 15)'),
      becket: "Derived: at the end of the maker's length; its ring Estimate: by eye",
    },
  },
  {
    id: 'travellerTrack',
    kind: 'track',
    mount: { pad: 'padTraveller' },
    width: 0.022,
    height: 0.026,
    length: 1.3,
    holePitch: 0.1,
    // Where the pattern of holes starts, the size of a countersunk head, and the waist of the section, whose
    // grooves hold the car's balls. Without the waist the track is a square bar.
    firstHole: 0.05,
    hole: { radius: 0.005, depth: 0.002 },
    waist: { width: 0.013, from: 0.006, to: 0.017, radius: 0.003 },
    edgeRadius: 0.002,
    finish: 'anodisedBlack',
    src: {
      width: 'Harken 2725, 22 mm high-beam track (catalogue page 104)',
      height: 'A.2.1, measured; the high-beam track is printed as 25 mm (catalogue page 104)',
      length: 'A.2.1, measured: as long as the beam',
      holePitch: 'Harken 2725 (catalogue page 104)',
      firstHole: 'Harken, 50 mm from the end of metric track (catalogue page 104)',
      '*': byEye,
    },
  },
  {
    id: 'travellerCar',
    kind: 'car',
    // The origin is on the top of the track. `length` lies along the track and `width` across it.
    mount: { track: 'travellerTrack', node: 'travellerCar' },
    length: 0.105,
    width: 0.057,
    height: 0.024,
    pinHeight: 0.02,
    // How much of the height stands over the track's top; the rest hangs down both sides of it. Low, for the
    // block lies over on the car when the boom is eased.
    overTrack: 0.004,
    // A place for the end sheaves. Each stands clear of the body, for the control line passes between them.
    endSheaves: { grooveRadius: 0.009, diameter: 0.022, thickness: 0.006, at: 0.066, height: 0.006 },
    // The toggle whose pin holds the block, and the ears that hold the end sheaves.
    toggle: { width: 0.02, length: 0.026, pin: 0.006 },
    ears: { width: 0.022, thickness: 0.002 },
    edgeRadius: 0.004,
    finish: 'anodisedBlack',
    metal: 'stainless',
    src: {
      length: 'Harken 2735, whose 6 mm pin fits the block (catalogue page 105)',
      width: 'The same',
      height: 'The same, "car body height"',
      'toggle.pin': 'The same, "mainsheet block pin"',
      pinHeight: "Derived: the rig puts the pin 20 over the track's top (Estimate there)",
      'endSheaves.at': "Derived: half the car's length, the groove, half a rope and 2 to spare",
      '*': byEye,
    },
  },
  {
    id: 'mainsheetBlock',
    ...carbo57,
    // turnsTo is left out: the car's own athwartships axis holds this block, and the one under the boom follows it.
    mount: { hang: 'travellerCar.pin', rest: 'stand' },
    sheaves: 3,
    headToSheave: 0.071,
    length: 0.103,
    ratchet: true,
    // Abaft the block where the helmsman sits, in line with the rope as it leaves the last sheave. The body is the
    // cleat's own (along the rope, across it, high), the jaw `jawHeight` over its foot, and the arm carries it from
    // the block's head.
    cam: {
      at: [0.075, -0.018, -0.056],
      direction: [0.982, 0, -0.187],
      rope: [0.003, 0.012],
      // The size of the cleat and of its arm.
      body: [0.032, 0.065, 0.03],
      jawHeight: 0.015,
      arm: { width: 0.03, thickness: 0.003 },
    },
    src: {
      ...blockSource('Harken 2140, a swivelling triple ratchet with a 150 Cam-Matic (catalogue page 19)'),
      'cam.body': 'Harken 150 (catalogue page 66)',
      'cam.rope': 'Harken 150 (catalogue page 66)',
      'cam.direction': 'Derived: along the tangent from the last sheave to the jaw, so the rope runs straight through',
      cam: "Estimate: by eye; the maker's arm locks in a range of positions",
    },
  },
  {
    id: 'travellerEnd',
    mirror: true,
    kind: 'block',
    // A cheek block lying on the end of the track: its sheave's axis stands up out of it, and becket and cam are part of
    // the one base. Local frame as the track's: +x forward, +y to port.
    body: 'cheek',
    // A place along a track, in m to port of its middle.
    mount: { track: 'travellerTrack', at: 0.61 },
    // The base along x and y and its thickness, and the height of the whole.
    base: { size: [0.035, 0.087], corner: 0.012, thickness: 0.003 },
    height: 0.028,
    sheaves: 1,
    sheaveDiameter: 0.029,
    grooveRadius: 0.012,
    // A place for the sheave, which on a cheek block does not hang from a head.
    sheaveAt: [0, -0.02, 0.014],
    becket: { at: [-0.013, -0.038, 0.014], inner: 0.0035, rod: 0.002 },
    cheek: { radius: 0.017, thickness: 0.002, hubRadius: 0.006, neck: 0 },
    cam: {
      at: [-0.044, -0.0055, 0.014],
      direction: [-1, 0, 0],
      rope: [0.003, 0.006],
      body: [0.024, 0.048, 0.022],
      jawHeight: 0.011,
      arm: { width: 0.03, thickness: 0.003 },
    },
    edgeRadius: 0.0015,
    finish: 'anodisedBlack',
    metal: 'stainless',
    src: {
      'mount.at': "Derived: the end of the track less half the control's length, with 3.5 of it past the end",
      sheaves: 'Harken 2741, a single sheave with a 471 Carbo-Cam and a dead end (catalogue page 106)',
      sheaveDiameter: 'The same',
      height: 'The same, "height above track"',
      'base.size': 'The same, and the 35 of the 2740 that has no cam',
      'cam.at':
        "Derived: in line with the rope off the sheave, and with half a cleat beyond it 0.056 aft of the middle, inside the maker's 80 across",
      'cam.rope': 'Harken 471, line to 6 mm (catalogue page 106)',
      'cam.body': 'Harken 471 (catalogue page 66)',
      sheaveAt: "Derived: at half the maker's height; along the track Estimate: by eye",
      '*': byEye,
    },
  },

  // The vang, 2 to 1 and then 8 to 1: a strop from the mast's foot over a block under the boom, whose other end carries the
  // upper block of a tackle down to the mast's foot again.
  {
    id: 'boomVangStrap',
    ...boomStrap,
    mount: { spar: 'boom', node: 'boomVang', face: 'bottom', standOff: 0.065 },
  },
  {
    id: 'boomVangBlock',
    kind: 'block',
    body: 'open',
    mount: { hang: 'boomVangStrap.pin', rest: 'hang' },
    sheaves: 1,
    sheaveDiameter: 0.038,
    grooveRadius: 0.016,
    headToSheave: 0.035,
    length: 0.057,
    cheek: { radius: 0.022, thickness: 0.003, hubRadius: 0.008, neck: 0.014 },
    head: { pin: 0.006, bow: 0.004, width: 0.012 },
    edgeRadius: 0.0015,
    finish: 'anodisedBlack',
    metal: 'stainless',
    src: { ...blockSource('Harken 304, a high-strength single (catalogue page 34)'), '*': byEye },
  },
  {
    id: 'vangFloat',
    ...carbo29,
    mount: { float: 'vangStrop' },
    sheaves: 4,
    length: 0.073,
    src: blockSource('Harken 342, two doubles side by side on one shackle (catalogue page 12)'),
  },
  {
    id: 'vangHeelStrap',
    kind: 'plate',
    // A bridge riveted by its two feet to the after face of the mast; y runs across the mast.
    mount: { spar: 'mast', at: upMast(0.07), face: 'aft', standOff: MAST_FACE + 0.018 },
    outline: [
      { at: [-0.0125, -0.05], radius: 0.006 },
      { at: [0.0125, -0.05], radius: 0.006 },
      { at: [0.0125, 0.05], radius: 0.006 },
      { at: [-0.0125, 0.05], radius: 0.006 },
    ],
    thickness: 0.003,
    // Back toward the mast on both sides of the pin, and flat again at the feet.
    bends: [
      { across: 'x', at: -0.034, angle: -1, radius: 0.004 },
      { across: 'x', at: -0.01, angle: 1, radius: 0.004 },
      { across: 'x', at: 0.01, angle: 1, radius: 0.004 },
      { across: 'x', at: 0.034, angle: -1, radius: 0.004 },
    ],
    holes: { pin: { at: [0, 0], radius: 0.003 } },
    edgeRadius: 0.0008,
    finish: 'stainless',
    src: { '*': byEye },
  },
  {
    id: 'vangHeelBlock',
    ...carbo29,
    mount: { hang: 'vangHeelStrap.pin', rest: 'stand' },
    sheaves: 4,
    length: 0.085,
    becket: { at: [0, 0, -0.08], inner: 0.004, rod: 0.002 },
    // Abaft the block, in line with the rope as it leaves the last sheave, as on the mainsheet's lower block.
    cam: {
      at: [0.05, -0.021, -0.0493],
      direction: [0.982, 0, -0.187],
      rope: [0.003, 0.006],
      body: [0.024, 0.048, 0.022],
      jawHeight: 0.011,
      arm: { width: 0.024, thickness: 0.0025 },
    },
    src: {
      ...blockSource('Harken 342 and 343, a double beside a double with becket (catalogue page 12)'),
      becket: "Derived: at the end of the maker's length; its ring Estimate: by eye",
      'cam.rope': 'Harken 471 (catalogue page 66)',
      'cam.body': 'Harken 471 (catalogue page 66)',
      cam: 'Estimate: by eye, on the block so that the rope is hauled aft from the cockpit',
    },
  },
  {
    id: 'vangHeelEye',
    kind: 'eye',
    // The strop's dead end, over the bridge.
    mount: { spar: 'mast', at: upMast(0.13), face: 'aft', standOff: MAST_FACE },
    rodRadius: 0.003,
    width: 0.016,
    height: 0.02,
    base: 'plate',
    finish: 'stainless',
    src: { '*': 'Estimate: by eye, after the Harken 137 eye strap (catalogue page 84)' },
  },

  // The outhaul: a strop from the clew over the boom's end, a tackle inside the boom, and its tail out below.
  {
    id: 'mainClewCar',
    kind: 'eye',
    // The clew's shackle, standing in the groove on top of the boom.
    mount: { node: 'mainClew', offset: [0, 0, BOOM_FACE] },
    rodRadius: 0.003,
    width: 0.014,
    height: 0.02,
    base: 'plate',
    finish: 'stainless',
    src: { 'mount.offset': "Derived: half the boom's depth, CR2022 3.5.3.1", '*': byEye },
  },
  {
    id: 'outhaulEndSheave',
    kind: 'sheaveBox',
    // High in the boom's end, so that the strop runs clear along the boom's top.
    mount: { spar: 'boom', at: alongBoom(3.05), face: 'top', standOff: BOOM_FACE },
    sheaves: 1,
    sheaveDiameter: 0.05,
    grooveRadius: 0.021,
    sheaveAt: [0, 0, -0.018],
    // To port, as everywhere else a sheave stands athwartships.
    axis: [0, -1, 0],
    slotLength: 0.06,
    slotWidth: 0.012,
    edgeRadius: 0.001,
    finish: 'compositeBlack',
    metal: 'stainless',
    src: {
      'mount.at': 'A.3.2, measured',
      sheaveDiameter: 'A.3.2, measured',
      grooveRadius: "Estimate: 0.85 of the sheave's radius",
      sheaveAt: "Derived: the groove's top 3 over the boom's top, so that the strop does not cut the boom",
      '*': byEye,
    },
  },
  {
    id: 'boomOuthaulExit',
    kind: 'sheaveBox',
    mount: { spar: 'boom', at: alongBoom(0.975), face: 'bottom', standOff: BOOM_FACE },
    sheaves: 1,
    sheaveDiameter: 0.029,
    grooveRadius: 0.012,
    sheaveAt: [0, 0, -0.008],
    slotLength: 0.044,
    slotWidth: 0.019,
    plate: { size: [0.064, 0.026], thickness: 0.0015 },
    edgeRadius: 0.0008,
    finish: 'compositeBlack',
    metal: 'stainless',
    src: {
      'mount.at': 'A.3.2, measured',
      sheaveDiameter: 'Harken 287 (catalogue page 29)',
      slotLength: 'Harken 287 (catalogue page 29)',
      slotWidth: 'Harken 287 (catalogue page 29)',
      '*': byEye,
    },
  },
  {
    id: 'outhaulCleat',
    ...camMatic,
    // Under the boom, forward of the exit; hauled forward, toward the mast.
    mount: { spar: 'boom', at: alongBoom(0.9), face: 'bottom', standOff: BOOM_FACE, heading: 3.1416 },
    hang: [0.03, 0, 0.008],
    src: {
      ...camSource,
      mount: 'A.3.2, which draws a horn cleat 0.91 from the gooseneck; a cam, since Fritz has it worked at sea',
      hang: byEye,
    },
  },

  // The cunningham: a strop from the sail's eye through a lead on the mast's starboard side, a tackle of four parts below
  // the boom to the mast's foot, and the tail aft over the cabin top.
  {
    id: 'cunninghamEye',
    kind: 'eye',
    // The rig's luff is on the mast's axis, so the eye stands abaft it, clear of the mast's after face.
    mount: { sail: 'main', edge: 'a', at: 0.032, offset: [-(MAST_FACE + 0.035), 0, 0] },
    rodRadius: 0.003,
    width: 0.018,
    height: 0.024,
    base: 'none',
    finish: 'stainless',
    src: { 'mount.at': 'Estimate: 0.27 m up the luff', '*': byEye },
  },
  {
    id: 'cunninghamLead',
    kind: 'bullseye',
    // It carries the strop down forward of the boom's heel, clear of the boom until the lower shroud stops it.
    mount: { spar: 'mast', at: upMast(0.64), face: 'starboard', standOff: MAST_SIDE, offset: [0, -0.016, 0] },
    bore: 0.01,
    outerDiameter: 0.024,
    height: 0.026,
    lipRadius: 0.004,
    axis: [1, 0, 0],
    finish: 'stainless',
    src: { '*': byEye },
  },
  {
    id: 'cunninghamHook',
    ...carbo29,
    mount: { float: 'cunninghamStrop' },
    sheaves: 2,
    length: 0.073,
    src: blockSource('Harken 342, a double (catalogue page 12)'),
  },
  {
    id: 'cunninghamFootEye',
    ...mastBridge,
    mount: { spar: 'mast', at: upMast(0.12), face: 'starboard', standOff: MAST_SIDE + 0.012, offset: [0, -0.016, 0] },
    src: { '*': byEye },
  },
  {
    id: 'cunninghamFoot',
    ...carbo29,
    mount: { hang: 'cunninghamFootEye.pin', rest: 'stand' },
    sheaves: 1,
    length: 0.078,
    becket: { at: [0, 0, -0.073], inner: 0.004, rod: 0.002 },
    src: {
      ...blockSource('Harken 341, a single with becket (catalogue page 12)'),
      becket: "Derived: at the end of the maker's length; its ring Estimate: by eye",
    },
  },
  {
    id: 'mastFootTurnStarboard',
    ...mastFootTurn,
    mount: { spar: 'mast', at: upMast(0.25), face: 'starboard', standOff: MAST_SIDE, offset: [0, 0.03, 0] },
    src: mastFootTurnSource,
  },
  {
    id: 'cunninghamCleat',
    ...camMatic,
    // Hauled aft and 15 degrees outboard, in line with the rope from the mast.
    mount: { pad: 'padCabinCleatStarboard', heading: 3.3966 },
    src: { ...camSource, 'mount.heading': 'Derived: along the line from mastFootTurnStarboard to the pad' },
  },

  // The main halyard: wire from the head over the masthead and down inside the mast to a hook low on its starboard side.
  {
    id: 'mainHeadShackle',
    kind: 'eye',
    // Abaft the mast, where the head's eye is; the rig's node is on the mast's axis.
    mount: { node: 'mainHead', offset: [-0.067, 0, -0.02] },
    rodRadius: 0.0025,
    width: 0.012,
    height: 0.02,
    base: 'none',
    finish: 'stainless',
    src: { 'mount.offset': "Derived: under the after edge of the masthead's sheave", '*': byEye },
  },
  {
    id: 'mainHalyardSheave',
    kind: 'sheaveBox',
    mount: { spar: 'mast', at: upMast(9.33), face: 'aft', standOff: MAST_FACE },
    sheaves: 1,
    sheaveDiameter: 0.09,
    grooveRadius: 0.04,
    // Far enough aft for the wire to hang clear of the mast.
    sheaveAt: [0, 0, -0.033],
    slotLength: 0.1,
    slotWidth: 0.014,
    edgeRadius: 0.001,
    finish: 'compositeBlack',
    metal: 'stainless',
    src: {
      'mount.at': 'A.3.2, measured',
      sheaveDiameter: 'A.3.2, measured',
      sheaveAt: "Derived: the wire 9 clear of the mast's after face; A.3.2 shows it 15 further forward, to 10",
      '*': byEye,
    },
  },
  {
    id: 'mainHalyardOutlet',
    kind: 'bullseye',
    mount: { spar: 'mast', at: upMast(0.855), face: 'starboard', standOff: MAST_SIDE },
    bore: 0.012,
    outerDiameter: 0.026,
    height: 0.006,
    lipRadius: 0.004,
    // Down and 20 degrees out of the mast.
    axis: [-0.94, 0, 0.342],
    finish: 'stainless',
    src: { 'mount.at': 'A.3.2, measured: 0.305 above band 1', '*': byEye },
  },
  {
    id: 'mainHalyardHooks',
    kind: 'hookPlate',
    mount: { spar: 'mast', at: upMast(0.684), face: 'starboard', standOff: MAST_SIDE, offset: [0, -0.045, 0] },
    length: 0.138,
    width: 0.025,
    thickness: 0.003,
    hooks: 2,
    pitch: 0.07,
    // Long enough to hold the hank outside the cunningham's lead and tackle.
    reach: 0.034,
    // The upper hook holds the wire's eye, the lower one the hank of the tail.
    // The hank hangs forward of the plate, clear of the boom's heel when that is squared out to starboard.
    hang: [-0.035, -0.022, 0.036],
    edgeRadius: 0.0008,
    finish: 'stainless',
    src: {
      mount: 'A.3.2 "Hooks for main halyard", measured',
      length: 'A.3.2, measured',
      width: 'A.3.2, measured',
      hooks: 'A.3.2',
      '*': byEye,
    },
  },

  // The jib's sheeting: a track on each side deck, a winch on each coaming and a cleat below it.
  {
    id: 'jibTrack',
    mirror: true,
    kind: 'track',
    mount: { pad: 'padJibTrack' },
    width: 0.022,
    height: 0.012,
    length: 0.4,
    holePitch: 0.1,
    firstHole: 0.05,
    hole: { radius: 0.005, depth: 0.002 },
    waist: { width: 0.013, from: 0.003, to: 0.008, radius: 0.0015 },
    edgeRadius: 0.001,
    finish: 'anodisedBlack',
    src: {
      width: 'Harken 2751, 22 mm pin-stop track (catalogue page 104)',
      length: 'Derived: the travel of the rig between its nodes and 50 at each end',
      holePitch: 'Harken 2751 (catalogue page 104)',
      '*': byEye,
    },
  },
  {
    id: 'jibCar',
    mirror: true,
    sailSet: 'jib',
    kind: 'car',
    mount: { track: 'jibTrack', node: 'jibCarPort' },
    length: 0.088,
    width: 0.033,
    height: 0.016,
    overTrack: 0.004,
    pinHeight: 0.008,
    toggle: { width: 0.016, length: 0.022, pin: 0.006 },
    edgeRadius: 0.003,
    finish: 'anodisedBlack',
    metal: 'stainless',
    src: {
      length: 'Harken 2750 (catalogue page 108)',
      width: 'Harken 2750 (catalogue page 108)',
      pinHeight: "Derived: the rig puts the node 20 over the plinth, 8 over the track's top",
      '*': byEye,
    },
  },
  {
    id: 'jibCarBlock',
    ...carbo57,
    mirror: true,
    sailSet: 'jib',
    mount: { hang: 'jibCar.pin', rest: 'stand', swivel: true },
    sheaves: 1,
    headToSheave: 0.04,
    length: 0.072,
    cheek: { ...carbo57.cheek, neck: 0.014 },
    src: blockSource('Harken 2750 with its 57 mm block, 84 in all with the car (catalogue page 108)'),
  },
  {
    id: 'jibWinch',
    mirror: true,
    kind: 'winch',
    mount: { pad: 'padWinch' },
    baseDiameter: 0.115,
    drumRadius: 0.034,
    height: 0.09,
    entryHeight: 0.038,
    drumTop: 0.075,
    turn: 'clockwise',
    edgeRadius: 0.003,
    finish: 'stainless',
    src: {
      '*': 'Harken size 8, plain top, B8 (winch catalogue)',
      turn: 'Harken: every winch turns clockwise from above',
      drumTop: byEye,
      edgeRadius: byEye,
    },
  },
  {
    id: 'jibSheetCleat',
    mirror: true,
    ...camMatic,
    // On the coaming's inner face under the winch, hauled down and 17 degrees forward toward the pocket. The pad's +y is up.
    mount: { pad: 'padJibCleat', heading: -1.274 },
    src: { ...camSource, 'mount.heading': 'A.2.1 profile, measured: 17 degrees off upright, within 3' },
  },

  // The spinnaker's lines at the mast: halyard and pole lift come down inside it and out at its foot, forward to their
  // cleats; the pole's downhaul turns on the mast's side and goes aft.
  {
    id: 'poleLiftSheave',
    sailSet: 'spinnaker',
    ...mastSheave,
    mount: { spar: 'mast', node: 'poleLiftSheave', face: 'fore', standOff: MAST_FACE },
    src: { ...mastSheaveSource, mount: 'The rig, after A.3.2' },
  },
  {
    id: 'mastFootSheaves',
    ...mastSheave,
    mount: { spar: 'mast', at: upMast(0.07), face: 'fore', standOff: MAST_FACE },
    sheaves: 2,
    pitch: 0.018,
    slotWidth: 0.034,
    src: { ...mastSheaveSource, mount: 'A.3.2, measured' },
  },
  {
    id: 'poleDownhaulCheek',
    sailSet: 'spinnaker',
    kind: 'block',
    body: 'cheek',
    mount: { spar: 'mast', node: 'poleDownhaulCheek', face: 'port', standOff: MAST_SIDE },
    base: { size: [0.06, 0.042], corner: 0.018, thickness: 0.0025 },
    height: 0.024,
    sheaves: 1,
    sheaveDiameter: 0.038,
    grooveRadius: 0.016,
    sheaveAt: [0, 0, 0.013],
    cheek: { radius: 0.021, thickness: 0.002, hubRadius: 0.007, neck: 0 },
    edgeRadius: 0.001,
    finish: 'anodisedBlack',
    metal: 'stainless',
    src: { mount: 'The rig, after A.3.2', '*': byEye },
  },
  {
    id: 'spinnakerHalyardCleat',
    ...microCam,
    mount: { pad: 'padSpinnakerHalyardCleat' },
    src: microCamSource,
  },
  {
    id: 'poleLiftCleat',
    ...microCam,
    mount: { pad: 'padPoleLiftCleat' },
    src: microCamSource,
  },
  {
    id: 'poleDownhaulCleat',
    ...microCam,
    // Hauled aft.
    mount: { pad: 'padPoleDownhaulCleat', heading: 3.1416 },
    src: { ...microCamSource, 'mount.heading': byEye },
  },

  // The standing rigging's ends. The wires themselves are in wires.ts.
  {
    id: 'backstayCrane',
    kind: 'plate',
    // Upright in the centreplane: x up the mast from its head, y forward.
    mount: { spar: 'mast', at: 1, face: 'port', offset: [0, 0, 0.003] },
    outline: [
      { at: [-0.14, 0.05], radius: 0.01 },
      { at: [-0.14, -0.057], radius: 0.005 },
      { at: [0.09, -0.222], radius: 0.012 },
      { at: [0.115, -0.205], radius: 0.012 },
      { at: [0.01, 0.05], radius: 0.02 },
    ],
    thickness: 0.006,
    holes: { pin: { at: [0.1, -0.208], radius: 0.004 } },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { 'holes.pin': 'The rig, after A.3.2: 150 abaft the mast and 250 over band 3', '*': byEye },
  },
  {
    id: 'upperTang',
    mirror: true,
    ...tang,
    mount: { spar: 'mast', node: 'hounds', face: 'port', standOff: MAST_SIDE + 0.002 },
    src: { ...tangSource, mount: 'The rig, after A.3.2' },
  },
  {
    id: 'forestayTang',
    ...tang,
    mount: { spar: 'mast', node: 'hounds', face: 'fore', standOff: MAST_FACE + 0.002 },
    src: { ...tangSource, mount: 'The rig, after A.3.2' },
  },
  {
    id: 'lowerTang',
    mirror: true,
    ...tang,
    mount: { spar: 'mast', at: upMast(4.07), face: 'port', standOff: MAST_SIDE + 0.002 },
    src: { ...tangSource, mount: 'A.3.2: 3520 above band 1' },
  },
  {
    id: 'spreader',
    mirror: true,
    kind: 'tube',
    mount: { spar: 'mast', at: upMast(4.22), face: 'port', standOff: MAST_SIDE },
    section: [0.018, 0.035],
    // Level, its tip 0.83 m out and 0.19 m abaft the mast's after face; the mast's rake gives it a rise along the mast.
    to: [0.021, -0.247, 0.79],
    tip: 0.02,
    finish: 'spar',
    src: {
      to: "Derived: the spreader's tip in authored/mass.ts, in the frame of the raked mast",
      'mount.at': 'authored/mass.ts, the spreader roots',
      '*': byEye,
    },
  },
  {
    id: 'spreaderBracket',
    mirror: true,
    kind: 'plate',
    mount: { spar: 'mast', at: upMast(4.22), face: 'port', standOff: MAST_SIDE + 0.003 },
    outline: [
      { at: [-0.03, -0.034], radius: 0.008 },
      { at: [0.03, -0.034], radius: 0.008 },
      { at: [0.03, 0.034], radius: 0.008 },
      { at: [-0.03, 0.034], radius: 0.008 },
    ],
    thickness: 0.003,
    fixings: {
      radius: 0.004,
      height: 0.0015,
      at: [
        [-0.022, -0.024],
        [0.022, -0.024],
        [-0.022, 0.024],
        [0.022, 0.024],
      ],
    },
    edgeRadius: 0.0008,
    finish: 'stainless',
    src: { '*': byEye },
  },
  {
    id: 'chainplateUpper',
    mirror: true,
    ...eyeBolt,
    mount: { pad: 'padChainplate', offset: [0, -EYE_BOLTS / 2, 0] },
    src: eyeBoltSource,
  },
  {
    id: 'chainplateLower',
    mirror: true,
    ...eyeBolt,
    mount: { pad: 'padChainplate', offset: [0, EYE_BOLTS / 2, 0] },
    src: eyeBoltSource,
  },
  {
    id: 'stemFitting',
    kind: 'plate',
    // Upright in the centreplane at the forestay's pin: x forward, y down into the deck.
    mount: { point: STEM_PIN, up: [0, 1, 0], offset: [0, 0, 0.002] },
    outline: [
      { at: [-0.032, 0.045], radius: 0.002 },
      { at: [-0.032, -0.012], radius: 0.012 },
      { at: [0.012, -0.014], radius: 0.012 },
      { at: [0.032, 0.045], radius: 0.002 },
    ],
    thickness: 0.004,
    holes: { pin: { at: [0, 0], radius: 0.004 } },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { '*': 'Estimate: by eye; A.2.1 prints "Forestay attached to stem"' },
  },

  // The backstay's lower end: the strop goes down through the transom's rim to blocks below the aft deck, and the tail
  // comes up at the deck's forward edge to its cleat.
  {
    id: 'backstayDeckBush',
    kind: 'bullseye',
    mount: { pad: 'padBackstayGland' },
    bore: 0.01,
    outerDiameter: 0.036,
    height: 0.016,
    lipRadius: 0.004,
    // Along the backstay.
    axis: [0.367, 0, 0.93],
    finish: 'stainless',
    src: { axis: "Derived: from the rig's transom node to its crane", '*': 'Estimate: by eye; Fritz draws it' },
  },
  {
    id: 'backstayExit',
    kind: 'bullseye',
    mount: { pad: 'padBackstayExit' },
    bore: 0.01,
    outerDiameter: 0.026,
    height: 0.012,
    lipRadius: 0.004,
    axis: [0.707, 0, 0.707],
    finish: 'stainless',
    src: { '*': 'Estimate: by eye; Fritz draws it' },
  },
  {
    id: 'backstayCleat',
    ...camMatic,
    mount: { pad: 'padBackstayCleat' },
    src: camSource,
  },

  // The spinnaker's ropes on the quarters: round the block at the rail, forward to the winch and into its cleat.
  {
    id: 'spinnakerBlockPlate',
    mirror: true,
    kind: 'plate',
    // A round plate 55 across with its swivel post in the middle.
    mount: { pad: 'padSpinnakerBlock' },
    outline: [
      { at: [-0.0275, -0.0275], radius: 0.0274 },
      { at: [0.0275, -0.0275], radius: 0.0274 },
      { at: [0.0275, 0.0275], radius: 0.0274 },
      { at: [-0.0275, 0.0275], radius: 0.0274 },
    ],
    thickness: 0.004,
    holes: { pin: { at: [0, 0], radius: 0.003 } },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { mount: 'A.2.1, "Spinnaker sheet blocks"', '*': byEye },
  },
  {
    id: 'spinnakerBlock',
    ...carbo57,
    mirror: true,
    sailSet: 'spinnaker',
    mount: { hang: 'spinnakerBlockPlate.pin', rest: 'stand', swivel: true },
    headToSheave: 0.04,
    length: 0.072,
    cheek: { ...carbo57.cheek, neck: 0.014 },
    sheaves: 1,
    src: blockSource('Harken 57 mm Carbo ratchet on a stand-up base (catalogue)'),
  },
  {
    id: 'snubbingWinch',
    mirror: true,
    kind: 'winch',
    mount: { pad: 'padSnubbingWinch' },
    baseDiameter: 0.09,
    drumRadius: 0.03,
    height: 0.082,
    entryHeight: 0.033,
    drumTop: 0.068,
    turn: 'clockwise',
    edgeRadius: 0.003,
    finish: 'stainless',
    src: {
      '*': 'Harken size 6, B6 (winch catalogue)',
      turn: 'Harken: every winch turns clockwise from above',
      drumTop: byEye,
      edgeRadius: byEye,
    },
  },
  {
    id: 'snubbingCleat',
    mirror: true,
    ...camMatic,
    // Hauled forward and inboard, away from the winch.
    mount: { pad: 'padSnubbingCleat', heading: -0.96 },
    src: { ...camSource, 'mount.heading': 'Derived: along the line from the winch to the cleat' },
  },

  // The jib halyard: inside the mast, out low on its port side to a 2:1 strop with a 4:1 tackle on its end, and the
  // tackle's tail aft to the cabin top's port corner, as the cunningham's to starboard.
  {
    id: 'jibHalyardSheave',
    ...mastSheave,
    mount: { spar: 'mast', at: upMast(7.52), face: 'fore', standOff: MAST_FACE },
    // Deeper than the other sheaves, so that the wire leaves clear behind the forestay, whose tang is just above.
    sheaveAt: [0, 0, -0.018],
    src: { ...mastSheaveSource, 'mount.at': 'A.3.2, measured' },
  },
  {
    id: 'jibHalyardOutlet',
    kind: 'bullseye',
    // Forward on the mast's side, so that the strop below it clears the heel of the boom when that is squared out, and
    // tall, so that it carries the blocks clear of the mast.
    mount: { spar: 'mast', at: upMast(0.92), face: 'port', standOff: MAST_SIDE, offset: [0, 0.04, 0] },
    bore: 0.012,
    outerDiameter: 0.026,
    height: 0.05,
    lipRadius: 0.004,
    axis: [-0.5, 0, 0.866],
    finish: 'stainless',
    src: { '*': 'Estimate: by eye; CR2022 lets the halyard run inside the mast and A.3.2 draws no outlet' },
  },
  {
    id: 'jibHalyardStropBlock',
    ...carbo29,
    sailSet: 'jib',
    mount: { float: 'jibHalyardWire' },
    sheaves: 1,
    length: 0.051,
    src: blockSource('Harken 29 mm Carbo single (catalogue page 12)'),
  },
  {
    id: 'jibHalyardStropEye',
    kind: 'eye',
    mount: { spar: 'mast', at: upMast(0.13), face: 'port', standOff: MAST_SIDE + 0.014, offset: [0, 0.047, 0] },
    rodRadius: 0.0025,
    width: 0.01,
    height: 0.014,
    base: 'plate',
    normal: [1, 0, 0],
    finish: 'stainless',
    src: { '*': byEye },
  },
  {
    id: 'jibHalyardFloat',
    ...carbo29,
    sailSet: 'jib',
    mount: { float: 'jibHalyardStrop' },
    sheaves: 2,
    length: 0.073,
    src: blockSource('Harken 342, a double (catalogue page 12)'),
  },
  {
    id: 'jibHalyardFootEye',
    ...mastBridge,
    mount: { spar: 'mast', at: upMast(0.12), face: 'port', standOff: MAST_SIDE + 0.018, offset: [0, 0.02, 0] },
    src: { '*': byEye },
  },
  {
    id: 'jibHalyardFoot',
    ...carbo29,
    // Off the mast with the rest of the tackle while the jib is down.
    sailSet: 'jib',
    mount: { hang: 'jibHalyardFootEye.pin', rest: 'stand' },
    sheaves: 1,
    length: 0.078,
    becket: { at: [0, 0, -0.073], inner: 0.004, rod: 0.002 },
    src: {
      ...blockSource('Harken 341, a single with becket (catalogue page 12)'),
      becket: "Derived: at the end of the maker's length; its ring Estimate: by eye",
    },
  },
  {
    id: 'mastFootTurnPort',
    ...mastFootTurn,
    mount: { spar: 'mast', at: upMast(0.25), face: 'port', standOff: MAST_SIDE, offset: [0, -0.03, 0] },
    src: mastFootTurnSource,
  },
  {
    id: 'jibHalyardCleat',
    ...camMatic,
    // Hauled aft and 15 degrees outboard, in line with the rope from the mast.
    mount: { pad: 'padCabinCleatPort', heading: 2.8866 },
    src: { ...camSource, 'mount.heading': 'Derived: along the line from mastFootTurnPort to the pad' },
  },
  {
    id: 'jibHalyardHook',
    kind: 'hookPlate',
    sailSet: 'jib',
    // On the fore face, where the hank of the hoisting tail is out of the tackle's way.
    mount: { spar: 'mast', at: upMast(0.72), face: 'fore', standOff: MAST_FACE },
    length: 0.06,
    width: 0.025,
    thickness: 0.003,
    hooks: 1,
    reach: 0.022,
    hang: [0, 0, 0.03],
    edgeRadius: 0.0008,
    finish: 'stainless',
    src: { '*': byEye },
  },

  // The rest of the mast.
  {
    id: 'spinnakerHalyardBail',
    kind: 'eye',
    // A hoop that holds the halyard off the mast.
    mount: { spar: 'mast', node: 'spinnakerHead', face: 'fore', standOff: MAST_FACE },
    sailSet: 'spinnaker',
    rodRadius: 0.003,
    width: 0.018,
    height: 0.052,
    base: 'plate',
    normal: [1, 0, 0],
    finish: 'stainless',
    src: { mount: 'The rig', height: 'CR2022 3.5.2.16, at most 60 before the mast', '*': byEye },
  },
  {
    id: 'poleRing',
    kind: 'eye',
    mount: { spar: 'mast', at: upMast(1.5), face: 'fore', standOff: MAST_FACE },
    rodRadius: 0.004,
    width: 0.03,
    height: 0.03,
    base: 'plate',
    normal: [1, 0, 0],
    finish: 'stainless',
    src: { mount: 'CR2022 3.5.4: 950 above band 1', '*': byEye },
  },
  {
    id: 'gooseneckPlate',
    kind: 'plate',
    mount: { spar: 'mast', node: 'gooseneck', face: 'aft', standOff: MAST_FACE + 0.004 },
    outline: [
      { at: [-0.07, -0.0225], radius: 0.01 },
      { at: [0.07, -0.0225], radius: 0.01 },
      { at: [0.07, 0.0225], radius: 0.01 },
      { at: [-0.07, 0.0225], radius: 0.01 },
    ],
    thickness: 0.004,
    fixings: {
      radius: 0.004,
      height: 0.0015,
      at: [
        [-0.06, 0],
        [0.06, 0],
      ],
    },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { mount: 'The rig, after A.3.2', '*': byEye },
  },
  {
    id: 'gooseneckTongue',
    kind: 'tube',
    // From inside the mast, where the rig's boom turns, into the boom's heel, so that it bridges them at any angle.
    mount: { spar: 'boom', at: 0, face: 'bottom', standOff: 0 },
    section: [0.022, 0.04],
    to: [BOOM_HEEL + 0.005, 0, 0],
    finish: 'stainless',
    src: { to: "Derived: 5 into the boom's heel", '*': byEye },
  },
  {
    id: 'mastStepPlate',
    kind: 'plate',
    mount: { pad: 'padMastStep' },
    outline: [
      { at: [-0.08, -0.055], radius: 0.01 },
      { at: [0.08, -0.055], radius: 0.01 },
      { at: [0.08, 0.055], radius: 0.01 },
      { at: [-0.08, 0.055], radius: 0.01 },
    ],
    thickness: 0.006,
    fixings: {
      radius: 0.006,
      height: 0.003,
      at: [
        [-0.068, -0.043],
        [0.068, -0.043],
        [-0.068, 0.043],
        [0.068, 0.043],
      ],
    },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { '*': byEye },
  },

  // The rest of the boom.
  {
    id: 'boomStop',
    kind: 'plate',
    // Under the gooseneck: it keeps the boom from sliding below band 1.
    mount: { spar: 'mast', at: upMast(0.45), face: 'aft', standOff: MAST_FACE + 0.004 },
    outline: [
      { at: [-0.0125, -0.03], radius: 0.004 },
      { at: [0.0125, -0.03], radius: 0.004 },
      { at: [0.0125, 0.03], radius: 0.004 },
      { at: [-0.0125, 0.03], radius: 0.004 },
    ],
    thickness: 0.004,
    fixings: {
      radius: 0.003,
      height: 0.0015,
      at: [
        [0, -0.02],
        [0, 0.02],
      ],
    },
    edgeRadius: 0.001,
    finish: 'stainless',
    src: { mount: 'CR2022 3.5.2.18 and A.3.2', '*': byEye },
  },
  {
    id: 'mainTack',
    kind: 'eye',
    // As near the mast as its whole plate still stands on the boom.
    mount: { spar: 'boom', at: alongBoom(BOOM_HEEL + 0.032), face: 'top', standOff: BOOM_FACE },
    rodRadius: 0.003,
    width: 0.016,
    height: 0.03,
    base: 'plate',
    // Across the boom's length, for the tack's pin to lie athwartships.
    normal: [0, 1, 0],
    finish: 'stainless',
    src: { mount: 'A.3.2, 17 further aft, onto the boom', '*': byEye },
  },
  {
    id: 'boomEndCap',
    kind: 'tube',
    // From the boom's end out along its axis.
    mount: { spar: 'boom', at: 1, face: 'bottom', standOff: 0 },
    section: [0.075, 0.09],
    to: [0.015, 0, 0],
    finish: 'compositeBlack',
    src: { section: "The boom's own, authored/rig.ts", '*': byEye },
  },

  // Mooring, flag and lights.
  {
    id: 'bowCleat',
    ...hornCleat,
    mount: { pad: 'padBowCleat' },
    src: hornCleatSource,
  },
  {
    id: 'sternCleat',
    ...hornCleat,
    mount: { pad: 'padSternCleat' },
    src: hornCleatSource,
  },
  {
    id: 'bowFairlead',
    mirror: true,
    kind: 'bullseye',
    mount: { pad: 'padFairlead' },
    bore: 0.015,
    outerDiameter: 0.034,
    height: 0.03,
    lipRadius: 0.006,
    opening: 0.01,
    axis: [1, 0, 0],
    at: [0, 0, 0.017],
    finish: 'stainless',
    src: { mount: 'A.2.1, compulsory', '*': byEye },
  },
  {
    id: 'flagstaffHolder',
    kind: 'bullseye',
    mount: { pad: 'padFlagstaff' },
    bore: 0.022,
    outerDiameter: 0.045,
    height: 0.03,
    lipRadius: 0.004,
    // Raked aft, as a staff stands.
    axis: [-0.259, 0, 0.966],
    finish: 'stainless',
    src: { outerDiameter: 'A.2.1, measured', bore: 'A.2.1, measured', '*': byEye },
  },
  {
    id: 'sideLightPort',
    ...sideLight,
    mount: { pad: 'padSideLightPort' },
    lens: 'lensRed',
    src: sideLightSource,
  },
  {
    id: 'sideLightStarboard',
    ...sideLight,
    mount: { pad: 'padSideLightStarboard' },
    lens: 'lensGreen',
    src: sideLightSource,
  },
]
