// The empirical constants of the sail section law (ADR 0015). The law itself is theory: thin-aerofoil lift on the
// section's own camber, a separated-plate normal force, and one attachment number that fades the first into the second.
// What theory does not give is how much of the camber's lift a thin, sharp-edged section really carries, where it lets go
// and how hard a stalled plate is pushed; those are measured, and they live here.
//
// The cambered-section figures rest on Milgram 1971 (NASA CR-1767), whose curves are printed as figures only. They were
// read from the page images of figures 6a, 6b, 7a, 8a and 8b (the NACA 65 mean line, a circular arc, at 12%, 15% and 18%
// camber): the lift curve has a knee at 1.5, 3 and 5.5 degrees where the lift is 1.36, 1.68 and 2.0, climbs at about
// half the thin-aerofoil slope to 2.04 at 18 degrees, 2.27 at 20 and 2.5 at 22, and does not fall away up to 24; the
// drag is 0.05 and 0.10 at the knee for 12% and 18% and 0.8 at 24 degrees for both. The flat plate is Boutet,
// Dimitriadis and Amandolese 2020 (J. Fluids Struct. 93, 102852, table 7 and equations 19 to 21): 0.72 at 8 degrees,
// 0.82 at 14 and 0.90 at 20. The constants below were fitted to those points together and follow the lift within 0.1
// from the knee to 10 degrees. Past that the measured sections, held between walls, carry up to a quarter more than
// this law: a term that followed them there put the whole H-boat rig a fifth above the full-scale forces of Masuyama et
// al. 2009 when sheeted too hard, so it was left out. The first fit of this file, to maximum lift read second hand,
// was 0.3 low in lift near the knee and put the knee of the 12% section at 9 degrees.
import type { CitedValue } from '@luovi/core'

export interface SailAeroTable {
  /**
   * The camber at which a thin section carries half of its thin-aerofoil lift: the share carried is 1 / (1 + camber /
   * this), camber being depth over chord.
   */
  readonly camberHalfLift: CitedValue
  /** The ideal angle of a thin arc, rad, over the square of its camber. */
  readonly idealAngleRise: CitedValue
  /** rad above its ideal angle at which a flat section is fully stalled; it starts to let go at the ideal angle. */
  readonly stallRange: CitedValue
  /** rad added to stallRange per unit of camber. */
  readonly stallRangeCamber: CitedValue
  /** The deepest camber the fitted terms were measured at. */
  readonly deepestMeasuredCamber: CitedValue
  /** Chord lengths of travel over which a section that has let go takes hold again. */
  readonly attachmentLag: CitedValue
  /** Chord lengths of travel over which a section lets go once it is past its stall angle. */
  readonly separationLag: CitedValue
  /** Share of a change in attached lift that the wake it sheds holds back at first. */
  readonly wakeShare: CitedValue
  /** Chord lengths of travel over which the shed wake lets that share go. */
  readonly wakeLag: CitedValue
  /** Normal-force coefficient of a plate square to the flow, aspect ratio 1 to 5. */
  readonly plateNormalForce: CitedValue
  /** The two constants of the plate's normal force at other angles: C_N = C_N90 sin a / (A + B sin a). */
  readonly plateShapeA: CitedValue
  readonly plateShapeB: CitedValue
  /** Gain of a separated section's force per unit of camber when the wind blows into its hollow. */
  readonly cupGain: CitedValue
  /** Skin friction coefficient of one face of the cloth, on its area. */
  readonly skinFriction: CitedValue
  /** Form drag of a cambered section at its ideal angle, per unit of camber times the lift share it has lost. */
  readonly camberFormDrag: CitedValue
  /** Drag coefficient of slack, flapping cloth, on its area. */
  readonly flagDrag: CitedValue
  /** Drag coefficient of a spar or wire square to the flow, on diameter times length. */
  readonly cylinderDrag: CitedValue
  /** Growth of a stalled sail's wake radius per unit of distance downwind. */
  readonly wakeGrowth: CitedValue
}

const milgram = 'Milgram 1971, NASA CR-1767, figures 6 to 8 read from the page images'

export const sailAero: SailAeroTable = {
  camberHalfLift: {
    value: 0.4,
    src: `Estimate: fitted to the lift at the knee of the lift curve, 0.81, 0.76 and 0.71 of thin-aerofoil theory at 12%, 15% and 18% camber; ${milgram}`,
  },
  idealAngleRise: {
    value: 2.5,
    src: `Estimate: fitted to the knee of the lift curve at 1.5, 3 and 5.5 degrees for 12%, 15% and 18% camber (${milgram}) and the ideal angle of 9 degrees of a 25% arc (Collie 2006, PhD thesis, University of Auckland, chapter 6 summary); the fit gives 2.1, 3.2, 4.6 and 9.0`,
  },
  stallRange: {
    value: 0.4,
    src: `Estimate: 23 degrees, fitted with stallRangeCamber to the lift and drag curves from the knee to 24 degrees; ${milgram}, and the flat plate of Boutet, Dimitriadis and Amandolese 2020, J. Fluids Struct. 93, 102852. Collie 2006 finds two-dimensional sail sections fully separated about 15 degrees past their ideal angle`,
  },
  stallRangeCamber: {
    value: 0.5,
    src: `Estimate: fitted with stallRange; ${milgram}`,
  },
  deepestMeasuredCamber: {
    value: 0.18,
    src: 'Milgram 1971, NASA CR-1767: the deepest section tested. The terms fitted to camber are held at this depth beyond it',
  },
  attachmentLag: {
    value: 4,
    src: 'Boutet, Dimitriadis and Amandolese 2020, J. Fluids Struct. 93, 102852, table 7: the Leishman-Beddoes separation lag T_f of a flat plate is 8.2 semi-chords, 4.1 chords',
  },
  separationLag: {
    value: 1,
    src: 'Estimate: one chord of travel. A sharp leading edge separates at the edge with no boundary layer to delay it, and the stream carries the separated flow over the chord in about one chord of travel; Leishman and Beddoes 1989, J. Am. Helicopter Soc. 34(3), 3-17, quicken their lag in the same sense once the leading-edge vortex is shed. Chosen with attachmentLag so that the H-boat jib flogs only when let fly on a broad reach (ADR 0015)',
  },
  wakeShare: {
    value: 0.5,
    src: 'Wagner 1925, Z. angew. Math. Mech. 5, 17-35: after a step in incidence a thin section carries half of its final lift at once; the same limit in Theodorsen 1935, NACA Report 496',
  },
  wakeLag: {
    value: 2.5,
    src: "Estimate: one exponential in place of the two of R. T. Jones 1940, NACA Report 681 (1 - 0.165 exp(-0.0455 s) - 0.335 exp(-0.3 s), s in semi-chords), set to give Theodorsen's lift deficiency near a reduced frequency of 0.5, where Gerhardt, Flay and Richards 2011, J. Fluid Mech. 668, 551-581, and Persson, Larsson and Finnsgard 2024, Ocean Eng. 299, 117311, put yachts pitching in waves",
  },
  plateNormalForce: {
    value: 1.2,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, chapter 3: 1.17 for a square plate, rising slowly to about 1.2 at aspect ratio 5; the value of the hull law (ADR 0014 reference model, CD_PLATE)',
  },
  plateShapeA: {
    value: 0.4,
    src: `Estimate: fitted to the lift and drag past the knee; ${milgram}. Hoerner 1965, chapter 3, gives 0.56 for Kirchhoff's free-streamline shape, which leaves a flat plate at 20 degrees short of the 0.90 measured by Boutet, Dimitriadis and Amandolese 2020`,
  },
  plateShapeB: {
    value: 0.6,
    src: 'One less plateShapeA, so that the force square to the flow is plateNormalForce',
  },
  cupGain: {
    value: 0.4,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, chapter 3: a hemispherical cup open to the flow drags 1.42 against 1.17 for the disc, and a half cylinder 2.3 against 1.98 for the strip, so a half circle of camber 0.5 gains about a fifth',
  },
  skinFriction: {
    value: 0.004,
    src: 'Estimate: turbulent flat plate at a chord Reynolds number near 1e6, Schlichting, Boundary-Layer Theory, 0.074 Re^-0.2 = 0.0047',
  },
  camberFormDrag: {
    value: 1.5,
    src: `Estimate: fitted to the drag at the knee of the lift curve, 0.05 at 12% and 0.10 at 18% camber; ${milgram}. Milgram's text gives "about 0.06" for the minimum`,
  },
  flagDrag: {
    value: 0.1,
    src: 'Estimate: Hoerner 1965, Fluid-Dynamic Drag, chapter 3, flags of aspect ratio near 1 at about 0.1 on their area',
  },
  cylinderDrag: {
    value: 1.1,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, chapter 3: circular cylinder below the critical Reynolds number, 1.0 to 1.2',
  },
  wakeGrowth: {
    value: 0.1,
    src: 'Estimate: Jensen 1983, Riso-M-2411, A note on wind generator interaction, wake radius growing as 0.1 x',
  },
}
