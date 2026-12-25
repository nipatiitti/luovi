import type { DressingInput } from '@luovi/core'
import { aftEyeBolt, forwardEyeBolt } from '../authored/mass.ts'

// Where the fittings stand, before the fittings themselves: a pad with nothing on it yet draws nothing.

const byEye = 'Estimate: by eye'
/** Half the length of the mainsheet track and of the beam under it: A.2.1 plan. */
const TRACK_REACH = 0.65
const [aftX, aftY] = aftEyeBolt(1)
const [foreX, foreY] = forwardEyeBolt(1)

// Places a fitting stands on. A pad gives two coordinates, and its surface gives the third and the normal, so a pad
// cannot leave its surface. `along` is a line, for a track.
export const pads: NonNullable<DressingInput['pads']> = [
  { id: 'padMastStep', on: 'mastPlinth', from: 'above', at: { node: 'mastHeel' }, src: { '*': 'The rig' } },
  {
    id: 'padWinch',
    mirror: true,
    on: 'winchPedestal',
    from: 'above',
    at: [-1.53, 0.78],
    src: { '*': 'A.2.1, measured' },
  },
  {
    // The port coaming's inner face looks inboard, so it is seen from starboard; the seat fronts below likewise.
    id: 'padJibCleat',
    mirror: true,
    on: 'coamingInner',
    from: 'starboard',
    at: [-1.53, 0.66],
    src: { '*': 'A.2.1 profile, measured' },
  },
  {
    id: 'padTraveller',
    on: 'travellerBeam',
    from: 'above',
    along: [
      [{ node: 'travellerCar', axis: 'x' }, -TRACK_REACH],
      [{ node: 'travellerCar', axis: 'x' }, TRACK_REACH],
    ],
    src: { '*': 'The rig and A.2.1' },
  },
  {
    id: 'padJibTrack',
    mirror: true,
    on: 'jibTrackPlinth',
    from: 'above',
    along: [{ node: 'jibTrackAftPort' }, { node: 'jibTrackForePort' }],
    src: { '*': 'The rig' },
  },
  {
    id: 'padChainplate',
    mirror: true,
    on: 'chainplatePlinth',
    from: 'above',
    along: [
      [aftX, aftY],
      [foreX, foreY],
    ],
    src: { '*': 'The shroud ends of authored/mass.ts, A.2.1' },
  },
  {
    id: 'padBackstayCleat',
    on: 'aftDeckTop',
    from: 'above',
    at: [-2.6, 0.07],
    src: { '*': 'Estimate: by eye; Fritz draws it' },
  },
  {
    id: 'padBackstayExit',
    on: 'aftDeckTop',
    from: 'above',
    at: [-2.64, 0.07],
    src: { '*': 'Estimate: by eye; Fritz draws it' },
  },
  // On the rim and not on the strip: the rig's node lies within the rim's 40 mm.
  { id: 'padBackstayGland', on: 'transomRim', from: 'above', at: { node: 'transom' }, src: { '*': 'The rig' } },
  // Two pads and not a mirrored one: the ropes on them are not a pair.
  {
    id: 'padCabinCleatPort',
    on: 'sprayLedge',
    from: 'above',
    at: [-0.43, 0.42],
    src: { '*': 'A.2.1 plan, measured' },
  },
  {
    id: 'padCabinCleatStarboard',
    on: 'sprayLedge',
    from: 'above',
    at: [-0.43, -0.42],
    src: { '*': 'A.2.1 plan, measured' },
  },
  // Two pads and not a mirrored one: the lamps on them have lenses of their own colours.
  {
    id: 'padSideLightPort',
    on: 'cabinSide',
    from: 'port',
    at: [-0.55, 0.82],
    src: {
      '*': 'A.2.1 plan, x measured, at the outline of the cabin side; the height Estimate: on the flat under the shoulder',
    },
  },
  {
    id: 'padSideLightStarboard',
    on: 'cabinSide',
    from: 'starboard',
    at: [-0.55, 0.82],
    src: {
      '*': 'A.2.1 plan, x measured, at the outline of the cabin side; the height Estimate: on the flat under the shoulder',
    },
  },
  { id: 'padSternCleat', on: 'deckStripAft', from: 'above', at: [-3.695, 0], src: { '*': 'A.2.1, measured' } },
  { id: 'padBowCleat', on: 'deckStripForward', from: 'above', at: [3.63, 0], src: { '*': 'A.2.1, measured' } },
  {
    id: 'padFairlead',
    mirror: true,
    on: 'deck',
    from: 'above',
    at: [3.98, 0.035],
    src: { '*': 'A.2.1, "35" printed; the x measured' },
  },
  {
    id: 'padFlagstaff',
    on: 'transomRim',
    from: 'above',
    at: [-3.903, 0.22],
    src: { '*': 'A.2.1, measured, centred on the rim' },
  },
  {
    id: 'padFootstrapAft',
    mirror: true,
    on: 'wellSide',
    from: 'starboard',
    at: [-2.5, 0.4],
    src: { '*': 'Estimate: by eye; hwiki (Roikkumaremmit) anchors the straps on the seat fronts' },
  },
  {
    id: 'padFootstrapForward',
    mirror: true,
    on: 'wellSide',
    from: 'starboard',
    at: [-0.82, 0.41],
    src: { '*': 'Estimate: by eye; hwiki (Roikkumaremmit) anchors the straps on the seat fronts' },
  },
  // For the spinnaker set. The surfaces are there without it, so the places are too.
  { id: 'padSpinnakerHalyardCleat', on: 'cabinTop', from: 'above', at: [1.22, 0.05], src: { '*': byEye } },
  { id: 'padPoleLiftCleat', on: 'cabinTop', from: 'above', at: [1.22, -0.05], src: { '*': byEye } },
  { id: 'padPoleDownhaulCleat', on: 'cabinTop', from: 'above', at: [0.6, 0.07], src: { '*': byEye } },
  {
    id: 'padSnubbingWinch',
    mirror: true,
    on: 'aftDeckTop',
    from: 'above',
    at: [-2.67, 0.33],
    src: { '*': 'A.2.1, measured; not compulsory there' },
  },
  {
    id: 'padSnubbingCleat',
    mirror: true,
    on: 'aftDeckTop',
    from: 'above',
    at: [-2.6, 0.23],
    src: { '*': 'A.2.1, measured; not compulsory there' },
  },
  {
    id: 'padSpinnakerBlock',
    mirror: true,
    on: 'spinnakerBlockPlinth',
    from: 'above',
    at: { node: 'spinnakerBlockPort' },
    src: { '*': 'The rig' },
  },
]
