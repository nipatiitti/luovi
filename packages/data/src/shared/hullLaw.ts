// The empirical constants of the section momentum law (ADR 0014), one value for every boat. They are the `C` object of
// the unified physics session's reference model (experiments/unified-physics/reference-model/model.js on the archive
// branch claude/project-thread-mqnuze) and its sharpness constant (gen_hulls.mjs there), with the sail, windage, crew,
// sheet and helmsman values and the comparison switches left out. "Result note" names a file in that branch's
// docs/research/unified-experiments/. The slice-law values were frozen in h1-h2-drift.md before any comparison and
// held out unchanged on 35 Delft hulls in h1b-holdout.md; none was fitted to the H-boat.
import type { CitedValue } from '@luovi/core'

export interface HullLawTable {
  /**
   * Dimensionless: how quickly the cross-flow's grip on a section edge fades as the edge rounds. A section's sharpness
   * is exp(-(r / T) / this), r the smallest convex radius the cross-flow turns round and T the section's draft.
   */
  readonly sharpnessRadius: CitedValue
  /** Dimensionless: cross-flow drag coefficient, on draft, of a knife-edged section (sharpness 1). */
  readonly crossFlowDragSharp: CitedValue
  /** Dimensionless: cross-flow drag coefficient, on draft, of a round section (sharpness 0). */
  readonly crossFlowDragRound: CitedValue
  /** Drafts of cross-flow travel a round section needs before its separated wake, and so its drag, is grown. */
  readonly separationTravelRound: CitedValue
  /** Dimensionless: the water length over which a slice takes up its loading, as a share of the double body's span. */
  readonly loadingLength: CitedValue
  /** Dimensionless: the largest loading a section holds, as a lift coefficient on its loading length. */
  readonly maxLoading: CitedValue
  /** Dimensionless: the ratio of loading to holdable loading at which a station's attachment number is one half. */
  readonly attachmentOffset: CitedValue
  /** Dimensionless: the width in that ratio over which the attachment number falls from attached to let go. */
  readonly attachmentWidth: CitedValue
  /** Chord transits of water travel for a station's attachment number and airing to follow their targets. */
  readonly attachmentLag: CitedValue
  /** Dimensionless: water carried along in surge, as a share of the boat's mass. */
  readonly surgeAddedMass: CitedValue
  /** Dimensionless: normal-force coefficient of a fully separated plate square to the flow. */
  readonly plateNormalForce: CitedValue
  /** Dimensionless: the constant term of the plate's angle law CN = plateNormalForce sin a / (this + plateAngleSine sin a). */
  readonly plateAngleConstant: CitedValue
  /** Dimensionless: the sine term of the same angle law; with plateAngleConstant it makes the law exact at 90 degrees. */
  readonly plateAngleSine: CitedValue
  /** Dimensionless: the share of a section's loading carried as suction on its low-pressure face, which sets the head of water an airing blade must overcome. */
  readonly suctionShare: CitedValue
  /** Dimensionless: cross-flow drag coefficient of a plate whose lee face is at ambient pressure (an aired blade). */
  readonly airedPlateDrag: CitedValue
  /** Dimensionless: the entrained water of a blade whose root is at a pressure-release surface, over the same blade under a wall. */
  readonly pressureRelease: CitedValue
  /** Dimensionless: cross-flow drag coefficient, on waterline breadth, of a section moving vertically through the water. */
  readonly heaveCrossFlowDrag: CitedValue
  /** rad/s: the fastest a blade follows the helm's command; its angle is then a state with a bounded rate of turn. */
  readonly tillerRate: CitedValue
  /** Dimensionless: the numerator of the ITTC-57 friction line Cf = this / (log10 Re - frictionLineOffset)^2. */
  readonly frictionLineCoefficient: CitedValue
  /** Dimensionless: the offset of log10 Re in the same line. */
  readonly frictionLineOffset: CitedValue
}

const frozenSliceLaw =
  'h1-h2-drift.md, constants fixed once before any comparison and frozen in h1b-holdout.md (35 unseen Delft hulls, per-hull mean side force 6% low to 13% high)'

const ittc57 =
  'ITTC 1957 model-ship correlation line, Proceedings of the 8th International Towing Tank Conference, Madrid 1957; used by the reference model and the result note h4-tack.md'

export const hullLaw: HullLawTable = {
  sharpnessRadius: {
    value: 0.1,
    src: `Delany and Sorensen 1953, NACA TN 3038, drag of rounded square bars against corner radius, as the reference's gen_hulls.mjs K_SHARP; ${frozenSliceLaw}`,
  },
  crossFlowDragSharp: {
    value: 2,
    src: `Hoerner 1965, Fluid-Dynamic Drag, ch. 3: a two-dimensional flat plate broadside to the flow, CD about 2; ${frozenSliceLaw}`,
  },
  crossFlowDragRound: {
    value: 0.6,
    src: `Estimate: between the sub and supercritical drag of a circular cylinder (Hoerner 1965, Fluid-Dynamic Drag, ch. 3); ${frozenSliceLaw}`,
  },
  separationTravelRound: {
    value: 1,
    src: `Estimate: an impulsively started cylinder's separated wake and drag grow over about one diameter of travel, as h1-h2-drift.md recalls it; ${frozenSliceLaw}`,
  },
  loadingLength: {
    value: 0.25,
    src: `Derived from the two-dimensional lift slope 2 pi of a thin foil: a quarter of the span; ${frozenSliceLaw}`,
  },
  maxLoading: {
    value: 1.1,
    src: `Estimate: the largest lift coefficient of a thin foil section, as h1-h2-drift.md recalls it; ${frozenSliceLaw}`,
  },
  attachmentOffset: {
    value: 1.25,
    src: 'Estimate: chosen once in the result note h1b-holdout.md for the attachment number and not held out; with it fins of aspect ratio 3, 2, 1 stall at 19, 23, 33 degrees against 23, 29, 38 in the tank',
  },
  attachmentWidth: {
    value: 0.1,
    src: 'Estimate: chosen once with attachmentOffset in the result note h1b-holdout.md, not held out',
  },
  attachmentLag: {
    value: 1.5,
    src: 'Estimate: the separation lag of Beddoes-Leishman dynamic stall models, about 1.5 chord transits, recalled from memory (result notes sailing-test-v1.md, s1b-leech.md)',
  },
  surgeAddedMass: {
    value: 0.05,
    src: 'Estimate: surge entrained water 5% of the mass, result note h4-tack.md (a slender-body figure; the research review found 3.7% for the H-boat)',
  },
  plateNormalForce: {
    value: 1.2,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, ch. 3: 1.17 for a separated plate square to the flow, aspect ratio under about 5, recalled from memory (result note r1-rudder.md)',
  },
  plateAngleConstant: {
    value: 0.56,
    src: "Hoerner 1965, Fluid-Dynamic Drag, ch. 3: the plate's normal force at other angles, Kirchhoff's free-streamline shape scaled to the measured level, recalled from memory (result note r1-rudder.md)",
  },
  plateAngleSine: {
    value: 0.44,
    src: 'Hoerner 1965, Fluid-Dynamic Drag, ch. 3, the same angle law, recalled from memory (result note r1-rudder.md)',
  },
  suctionShare: {
    value: 0.6666666666666666,
    src: 'Estimate: thin-aerofoil rule of thumb that two thirds of a section loading is suction on the low-pressure face, not opened (result note r2-broach.md)',
  },
  airedPlateDrag: {
    value: 0.8798016929768853,
    src: 'Kirchhoff-Rayleigh free-streamline flow past a plate broadside to the stream, CD = 2 pi / (4 + pi), exact (result note r2-broach.md)',
  },
  pressureRelease: {
    value: 0.4052847345693511,
    src: 'Exact for a plate: the added mass of a blade with its root at a constant-pressure surface is 4 / pi^2 of the same blade under a rigid wall (result note r2-broach.md)',
  },
  heaveCrossFlowDrag: {
    value: 0.6,
    src: 'Estimate: the lateral law crossFlowDragRound taken for a round section moving vertically (result note v1-seaway.md)',
  },
  tillerRate: {
    value: 2.0943951023931953,
    src: 'Estimate: 120 degrees a second, the reference model.js tillerRate ("a hand is that fast"), the slammed helm of the result note h4-tack.md',
  },
  frictionLineCoefficient: { value: 0.075, src: ittc57 },
  frictionLineOffset: { value: 2, src: ittc57 },
}
