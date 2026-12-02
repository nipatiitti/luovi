import type { CitedValue, Vec3 } from '@luovi/core'

// What the H-boat's class model computes for her afloat, for benchmarks to gate the lofted hull against: its upright
// hydrostatics at each load condition and the weighed boat's righting arms. The class model floats its own loft of the
// A.1.2 offsets with the A.1.3 keel, the A.3.3 rudder, the skeg and the cabin trunk, at free trim. Body frame of the
// drawing: x forward from station 5, y to port, z up from the construction waterline. Angles are in degrees, as the
// class model prints them; a benchmark converts. Beside them, what her sailing is gated against: her rating's polars
// and a measured tack scaled to her, in the knots, degrees and seconds their sources print.

/** One load floating at rest. */
export interface FloatingCondition {
  /** The load condition of this ship that the class model's load corresponds to. */
  readonly loadCondition: string
  readonly src: string
  /** kg. */
  readonly mass: number
  /** kg/m^3. */
  readonly waterDensity: number
  /** m. */
  readonly centreOfGravity: Vec3
  /** m, body z of the waterline at x = 0. */
  readonly waterlineAtOrigin: number
  /** Degrees, positive bow down. */
  readonly trimDegrees: number
  /** m^3, appendages included. */
  readonly displacementVolume: number
  /** m. */
  readonly centreOfBuoyancy: Vec3
  /** m^2, appendages included. */
  readonly wettedArea: number
  /** m^2. */
  readonly waterplaneArea: number
  /** m, body x of the centre of flotation. */
  readonly centreOfFlotation: number
  /** m. */
  readonly waterlineLength: number
  /** m. */
  readonly waterlineBeam: number
  /** m, below the waterline, keel included. */
  readonly draft: number
  /** m, the transverse metacentric height. */
  readonly metacentricHeight: number
}

/**
 * One ORC certificate's speed predictions at the points the sailing benchmarks read, by column of true wind. Knots and
 * degrees as the certificate prints them; a benchmark converts.
 */
export interface RatingPolar {
  readonly src: string
  /** kn, the true wind at 10 m of each column. */
  readonly trueWind: readonly number[]
  /** kn, the best speed made good to windward, and the true wind angle it is made at (degrees). */
  readonly beatVmg: readonly number[]
  readonly beatAngle: readonly number[]
  /** kn at fixed true wind angles (degrees). */
  readonly speeds: readonly { readonly angle: number; readonly knots: readonly number[] }[]
  /** kn, the best speed made good downwind, and the true wind angle it is made at (degrees). */
  readonly runVmg: readonly number[]
  readonly gybeAngle: readonly number[]
}

/** What the rating's predictions assume about the boat and the wind. */
export interface RatingConditions {
  /** m, the roughness length of the log profile over which the true wind is given at 10 m. */
  readonly windRoughness: CitedValue
  /** kg, the declared crew. */
  readonly crew: CitedValue
  /** kg, the sailing displacement the predictions are made at. */
  readonly sailingDisplacement: CitedValue
  /** What the speeds carry that a benchmark on flat water does not. */
  readonly sea: string
}

/**
 * A measured tack of a full-scale sloop, Froude-scaled to the H-boat: from close-hauled to close-hauled through about
 * 90 degrees of heading. Seconds, degrees and shares as the source reads them.
 */
export interface MeasuredTack {
  readonly src: string
  /** s, from the helm put down to 90 degrees of heading turned, at the H-boat's scale. */
  readonly throughNinety: number
  /** The share of the speed before the tack lost at its least, lowest and highest measured. */
  readonly speedLost: { readonly min: number; readonly max: number }
  /** s, from the helm put down until the speed is back, at the H-boat's scale. */
  readonly recovery: { readonly min: number; readonly max: number }
  /** Degrees of helm put on. */
  readonly helm: { readonly min: number; readonly max: number }
  /** Degrees a second, the largest rate of turn, at the measured boat's own scale. */
  readonly peakYawRate: { readonly min: number; readonly max: number }
  /** The measured boat's times over the H-boat's: the square root of the ratio of their lengths. */
  readonly timeScale: number
}

export interface HBoatReference {
  readonly weighed: FloatingCondition
  readonly certificate: FloatingCondition
  readonly sailing: FloatingCondition
  readonly sailingBaltic: FloatingCondition
  /** The standard H-boat's ORC 2026 club certificate polar, with spinnaker. */
  readonly ratingPolar: RatingPolar
  /** The same boat's ORC 2026 certificate without spinnaker: main and jib, and the jib sheeted downwind. */
  readonly ratingPolarNonSpinnaker: RatingPolar
  readonly ratingConditions: RatingConditions
  readonly measuredTack: MeasuredTack
  /** The righting arm of a load heeled at free trim and sinkage. */
  readonly rightingArms: {
    readonly loadCondition: string
    readonly src: string
    /** kg/m^3. */
    readonly waterDensity: number
    /** m, by heel in degrees. */
    readonly curve: readonly { readonly heelDegrees: number; readonly arm: number }[]
    /** Degrees. */
    readonly limitOfPositiveStability: CitedValue
  }
}

const model = "the H-boat class model's hydrostatics of its own loft"

const polarResearch =
  'as read for the polar target ticket (#5) on 2026-10-21, docs/research/hboat-polar-target.md on the branch research/hboat-polar-target, section 1.2'

export const hboatReference: HBoatReference = {
  weighed: {
    loadCondition: 'weighed',
    src: `The weighed boat at the class minimum (CR2022 3.7), floating free in sea water: ${model}`,
    mass: 1450,
    waterDensity: 1025,
    centreOfGravity: [-0.1568, 0, -0.1901],
    waterlineAtOrigin: -0.0483,
    trimDegrees: -0.6618,
    displacementVolume: 1.4146,
    centreOfBuoyancy: [-0.1573, -0.0001, -0.2355],
    wettedArea: 12.0585,
    waterplaneArea: 6.9686,
    centreOfFlotation: -0.2871,
    waterlineLength: 6.0527,
    waterlineBeam: 1.7411,
    draft: 1.262,
    metacentricHeight: 0.7862,
  },
  certificate: {
    loadCondition: 'certificate',
    src: `The ORC2020 certificate displacement with the weighed boat's centre of gravity, floating free in sea water (decision D7): ${model}`,
    mass: 1456,
    waterDensity: 1025,
    centreOfGravity: [-0.1568, 0, -0.1901],
    waterlineAtOrigin: -0.0474,
    trimDegrees: -0.6584,
    displacementVolume: 1.4205,
    centreOfBuoyancy: [-0.1573, -0.0001, -0.2347],
    wettedArea: 12.0776,
    waterplaneArea: 6.984,
    centreOfFlotation: -0.2874,
    waterlineLength: 6.0581,
    waterlineBeam: 1.7432,
    draft: 1.2628,
    metacentricHeight: 0.7875,
  },
  sailing: {
    loadCondition: 'sailing',
    src: `The weighed boat with mainsail, jib, the stowed spinnaker pole, the CR2022 4.2 gear and three crew of 100 kg on the centreplane at the height of the hiking positions, floating free in sea water; this ship's sailing load carries the sails and the pole in its rig, the pole only with the spinnaker set: ${model}`,
    mass: 1776.7012,
    waterDensity: 1025,
    centreOfGravity: [-0.3157, 0, -0.0024],
    waterlineAtOrigin: -0.0107,
    trimDegrees: -1.4913,
    displacementVolume: 1.7334,
    centreOfBuoyancy: [-0.3207, -0.0001, -0.1938],
    wettedArea: 13.1001,
    waterplaneArea: 7.8471,
    centreOfFlotation: -0.4612,
    waterlineLength: 6.3857,
    waterlineBeam: 1.8369,
    draft: 1.3122,
    metacentricHeight: 0.6664,
  },
  sailingBaltic: {
    loadCondition: 'sailing',
    src: `As sailing, in the Gulf of Finland's brackish water: ${model}`,
    mass: 1776.7012,
    waterDensity: 1005,
    centreOfGravity: [-0.3157, 0, -0.0024],
    waterlineAtOrigin: -0.0062,
    trimDegrees: -1.4736,
    displacementVolume: 1.7679,
    centreOfBuoyancy: [-0.3205, -0.0001, -0.19],
    wettedArea: 13.195,
    waterplaneArea: 7.9189,
    centreOfFlotation: -0.462,
    waterlineLength: 6.4127,
    waterlineBeam: 1.8453,
    draft: 1.3165,
    metacentricHeight: 0.669,
  },
  ratingPolar: {
    src: `ORC 2026 club certificate of SUI 174 "Memory", RefNo 03080004SKP, issued 2026-06-09, from the ORC public data feed (data.orc.org); NED 94, NOR 76, NOR 81 and NOR 94 carry the same inputs and the same speeds to the hundredth of a knot; ${polarResearch}`,
    trueWind: [8, 16],
    beatVmg: [3.37, 4.26],
    beatAngle: [42.2, 38.2],
    speeds: [
      { angle: 60, knots: [5.25, 6.19] },
      { angle: 90, knots: [5.61, 6.64] },
      { angle: 120, knots: [5.49, 7.26] },
    ],
    runVmg: [3.85, 6.11],
    gybeAngle: [152.1, 177.2],
  },
  ratingPolarNonSpinnaker: {
    src: `ORC 2026 non-spinnaker club certificate of NOR 76 "Lille My", RefNo 03440004NF7, issued 2026-04-28, from the ORC public data feed (data.orc.org): the same VPP and boat with main and jib, and the jib sheeted downwind from 60 degrees (ORC VPP Documentation 2026, section 5.2); ${polarResearch}`,
    trueWind: [8, 16],
    beatVmg: [3.37, 4.26],
    beatAngle: [42.2, 38.2],
    speeds: [
      { angle: 60, knots: [5.25, 6.19] },
      { angle: 90, knots: [5.33, 6.67] },
      { angle: 120, knots: [4.83, 6.59] },
    ],
    runVmg: [3.38, 5.8],
    gybeAngle: [158.6, 179.3],
  },
  ratingConditions: {
    windRoughness: {
      value: 0.005,
      src: 'ORC VPP Documentation 2026, section 7.1: the true wind is given at 10 m over a logarithmic profile of roughness length 0.005 m (0.001 m before 2022)',
    },
    crew: {
      value: 300,
      src: 'The 2026 club certificate of SUI 174: declared crew 300 kg, the class limit at its World Championship (CR2022 4.1); the VPP hikes it 0.5 m outside the sheer and places it across the boat where she sails fastest (ORC VPP Documentation 2026, section 4.4.3)',
    },
    sailingDisplacement: {
      value: 1869,
      src: 'The 2026 club certificate of SUI 174, the feed field Dspl_Sailing: 1454 kg lightship with crew, gear and sails',
    },
    sea: 'The VPP adds resistance in waves of a venue spectrum with a 5 s modal period whose energy grows with the true wind (ORC VPP Documentation 2026, section 6.8), so on flat water the same boat is faster, most at 16 knots upwind; the size of that bias was not found',
  },
  measuredTack: {
    src: 'Masuyama 1993, full-scale sea tests of a 34 ft sloop, the tacks of figs. 12 to 14: about 10 s through 90 degrees, the speed falling to 65 to 85% of its start with the least at 7 to 12 s and back in 20 to 30 s, helm 12 to 25 degrees, the largest rate of turn 13 to 15 degrees a second; Froude-scaled to the H-boat in the hull paper review, ticket #55, comment of 2026-12-01',
    throughNinety: 8.6,
    speedLost: { min: 0.15, max: 0.35 },
    recovery: { min: 17, max: 26 },
    helm: { min: 12, max: 25 },
    peakYawRate: { min: 13, max: 15 },
    timeScale: 0.86,
  },
  rightingArms: {
    loadCondition: 'weighed',
    src: `The weighed boat at free trim in sea water, the cabin trunk watertight and the cockpit well flooding (decision D8): ${model}`,
    waterDensity: 1025,
    curve: [
      { heelDegrees: 0, arm: 0.0001 },
      { heelDegrees: 5, arm: 0.0681 },
      { heelDegrees: 10, arm: 0.1337 },
      { heelDegrees: 15, arm: 0.1963 },
      { heelDegrees: 20, arm: 0.255 },
      { heelDegrees: 25, arm: 0.3103 },
      { heelDegrees: 30, arm: 0.3626 },
      { heelDegrees: 35, arm: 0.4129 },
      { heelDegrees: 40, arm: 0.4621 },
      { heelDegrees: 45, arm: 0.5063 },
      { heelDegrees: 50, arm: 0.5417 },
      { heelDegrees: 55, arm: 0.5708 },
      { heelDegrees: 60, arm: 0.5939 },
      { heelDegrees: 65, arm: 0.6127 },
      { heelDegrees: 70, arm: 0.6364 },
      { heelDegrees: 75, arm: 0.6336 },
      { heelDegrees: 80, arm: 0.6087 },
      { heelDegrees: 85, arm: 0.5783 },
      { heelDegrees: 90, arm: 0.5424 },
      { heelDegrees: 95, arm: 0.5017 },
      { heelDegrees: 100, arm: 0.457 },
      { heelDegrees: 105, arm: 0.4089 },
      { heelDegrees: 110, arm: 0.3582 },
      { heelDegrees: 115, arm: 0.3058 },
      { heelDegrees: 120, arm: 0.2525 },
      { heelDegrees: 125, arm: 0.1994 },
      { heelDegrees: 130, arm: 0.1479 },
      { heelDegrees: 135, arm: 0.0987 },
      { heelDegrees: 140, arm: 0.0531 },
      { heelDegrees: 145, arm: 0.013 },
      { heelDegrees: 150, arm: -0.0193 },
      { heelDegrees: 155, arm: -0.0407 },
      { heelDegrees: 160, arm: -0.0499 },
      { heelDegrees: 165, arm: -0.051 },
      { heelDegrees: 170, arm: -0.0471 },
      { heelDegrees: 175, arm: -0.0353 },
      { heelDegrees: 180, arm: 0.0001 },
    ],
    limitOfPositiveStability: {
      value: 147.0066,
      src: "The class model; 133.4419 without the cabin trunk, and the ORC2020 certificate's own formula gives 120.1",
    },
  },
}
