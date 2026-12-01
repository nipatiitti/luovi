import { atan, cos, HALF_PI, max, min, PI, sin, sqrt } from '@luovi/core/math'
import { sailAero } from '@luovi/data'

// The sail section law (ADR 0015): what one strip of cloth between its two edges does in its own plane. Everything is a
// function of the local flow and the cloth's geometry; no function here knows a sail type or a point of sailing.

const camberHalfLift = sailAero.camberHalfLift.value
const idealAngleRise = sailAero.idealAngleRise.value
const stallRange = sailAero.stallRange.value
const stallRangeCamber = sailAero.stallRangeCamber.value
const deepestMeasured = sailAero.deepestMeasuredCamber.value
const plateLevel = sailAero.plateNormalForce.value
const plateA = sailAero.plateShapeA.value
const plateB = sailAero.plateShapeB.value

/** Normal-force coefficient of a fully separated plate whose normal makes sine `sinAngle` (0 to 1) with the flow. */
export const plateNormalForce = (sinAngle: number): number => (plateLevel * sinAngle) / (plateA + plateB * sinAngle)

/**
 * The share of its attached lift a section holds at attachment number X (1 attached, 0 let go): Kirchhoff's
 * ((1 + sqrt X) / 2)^2, rescaled to fall to nothing, because what a fully stalled section carries is the plate law and
 * the quarter Kirchhoff leaves would count that force twice. The same reading as the hull law's rudder (ADR 0014).
 */
export const attachedShare = (attachment: number): number => {
  const q = 0.5 * (1 + sqrt(attachment))
  return (q * q - 0.25) / 0.75
}

/** The share of thin-aerofoil lift a thin, sharp-edged section of this camber (depth over chord) carries. */
export const camberLiftShare = (camber: number): number => 1 / (1 + camber / camberHalfLift)

/**
 * The incidence at which the flow meets the leading edge head on, rad. Thin-aerofoil theory puts it at zero for an arc;
 * measured, the lift curve of a thin arc has its knee a little above that, further the deeper the arc, about as the
 * square of the camber from 12% to 25%. Below it the wind is on the wrong side of the luff and cloth cannot hold its
 * shape there. The angle is held to half the angle the arc's own entry makes with the chord, atan(2 k), so that a deep
 * bag square to the wind reads as stalled and not as a section at its ideal angle.
 */
export const idealAngle = (camber: number): number => min(idealAngleRise * camber * camber, atan(2 * camber))

/**
 * The steady attachment number of a section of this camber whose entry incidence is `incidence` rad above its ideal
 * angle. A thin section with a sharp edge starts to let go as soon as it is past that angle; a deeper one takes a
 * little longer over it, as far as sections were measured.
 */
export const steadyAttachment = (incidenceAboveIdeal: number, camber: number): number =>
  max(0, min(1, 1 - incidenceAboveIdeal / (stallRange + stallRangeCamber * min(camber, deepestMeasured))))

/**
 * Half the angle an arc of cloth of length `girth` subtends when its ends are `chord` apart: sin(theta) / theta =
 * chord / girth, by Newton from the series start sqrt(6 (1 - r)). Zero when the cloth is as long as the chord or
 * shorter; a bag deeper than a half circle is read as the half circle.
 */
export const arcHalfAngle = (chord: number, girth: number): number => {
  if (!(girth > 0) || chord >= girth) return 0
  const ratio = max(chord / girth, 2 / (2 * HALF_PI))
  let theta = min(HALF_PI, sqrt(6 * (1 - ratio)))
  // Six steps bring the widest arc to rounding; fixed so that every engine does the same work.
  for (let i = 0; i < 6; i += 1) {
    const slope = cos(theta) - ratio
    if (slope >= 0) break
    theta = max(0, min(HALF_PI, theta - (sin(theta) - ratio * theta) / slope))
  }
  return theta
}

/** Depth over chord of the arc with half angle theta: tan(theta / 2) / 2. */
export const arcCamber = (halfAngle: number): number => {
  const s = sin(halfAngle)
  return s > 0 ? (1 - cos(halfAngle)) / (2 * s) : 0
}

/**
 * The same half angle for a bag deeper than a half circle, where the cloth stands wider than its edges: between a
 * quarter turn and nine tenths of a half turn. Newton from pi / (1 + r), which is exact as the edges meet.
 */
export const bagHalfAngle = (chord: number, girth: number): number => {
  const ratio = chord / girth
  let theta = PI / (1 + ratio)
  for (let i = 0; i < 6; i += 1) theta -= (sin(theta) - ratio * theta) / (cos(theta) - ratio)
  return max(HALF_PI, min(0.9 * PI, theta))
}
