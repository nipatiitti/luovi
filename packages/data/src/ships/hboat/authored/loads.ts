import type { AuthoredShip } from '@luovi/core'

// The H-boat's load conditions, as the class model has them. Each also carries the base rig's mast, fixed to the hull
// at both ends, as a rod less the share its bending tip swings with, a third of the mast's mass above the hounds, which
// the rig carries at the masthead (flexTipMass, ADR 0016); the boom, sails and pole load the hull through the rig, so the
// weighed boat's items and mast come to the class model's 1450 kg less its 5.6 kg boom.

/**
 * What the class weighs (CR2022 3.7.2): hull, keel, rudder, tiller, mast with its standing rigging and halyards, boom,
 * fittings and the corrector lead that brings it to the 1450 kg minimum (CR2022 3.7.1).
 */
const weighed = [
  'hullShell',
  'deckMoulding',
  'hullDeckJoint',
  'keelBoltsAndPlates',
  'floors',
  'mainAccommodationMoulding',
  'fwdAccommodationMoulding',
  'aftMouldingAndBulkhead',
  'plywoodBulkheads',
  'soleTeak',
  'joinery',
  'beams',
  'hatches',
  'deckFittings',
  'drainsAndSeacocks',
  'keel',
  'rudderBlade',
  'rudderStock',
  'tiller',
  'mastFittings',
  'spreaderStarboard',
  'spreaderPort',
  'forestay',
  'upperShroudStarboard',
  'upperShroudPort',
  'lowerShroudStarboard',
  'lowerShroudPort',
  'backstay',
  'halyards',
  'correctorStation2',
  'correctorStation8',
]

export const loadConditions: AuthoredShip['loadConditions'] = {
  weighed: { items: weighed },
  /** The ORC2020 certificate's 1456 kg, where the class model floats the boat to check its lines (decision D7). */
  certificate: { items: [...weighed, 'certificateExcess'] },
  /** The weighed boat with the gear CR2022 4.2 requires and a crew of three, sailing. */
  sailing: { items: [...weighed, 'anchorAndLine', 'paddleBucketAndBuoyancyAids', 'crew'] },
}
