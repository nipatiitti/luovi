import type { AuthoredShip } from '@luovi/core'

// The tuning guides' settings as far as this rig has a part for them. The mast stands on the hull at its heel and its
// head and is held sideways at the hounds, so what the guides set on the standing rigging (shroud and forestay tensions
// on the Loos gauge, spreader length and sweep, prebend, the forestay mark that sets the rake) has nothing here to act
// on, and the backstay's tension is a running line's. What is left is where the jib's cars stand and, in North's guide,
// the outhaul. The traveller's setting is to windward, which a tuning that serves either tack cannot say.

const north = 'North: the jib lead block 2.88 m from the forestay pin, the middle of the track'
/** The outhaul's slide runs over the last 0.2 m to the black band, so North's distance in from the band is a fraction. */
const outhaul = (fromBand: number, wind: string) => ({
  value: 1 - fromBand / 0.2,
  src: `North: the clew ${String(fromBand * 100)} cm in from the black band ${wind}`,
})

export const tunings: AuthoredShip['tunings'] = {
  northLight: {
    controls: {
      jibCarPort: { value: 0.5, src: north },
      jibCarStarboard: { value: 0.5, src: north },
      outhaul: outhaul(0.03, 'from 0 to 4 knots'),
    },
  },
  northMedium: {
    controls: {
      jibCarPort: { value: 0.5, src: north },
      jibCarStarboard: { value: 0.5, src: north },
      outhaul: outhaul(0.015, 'from 4 to 10 knots'),
    },
  },
  northHeavy: {
    controls: {
      jibCarPort: { value: 0.5, src: north },
      jibCarStarboard: { value: 0.5, src: north },
      outhaul: outhaul(0, 'over 10 knots'),
    },
  },
  fritz: {
    controls: {
      // 2.87 m from the forestay pin is 0.535 of the track from its aft end.
      jibCarPort: {
        value: 0.535,
        src: 'Estimate: the middle of the 2.85 to 2.89 m from the forestay pin that Fritz gives for the jib lead',
      },
      jibCarStarboard: {
        value: 0.535,
        src: 'Estimate: the middle of the 2.85 to 2.89 m from the forestay pin that Fritz gives for the jib lead',
      },
    },
  },
}
