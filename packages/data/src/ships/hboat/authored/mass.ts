import type { AuthoredShip } from '@luovi/core'
import { MAST_ATHWARTSHIPS, MAST_FORE_AND_AFT, MAST_LENGTH } from './rig.ts'

// The H-boat's mass items: the class model's mass budget and the items it computes from its own geometry (decision
// D10), in the drawing's body frame (x forward from station 5, y to port, z up from the construction waterline), each
// inertia about the item's own centre. Mass is counted once (ADR 0016): the mast extrusion, the boom, the sails, the
// pole and the rig's free corners are the rig block's, and the base rig's mast joins every load condition as a rod
// less its bending tip's share, which the rig carries (flexTipMass).
// What the rig vocabulary does not carry is here: the standing rigging's wires, the spreaders, the mast's fittings and
// halyards. The wires, spreaders and halyards are rods the bake computes, hung on the rig block's straight mast where it
// stands at rest, so they follow its rake; their deck ends are the class model's fittings. The corrector lead is what
// the bake solves to bring the weighed boat to the class minimum. The crew is one item on the centreplane that the crew
// control moves between the rails.

/** A tang on the mast's front face is half its fore-and-aft section forward of the axis. */
const FRONT_FACE = MAST_FORE_AND_AFT / 2
/** A shroud tang or spreader root on the mast's side is half its athwartships section out. */
const SIDE = MAST_ATHWARTSHIPS / 2
// Fractions of the mast from its heel, as the rig block measures them.
/** The lower shrouds' tangs: 3520 above band 1 (A.3.2), which is 550 above the heel (CR2022 3.5.2.7). */
const AT_LOWER_TANGS = (0.55 + 3.52) / MAST_LENGTH
/** The spreader roots: the class model's spreader brackets, 4.22 m up the mast from its heel. */
const AT_SPREADERS = 4.22 / MAST_LENGTH
/** 0.08 kg/m: 4 mm 1x19 (CR2022 3.5.2.9) (Estimate: catalogue 316 wire). */
const WIRE_4MM = 0.08

/** y is +1 for the port item and -1 for the starboard one. */
const spreaderTip = (y: 1 | -1): { spar: string; at: number; offset: [number, number, number] } => ({
  spar: 'mast',
  at: AT_SPREADERS,
  offset: [-(FRONT_FACE + 0.19), y * 0.83, 0],
})
/** The class model's eye bolts on the side deck (A.2.1, decision D3), the upper shrouds' aft of the lowers'. */
/** The rudder stock's ends, which the ship's dressing turns the tiller about: the A.3.3 bearing and the tiller head. */
export const RUDDER_STOCK_FOOT: [number, number, number] = [-2.835, 0, -0.49]
export const RUDDER_STOCK_HEAD: [number, number, number] = [-2.835, 0, 0.72]
/** Where the tiller leaves the stock's head. */
export const TILLER_HEEL: [number, number, number] = [-2.835, 0, 0.77]

export const aftEyeBolt = (y: 1 | -1): [number, number, number] => [0.413, y * 1.006, 0.629]
export const forwardEyeBolt = (y: 1 | -1): [number, number, number] => [0.534, y * 0.992, 0.632]

const spreader = (id: string, y: 1 | -1): AuthoredShip['massItems'][number] => ({
  id,
  kind: 'rod',
  path: [{ spar: 'mast', at: AT_SPREADERS, offset: [0, y * SIDE, 0] }, spreaderTip(y)],
  mass: 0.45,
  src: "Estimate: the class model's 0.45 kg aluminium spreader from the mast's side, level, its tip 0.83 m out (Fritz) and 0.19 m abaft the mast's aft face (North, Fritz), as a rod",
})
const upperShroud = (id: string, y: 1 | -1): AuthoredShip['massItems'][number] => ({
  id,
  kind: 'rod',
  path: [{ node: 'hounds', offset: [0, y * SIDE, 0] }, spreaderTip(y), aftEyeBolt(y)],
  linearMass: WIRE_4MM,
  src: "From the tang at the hounds on the mast's side through the spreader tip to the aft eye bolt (A.2.1, decision D3), 4 mm 1x19 (CR2022 3.5.2.9) at 0.080 kg/m (Estimate: catalogue 316 wire), as rods",
})
const lowerShroud = (id: string, y: 1 | -1): AuthoredShip['massItems'][number] => ({
  id,
  kind: 'rod',
  path: [{ spar: 'mast', at: AT_LOWER_TANGS, offset: [0, y * SIDE, 0] }, forwardEyeBolt(y)],
  linearMass: WIRE_4MM,
  src: "From the tang 3520 above band 1 (A.3.2) on the mast's side to the forward eye bolt (A.2.1, decision D3), 4 mm 1x19 (CR2022 3.5.2.9) at 0.080 kg/m (Estimate: catalogue 316 wire), as a rod",
})
const corrector = (
  id: string,
  centre: [number, number, number],
  station: string,
): AuthoredShip['massItems'][number] => ({
  id,
  kind: 'ballast',
  centre,
  radii: [0.15, 0.15, 0.1],
  target: { loadCondition: 'weighed', mass: { value: 1450, src: 'CR2022 3.7.1: the weighed boat at least 1450 kg' } },
  share: 1,
  src: `CR2022 3.7.1 corrector lead under the deck at station ${station}, half of what brings the weighed boat to the 1450 kg minimum (decision D10); radii of gyration (Estimate: the class model's block of lead)`,
})

export const massItems: AuthoredShip['massItems'] = [
  {
    id: 'hullShell',
    mass: 220.1,
    centre: [-0.21, 0, 0.029],
    inertia: { kind: 'radii', radii: [0.75, 2.2, 2.2] },
    src: "Estimate: the class model's mass budget, the offsets' girths times the 2022 laminate schedule (A.3.1): 8.97 kg/m^2 above the joint, 12.8 below, 17.1 on the keel band, and 0.52 m^2 of transom and stem; radii estimated",
  },
  {
    id: 'deckMoulding',
    mass: 199.2,
    centre: [-0.32, 0, 0.72],
    inertia: { kind: 'radii', radii: [0.7, 2.1, 2.1] },
    src: "Estimate: the class model's mass budget, 11.2 m^2 of sandwich at 12.3 kg/m^2 and 5.9 m^2 of single skin at 10.5 (A.3.1), over the 180 kg CR2022 3.2.2 asks; radii estimated",
  },
  {
    id: 'hullDeckJoint',
    mass: 4.5,
    centre: [-0.25, 0, 0.63],
    inertia: { kind: 'radii', radii: [1, 2.3, 2.3] },
    src: "Estimate: the class model's mass budget, 5 mm bolts every 200 mm and mating compound (A.3.1); radii estimated",
  },
  {
    id: 'keelBoltsAndPlates',
    mass: 7,
    centre: [0.065, 0, -0.42],
    inertia: { kind: 'radii', radii: [0.05, 0.35, 0.35] },
    src: "Estimate: the class model's mass budget, seven M16 bolts and 6 mm plates (A.2.1); radii estimated",
  },
  {
    id: 'floors',
    mass: 13,
    centre: [0, 0, -0.38],
    inertia: { kind: 'radii', radii: [0.15, 1, 1] },
    src: "Estimate: the class model's mass budget, eight floors of five layers of 450 g/m^2 mat (A.2.1); radii estimated",
  },
  {
    id: 'mainAccommodationMoulding',
    mass: 36,
    centre: [-0.4, 0, -0.05],
    inertia: { kind: 'radii', radii: [0.6, 0.9, 0.9] },
    src: "Estimate: the class model's mass budget, about 5 m^2 at 6.6 to 9.6 kg/m^2 (A.2.1); radii estimated",
  },
  {
    id: 'fwdAccommodationMoulding',
    mass: 17,
    centre: [2, 0, 0.05],
    inertia: { kind: 'radii', radii: [0.4, 0.5, 0.5] },
    src: "Estimate: the class model's mass budget, about 2.5 m^2 at 6.6 kg/m^2 (A.2.1); radii estimated",
  },
  {
    id: 'aftMouldingAndBulkhead',
    mass: 17,
    centre: [-2, 0, 0.25],
    inertia: { kind: 'radii', radii: [0.5, 0.7, 0.7] },
    src: "Estimate: the class model's mass budget, about 3 m^2 at 5.1 kg/m^2 and the bulkhead (A.2.1); radii estimated",
  },
  {
    id: 'plywoodBulkheads',
    mass: 26,
    centre: [0.4, 0, 0.15],
    inertia: { kind: 'radii', radii: [0.6, 1.6, 1.6] },
    src: "Estimate: the class model's mass budget, about 2.6 m^2 of 12 mm plywood with three layers of 450 g/m^2 tabbing (A.2.1, A.3.5); radii estimated",
  },
  {
    id: 'soleTeak',
    mass: 12,
    centre: [0.1, 0, -0.3],
    inertia: { kind: 'radii', radii: [0.25, 0.6, 0.6] },
    src: "Estimate: the class model's mass budget, 1.2 m^2 of 16 mm teak; radii estimated",
  },
  {
    id: 'joinery',
    mass: 22,
    centre: [0, 0, 0.25],
    inertia: { kind: 'radii', radii: [0.6, 1.2, 1.2] },
    src: "Estimate: the class model's mass budget, shelves, pantry, locker, berth tops, washboards and sliding hatch (A.2.1); radii estimated",
  },
  {
    id: 'beams',
    mass: 6,
    centre: [0.95, 0, 0.95],
    inertia: { kind: 'radii', radii: [0.3, 0.5, 0.5] },
    src: "Estimate: the class model's mass budget, the 90 by 75 ash mast beam and 30 by 75 deck beams (A.3.4, A.3.5); radii estimated",
  },
  {
    id: 'hatches',
    mass: 9,
    centre: [-0.8, 0, 0.6],
    inertia: { kind: 'radii', radii: [0.5, 1.5, 1.5] },
    src: "Estimate: the class model's mass budget, fore hatch, aft stowage, two seat lockers and sole (A.2.1); radii estimated",
  },
  {
    id: 'deckFittings',
    mass: 22,
    centre: [-0.6, 0, 0.8],
    inertia: { kind: 'radii', radii: [0.7, 1.8, 1.8] },
    src: "Estimate: the class model's mass budget, two 2.5 kg winches, cleats, fairleads, tracks, handrails, eye bolts, stem fitting, bearings and light (A.2.1); radii estimated",
  },
  {
    id: 'drainsAndSeacocks',
    mass: 3,
    centre: [-1.6, 0, -0.1],
    inertia: { kind: 'radii', radii: [0.2, 0.3, 0.3] },
    src: "Estimate: the class model's mass budget (A.3.4); radii estimated",
  },
  {
    id: 'keel',
    mass: 725,
    centre: [-0.1077, 0, -0.9297],
    inertia: {
      kind: 'tensor',
      tensor: { xx: 29.0012, yy: 106.7196, zz: 80.0355, xy: -0.0021, xz: -17.3833, yz: 0.0001 },
    },
    src: 'CR2022 3.3.3, 725 kg; centre and inertia from the A.1.3 keel geometry at uniform density, as the class model computes them',
  },
  {
    id: 'rudderBlade',
    mass: 4.7,
    centre: [-2.9312, 0, -0.5659],
    inertia: { kind: 'tensor', tensor: { xx: 0.2436, yy: 0.3189, zz: 0.0762, xy: 0, xz: -0.0934, yz: 0 } },
    src: "Estimate: the class model's blade on the A.3.3 geometry, four layers of 450 g/m^2 mat a side over a foam core; centre and inertia from that geometry",
  },
  {
    id: 'rudderStock',
    kind: 'rod',
    // Its height between the two is the class model's: the head's is estimated.
    path: [RUDDER_STOCK_FOOT, RUDDER_STOCK_HEAD],
    linearMass: 3.878,
    src: "CR2022 3.4.2, 25 mm solid stainless at 7.9 kg/dm^3, 3.878 kg/m, standing vertical on station 1/2 (A.1.1, A.3.3) from the A.3.3 bearing to the tiller head (the head's height estimated), as a rod",
  },
  {
    id: 'tiller',
    kind: 'rod',
    path: [TILLER_HEEL, [-1.835, 0, 0.87]],
    mass: 1.5075,
    src: "Estimate: the class model's tiller and extension, 1.0 m from the stock head rising 0.1 m, as a rod; CR2022 3.4.6 leaves it free",
  },
  {
    id: 'mastFittings',
    mass: 2.9,
    centre: [0.7059, 0, 5.1879],
    inertia: { kind: 'tensor', tensor: { xx: 18.125, yy: 18.125, zz: 0.0073, xy: 0, xz: 0, yz: 0 } },
    src: "Estimate: the class model's tangs, sheaves, spreader brackets, crane (2.0 kg) and turnbuckles and toggles (0.9 kg), spread along the mast below the hounds",
  },
  spreader('spreaderStarboard', -1),
  spreader('spreaderPort', 1),
  {
    id: 'forestay',
    kind: 'rod',
    // The pin 1580 forward of station 8 (CR2022 3.5.2.14) on the deck there (A.1.2), as the class model reads it.
    path: [{ node: 'hounds', offset: [FRONT_FACE, 0, 0] }, [3.47, 0, 0.795]],
    linearMass: WIRE_4MM,
    src: "From the tang at the hounds on the mast's front face to the pin 1580 forward of station 8 (CR2022 3.5.2.14), 4 mm 1x19 (CR2022 3.5.2.9) at 0.080 kg/m (Estimate: catalogue 316 wire), as a rod",
  },
  upperShroud('upperShroudStarboard', -1),
  upperShroud('upperShroudPort', 1),
  lowerShroud('lowerShroudStarboard', -1),
  lowerShroud('lowerShroudPort', 1),
  {
    id: 'backstay',
    kind: 'rod',
    path: [{ node: 'crane' }, { node: 'transom' }],
    linearMass: 0.045,
    src: 'From the crane to the transom, where the rig block runs the backstay, 3 mm 1x19 (CR2022 3.5.2.9) at 0.045 kg/m (Estimate: catalogue 316 wire), as a rod',
  },
  {
    id: 'halyards',
    kind: 'rod',
    path: [{ node: 'mastHeel' }, { node: 'mainHead' }],
    mass: 1.6,
    src: "Estimate: the class model's 1.6 kg of halyards, hoisted, along the mast from its heel to band 3 (CR2022 3.5.2.19 weighs the mast with them), as a rod",
  },
  corrector('correctorStation2', [-1.89, 0, 0.615], '2'),
  corrector('correctorStation8', [1.89, 0, 0.704], '8'),
  {
    id: 'certificateExcess',
    mass: 6,
    centre: [-0.1568, 0, -0.1901],
    inertia: { kind: 'radii', radii: [0, 0, 0] },
    src: "ORC2020 certificate displacement 1456 kg less the 1450 kg weighed boat (CR2022 3.7.1), at the weighed boat's centre of gravity, where the class model's measurement condition puts the whole 1456 kg",
  },
  {
    id: 'anchorAndLine',
    mass: 10,
    centre: [2.9, 0, 0.1],
    inertia: { kind: 'radii', radii: [0.15, 0.15, 0.15] },
    src: "CR2022 4.2, an anchor of at least 7 kg and 30 m of 12 mm line at about 0.1 kg/m (Estimate: the line's weight); the class model's stowage in the forepeak and radii are estimates",
  },
  {
    id: 'paddleBucketAndBuoyancyAids',
    mass: 8,
    centre: [-0.5, 0, 0],
    inertia: { kind: 'radii', radii: [0.3, 0.5, 0.5] },
    src: "Estimate: the class model's paddle, bucket and buoyancy aids that CR2022 4.2 requires, stowed amidships",
  },
  {
    id: 'crew',
    mass: 300,
    centre: [-1.2167, 0, 0.78],
    inertia: { kind: 'tensor', tensor: { xx: 27, yy: 105.1667, zz: 105.1667, xy: 0, xz: 0, yz: 0 } },
    src: "Estimate: three crew of 100 kg (CR2022 4.1 allows two to four), at the class model's hiking positions (helm 1.85, trimmer 1.20 and bow 0.60 m aft of station 5, 0.78 m up) brought to the centreplane, each a 0.3 m radius of gyration",
  },
]
