import type { Blade } from './contracts/ship.ts'
import { max, min, sqrt } from './math/index.ts'

// What a blade's contract leaves to the hull law (ADR 0014, ADR 0016): its thickness form along the chord and the share
// of it that turns about its hinge. sim-hull floats and turns the blade by them, tool-bake's hydrostatics integrate the
// same volume, and render-ship draws the same foil, so the three cannot drift apart.

/**
 * The thickness form along a blade's chord, c from its leading edge 0 to its trailing edge 1, peaking at 1 a third of
 * the way aft: sqrt(c) (1 - c) normalised by its maximum, 2 / (3 sqrt 3). A blunt nose and a fine trailing edge like a
 * foil's, as the reference's gen_hulls.mjs foilShape. Its mean over the chord is 0.69 of the peak, as a NACA four-digit
 * section's is 0.69 and the H-boat keel's printed root section's (A.1.3) is 0.66.
 */
export const bladeThicknessForm = (c: number): number =>
  c <= 0 || c >= 1 ? 0 : ((3 * sqrt(3)) / 2) * sqrt(c) * (1 - c)

/** m: a hinge whose `whole` is its `from` turns everything aft of it, ramping up over this much of the chord. */
const SINGLE_HINGE_SPAN = 1e-6

/** 0 to 1, the share of a hinged blade that turns at body x: none forward of `from`, whole aft of `whole`. */
export const hingeShare = (hinge: NonNullable<Blade['hinge']>, x: number): number => {
  const span = hinge.whole - hinge.from
  return min(1, max(0, (x - hinge.from) / (span === 0 ? -SINGLE_HINGE_SPAN : span)))
}
