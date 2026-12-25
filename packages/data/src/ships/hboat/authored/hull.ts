import type { AuthoredShip } from '@luovi/core'

// The H-boat's hull as the class plans print it (Hans Groop 1967), read through the owner's H-boat model, whose
// provenance flags each src repeats: printed on the plan, measured off the scan, derived from printed numbers, or an
// estimate. Body frame: x forward from station 5, y to port, z up from KVL, the construction waterline; the model's
// frame (y up, z to starboard) maps a point (x, y, z) to (x, -z, y) here.

type OffsetsTable = Extract<AuthoredShip['hull']['form'], { kind: 'offsets' }>
type Row = OffsetsTable['rows'][number]

// One printed row of A.1.2 in its own column order: station, deck half-breadth, half-breadths at VL1 to VL7 1/2,
// distances along D1 to D4, heights at the buttocks V 1/2 to V 1 1/2, sheer height, centreline deck height, keel line
// (upper and lower where two are stacked) and the cells printed in brackets.
const row = (
  station: number,
  deck: number,
  waterlines: Row['waterlines'],
  diagonals: Row['diagonals'],
  buttocks: Row['buttocks'],
  sheer: number,
  centrelineDeck: number | null,
  keel: Row['keel'],
  bracketed?: Record<string, number>,
): Row => ({
  station,
  deck,
  waterlines,
  diagonals,
  buttocks,
  sheer,
  centrelineDeck,
  keel,
  ...(bracketed === undefined ? {} : { bracketed }),
})

const diagonalEnds =
  'A.1.2, measured: the table gives distances along the diagonals but not their lines; each starts on the centreline at a waterline and ends on a grid intersection of the body plan, and the angles measured on the 300 dpi scan agree with these ends within 0.3 degrees (model decision D2)'

/** The table of offsets by name, for the ship's dressing, which reads the stations and the deck's heights from it. */
export const offsets: OffsetsTable = {
  kind: 'offsets',
  src: 'A.1.2 table of offsets, printed, every cell verbatim in mm: half-breadths from the centreline, heights from KVL. Station spacing 630 mm printed on A.5.1 ("spacing of design frames"), station 5 at x 0. The stacked keel-line digits at stations 1/2 to 3 1/2, 6 1/2 and 7 are small and read at twice the scan resolution, +/- 2 mm (the model\'s offsetsKeelLineReadings); station 1/2 lower may read -185 for -105',
  unit: 'mm',
  stations: { spacing: 630, origin: 5 },
  waterlines: [
    { id: 'VL1', z: 600 },
    { id: 'VL2', z: 450 },
    { id: 'VL3', z: 300 },
    { id: 'VL4', z: 150 },
    { id: 'KVL', z: 0 },
    { id: 'VL5', z: -150 },
    { id: 'VL6', z: -300 },
    { id: 'VL7', z: -450 },
    { id: 'VL7¼', z: -487.5 },
    { id: 'VL7½', z: -525 },
  ],
  buttocks: [
    { id: 'V½', y: 150 },
    { id: 'V1', y: 300 },
    { id: 'V1½', y: 450 },
  ],
  diagonals: [
    { id: 'D1', from: { y: 0, z: 150 }, to: { y: 450, z: -450 }, src: diagonalEnds },
    { id: 'D2', from: { y: 0, z: 300 }, to: { y: 900, z: -450 }, src: diagonalEnds },
    { id: 'D3', from: { y: 0, z: 450 }, to: { y: 1090, z: -150 }, src: diagonalEnds },
    { id: 'D4', from: { y: 0, z: 600 }, to: { y: 1090, z: 150 }, src: diagonalEnds },
  ],
  // One line per printed row, so the table reads as A.1.2 prints it.
  // prettier-ignore
  rows: [
      row(-1.5, 427, [427, 395, 201, null, null, null, null, null, null, null], [null, 43, 280, 421], [288, 342, null], 633, null, [270]),
      row(-1, 525, [525, 505, 404, null, null, null, null, null, null, null], [null, 166, 394, 524], [196, 239, 346], 625, 640, [174]),
      row(-0.5, 618, [618, 600, 530, 294, null, null, null, null, null, null], [73, 272, 492, 618], [112, 152, 226], 618, 640, [84]),
      row(0, 704, [704, 689, 635, 477, 0, null, null, null, null, null], [162, 363, 580, 705], [33, 74, 135], 612, 639, [0]),
      row(0.5, 782, [782, 768, 724, 605, 300, null, null, null, null, null], [242, 447, 662, 784], [-42, 0, 56], 606, 639, [-78, -105], { VL5: 33 }),
      row(1, 851, [851, 841, 801, 703, 479, null, null, null, null, null], [313, 520, 734, 855], [-111, -67, -12], 602, 639, [-150, -244], { VL5: 62 }),
      row(1.5, 913, [913, 903, 869, 785, 607, 226, null, null, null, null], [376, 585, 799, 919], [-172, -127, -74], 600, null, [-213, -279]),
      row(2, 967, [967, 959, 929, 854, 696, 387, null, null, null, null], [430, 640, 854, 974], [-226, -180, -126], 599, 645, [-270, -322], { VL6: 16 }),
      row(2.5, 1012, [1012, 1005, 978, 912, 772, 503, 71, null, null, null], [477, 686, 903, 1023], [-275, -226, -171], 600, null, [-323, -365], { VL6: 74 }),
      row(3, 1046, [1046, 1042, 1018, 960, 834, 587, 197, null, null, null], [515, 723, 944, 1062], [-317, -265, -207], 601, 652, [-367, -407]),
      row(3.5, 1072, [1072, 1070, 1050, 995, 879, 646, 288, 4, null, null], [544, 752, 977, 1093], [-351, -296, -236], 603, null, [-404, -450]),
      row(4, 1088, [1089, 1089, 1071, 1020, 910, 686, 344, 34, 21, 17], [566, 772, 998, 1115], [-376, -318, -256], 607, 660, [-433]),
      row(4.5, 1092, [1093, 1092, 1078, 1029, 922, 706, 374, 66, 54, 51], [577, 783, 1008, 1123], [-392, -331, -268], 612, null, [-453]),
      row(5, 1085, [1086, 1087, 1069, 1018, 912, 704, 380, 85, 75, 71], [581, 782, 1002, 1114], [-400, -335, -269], 618, 672, [-464]),
      row(5.5, 1064, [1064, 1058, 1036, 982, 874, 674, 368, 92, 80, 76], [576, 771, 975, 1081], [-400, -332, -262], 626, null, [-468]),
      row(6, 1032, [1030, 1015, 985, 925, 817, 623, 338, 79, 65, 58], [563, 747, 932, 1030], [-391, -319, -244], 635, 689, [-463]),
      row(6.5, 993, [989, 965, 924, 857, 745, 558, 297, 44, 28, 14], [543, 713, 879, 970], [-377, -299, -216], 644, null, [-452, -546]),
      row(7, 944, [934, 901, 851, 777, 660, 484, 242, null, null, null], [515, 669, 813, 901], [-352, -267, -174], 655, 710, [-433, -446]),
      row(7.5, 884, [869, 827, 769, 686, 566, 397, 176, null, null, null], [476, 612, 738, 825], [-317, -220, -108], 667, null, [-404]),
      row(8, 818, [796, 745, 678, 588, 466, 304, 96, null, null, null], [424, 545, 668, 743], [-264, -154, -17], 680, 734, [-360]),
      row(8.5, 736, [708, 650, 577, 481, 358, 201, 5, null, null, null], [359, 468, 570, 653], [-192, -60, 108], 695, null, [-304]),
      row(9, 651, [612, 549, 469, 370, 246, 93, null, null, null, null], [285, 384, 478, 560], [-98, 60, 268], 712, 758, [-227]),
      row(9.5, 555, [505, 437, 353, 250, 127, null, null, null, null, null], [199, 291, 380, 459], [25, 218, 476], 729, null, [-126]),
      row(10, 449, [388, 316, 231, 127, 5, null, null, null, null, null], [103, 192, 275, 351], [180, 420, 748], 748, 783, [0]),
      row(10.5, 330, [259, 187, 100, 0, null, null, null, null, null, null], [null, 85, 163, 236], [383, 693, null], 768, 795, [156]),
      row(11, 198, [122, 50, null, null, null, null, null, null, null, null], [null, null, 46, 111], [668, null, null], 789, null, [366]),
    ],
  stem: {
    profile: [
      [3.15, 0],
      [3.465, 0.167],
      [3.665, 0.304],
      [3.78, 0.366],
      [3.854, 0.457],
      [4.0, 0.609],
      [4.16, 0.83],
    ],
    src: 'A.1.1 profile, measured on the mirrored scan (+/- 3% anisotropy); the forefoot is the keel line at station 10 and the points 315 and 630 mm forward of it agree with the keel line printed at stations 10 1/2 and 11 (A.1.2, +156 and +366); the stem head, 1010 mm forward of station 10 and 830 mm above KVL, is printed on A.1.1',
  },
  transom: {
    bottom: [-4.091, 0.281],
    top: [-3.925, 0.652],
    src: "A.2.1 profile, measured (x +/- 25 mm, z +/- 20 mm): retrousse, top forward of bottom, 25 degrees from vertical as A.1.1 prints it; the bottom agrees with the keel line +270 printed at station -1 1/2 (A.1.2), and the stations abaft the transom are the drawing's extended lines (model decision D4)",
  },
}

export const hull: AuthoredShip['hull'] = {
  form: offsets,
  blades: [
    {
      id: 'keel',
      // The iron keel below VL8 and the GRP stub and leading-edge fillet above it that the hull moulding carries, as one
      // blade down from the canoe body (model decisions D5, D6).
      src: "A.1.3 and A.1.2. From the forward end of the root: the keel line at station 7 (upper value, printed), the bottom of the leading-edge fillet at stations 7 and 6 1/2 (lower keel-line values -446 and -546, printed), the leading edge at VL8 1470 mm forward of station 4 (printed), at -0.685 (measured, +/- 3 mm), at VL9 1269 mm forward of station 4 (printed), at the template 870 mm forward of station 4 (printed), round the forward bottom corner to where the flat bottom starts 680 mm forward of station 4 (printed; the corner's quarter ellipse, 0.190 along and 0.100 up, is an estimate), along the bottom 1.300 below KVL (printed waterline spacing) to the trailing edge 270 mm abaft station 4 (printed) and up it to VL8, 99 mm abaft station 4 (printed), where the iron keel meets the stub",
      planform: [
        [1.26, -0.433],
        [1.26, -0.446],
        [0.945, -0.546],
        [0.84, -0.6],
        [0.734, -0.685],
        [0.639, -0.75],
        [0.24, -1.2],
        [0.2363, -1.2195],
        [0.2255, -1.2383],
        [0.208, -1.2556],
        [0.1844, -1.2707],
        [0.1556, -1.2831],
        [0.1227, -1.2924],
        [0.0871, -1.2981],
        [0.05, -1.3],
        [-0.9, -1.3],
        [-0.729, -0.6],
      ],
      halfThickness: {
        value: 0.0825,
        src: "A.1.3, derived: the greatest half thickness of the keel section is printed as 75 mm at VL8 and 90 mm at the template (1.20 times the root ordinates, the plan's thickness law, linear in depth); the hull law holds one value for the whole span, here their mean",
      },
      edgeRadius: { value: 0.01, src: 'A.1.3, printed: the bottom is a flat 20 mm wide; the radius is half of it' },
    },
    {
      id: 'skeg',
      // The deadwood: GRP hull moulding along the centreline from the keel's trailing edge to the rudder (model decision D6).
      src: "A.1.2 and A.1.3. From where the keel's trailing edge meets the deadwood, 62 mm abaft station 4 at -0.450 (A.1.3, printed), along the deadwood's bottom, the lower keel-line values at stations 3 1/2 to 1 (A.1.2, printed), to where it meets the rudder's leading edge (derived, the junction on the rudder's leading-edge line) and the rudder's forward top corner (derived, below)",
      planform: [
        [-0.692, -0.45],
        [-0.945, -0.45],
        [-1.26, -0.407],
        [-1.575, -0.365],
        [-1.89, -0.322],
        [-2.205, -0.279],
        [-2.52, -0.244],
        [-2.6, -0.25],
        [-2.6098, -0.2626],
      ],
      halfThickness: {
        value: 0.017,
        src: "A.1.2, derived: the bracketed half-breadth (16) at VL6 on station 2, 22 mm above the deadwood's bottom, makes a round bottom of 17 mm radius between parallel sides",
      },
    },
    {
      id: 'rudder',
      // The rudder hung since 1972, 151 mm deeper than the earlier blade drawn dash-dot on A.3.3.
      src: 'A.3.3 and A.1.1. From the forward top corner, 225 mm ahead of the stock (derived: where the root line, measured, meets the leading-edge line), down the leading edge (27 degrees from vertical, 359 mm ahead of the stock at KVL, printed; straight within 2 mm, measured), round the 50 mm radius of the forward tip corner (printed) 171 mm abaft the stock (printed), along the tip 1040 mm below KVL (printed) to the trailing edge 447 mm abaft the stock (162 + 114 + 171, printed), and up it (15.4 degrees, 160 mm abaft the stock at KVL, printed) to its top 30 mm below VL5 (printed)',
      planform: [
        [-2.6098, -0.2626],
        [-2.9921, -1.0127],
        [-2.997, -1.0204],
        [-3.0032, -1.0272],
        [-3.0105, -1.0326],
        [-3.0187, -1.0367],
        [-3.0275, -1.0392],
        [-3.0366, -1.04],
        [-3.282, -1.04],
        [-3.042, -0.177],
      ],
      halfThickness: {
        value: 0.02,
        src: 'A.3.3, derived: the greatest half thickness is printed as 25 +/- 2 mm near the root and 15 +/- 1 mm at the tip, linear between; the hull law holds one value for the whole span, here their mean',
      },
      // The whole blade turns, so the hinge is at its forward end. The stock it turns about stands vertical on station
      // 1/2 (x -2.835, A.1.1 and A.3.3, printed) with 18% of the blade's area ahead of it; the hull law turns a blade
      // from its hinge aft and has no pivot inside the turned part (ADR 0014, Open: the hinge moment and free tiller).
      hinge: { from: -2.6098, whole: -2.6098 },
    },
  ],
  deckHeight: {
    value: 0.747,
    src: "A.1.2, derived: the mean of the printed centreline deck heights (689 at station 6 to 795 at station 10 1/2, linear between) over the foretriangle's base, from the mast heel 0.992 forward of station 5 (A.2.1, measured) to the forestay's deck point 1580 mm forward of station 8 (CR2022 3.5.2.14, printed): the deck the jib's foot sweeps",
  },
  // The class model's sailing condition with the main and the jib bent on. It also carries the stowed spinnaker pole,
  // 2.0 kg, which this rig carries only in the spinnaker set.
  designLoad: {
    loadCondition: 'sailing',
    sailSets: ['jib'],
    density: {
      value: 1025,
      src: "The class model floats its loads in sea water of 1025 kg/m^3, the ORC2020 certificate's (model decision D7)",
    },
  },
}

export const checks: AuthoredShip['checks'] = {
  // The class allows 20 mm on the boat; the transom bottom that ends the loft is measured to 25 mm.
  lengthOverall: {
    printed: { value: 8.285, src: 'CR2022 and A.5.1, printed: length overall 8285 +/- 20 mm' },
    tolerance: 0.045,
  },
  // The 20 mm the class allows on the length overall, the only hull tolerance the plans print.
  beam: {
    printed: { value: 2.188, src: 'ORC2020, printed: maximum beam MB 2.188 m' },
    tolerance: 0.02,
  },
  // The certificate prints its draft, 1.26 m, to the centimetre against the drawn 1.300 (A.1.3), which places the
  // level waterline 0.040 below KVL to within 5 mm; at the certificate's immersion of 7.3 kg/mm that is 37 kg.
  displacement: {
    printed: { value: 1456, src: 'ORC2020, printed: displacement 1456 kg in sea water, draft 1.26 m, sink 7.3 kg/mm' },
    tolerance: 37,
    waterline: -0.04,
    density: { value: 1025, src: 'ORC2020, printed: sea water, 1025 kg/m^3' },
  },
}
