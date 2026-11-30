// The empirical constants of the sail section law (ADR 0015). The law itself is theory: thin-aerofoil lift on the
// section's own camber, a separated-plate normal force, and one attachment number that fades the first into the second.
// What theory does not give is how much of the camber's lift a thin, sharp-edged section really carries, where it lets go
// and how hard a stalled plate is pushed; those are measured, and they live here.
//
// The cambered-section figures rest on Milgram 1971 (NASA CR-1767), whose curves are printed as figures only. They were
// read by eye from the page images in the unified physics session (result note s1b-leech on the archive branch
// claude/project-thread-mqnuze): maximum lift 2.03 at 17 degrees for 12% camber and 2.5 at 22 degrees for 18%, with
// Marchaj's 1.75 at 13 degrees for 10% taken second hand. Thin-aerofoil theory gives 3.37, 4.67 and 2.68 at those points,
// so the sections carry 0.60, 0.54 and 0.65 of it. With the constants below the model's sections peak at 1.64 at 13
// degrees, 1.85 at 15 and 2.37 at 25: 6%, 9% and 5% low.
import type { CitedValue } from '@luovi/core'

export interface SailAeroTable {
  /**
   * The camber at which a thin section carries half of its thin-aerofoil lift: the share carried is 1 / (1 + camber /
   * this), camber being depth over chord.
   */
  readonly camberHalfLift: CitedValue
  /** rad above the section's ideal angle at which the lee side starts to let go. */
  readonly stallOnset: CitedValue
  /** rad above the ideal angle at which the section is fully stalled. */
  readonly stallEnd: CitedValue
  /** Chord lengths of travel over which a section that has let go takes hold again. */
  readonly attachmentLag: CitedValue
  /** Chord lengths of travel over which a section lets go once it is past its stall angle. */
  readonly separationLag: CitedValue
  /** Normal-force coefficient of a plate square to the flow, aspect ratio 1 to 5. */
  readonly plateNormalForce: CitedValue
  /** The two constants of the plate's normal force at other angles: C_N = C_N90 sin a / (A + B sin a). */
  readonly plateShapeA: CitedValue
  readonly plateShapeB: CitedValue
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

const milgramByEye =
  'Milgram 1971, NASA CR-1767, figures 6 and 8 read by eye in result note s1b-leech (archive branch claude/project-thread-mqnuze), with Marchaj 10% camber second hand'

export const sailAero: SailAeroTable = {
  camberHalfLift: {
    value: 0.186,
    src: `Estimate: fitted to the share of thin-aerofoil lift at maximum lift, 0.65, 0.60 and 0.54 at 10%, 12% and 18% camber; ${milgramByEye}`,
  },
  stallOnset: {
    value: 0.105,
    src: 'Estimate: 6 degrees, the break of the flat plate lift curve; Fage and Johansen 1927, Proc. R. Soc. A 116, 170-197, as used in result note s1-vortex-2d (flat plate breaks near 6 degrees)',
  },
  stallEnd: {
    value: 0.314,
    src: `Estimate: 18 degrees, fitted so that maximum lift falls at 13, 15 and 25 degrees for 10%, 12% and 18% camber against 13, 17 and 22 measured; ${milgramByEye}`,
  },
  attachmentLag: {
    value: 4,
    src: 'Estimate: the lags of Leishman and Beddoes 1989, J. Am. Helicopter Soc. 34(3), 3-17, added up, because this law has one lag where theirs has three in a row: the circulatory lift (0.3 at 7.1 semi-chords and 0.7 at 1.9, mean 3.5), the leading-edge pressure T_p of 1.7 and the boundary layer T_f of 3.0 make 8.2 semi-chords, 4.1 chords. Constants as recalled for the NACA 0012 at Mach 0.3, not reread',
  },
  separationLag: {
    value: 1,
    src: 'Estimate: one chord of travel. A sharp leading edge separates at the edge with no boundary layer to delay it, and the stream carries the separated flow over the chord in about one chord of travel; Leishman and Beddoes 1989 quicken their lag in the same sense once the leading-edge vortex is shed. Chosen with attachmentLag so that the H-boat jib flogs only when eased far out on a broad reach (ADR 0015)',
  },
  plateNormalForce: {
    value: 1.2,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, chapter 3: 1.17 for a square plate, rising slowly to about 1.2 at aspect ratio 5; the value of the hull law (ADR 0014 reference model, CD_PLATE)',
  },
  plateShapeA: {
    value: 0.56,
    src: "Hoerner 1965, Fluid-Dynamic Drag, chapter 3: Kirchhoff's free-streamline shape scaled to the measured level, as the hull law uses it (ADR 0014 reference model, PLATE_A)",
  },
  plateShapeB: {
    value: 0.44,
    src: "Hoerner 1965, Fluid-Dynamic Drag, chapter 3: Kirchhoff's free-streamline shape scaled to the measured level, as the hull law uses it (ADR 0014 reference model, PLATE_B)",
  },
  skinFriction: {
    value: 0.004,
    src: 'Estimate: turbulent flat plate at a chord Reynolds number near 1e6, Schlichting, Boundary-Layer Theory, 0.074 Re^-0.2 = 0.0047',
  },
  camberFormDrag: {
    value: 0.85,
    src: `Estimate: fitted to the minimum drag of the cambered sections, 0.05 at 12% and 0.10 at 18% camber; ${milgramByEye}. Milgram's text gives "about 0.06" for the 12% section`,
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
