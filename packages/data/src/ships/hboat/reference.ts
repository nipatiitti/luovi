import type { CitedValue, Vec3 } from '@luovi/core'

// What the H-boat's class model computes for her afloat, for benchmarks to gate the lofted hull against: its upright
// hydrostatics at each load condition and the weighed boat's righting arms. The class model floats its own loft of the
// A.1.2 offsets with the A.1.3 keel, the A.3.3 rudder, the skeg and the cabin trunk, at free trim. Body frame of the
// drawing: x forward from station 5, y to port, z up from the construction waterline. Angles are in degrees, as the
// class model prints them; a benchmark converts.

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

export interface HBoatReference {
  readonly weighed: FloatingCondition
  readonly certificate: FloatingCondition
  readonly sailing: FloatingCondition
  readonly sailingBaltic: FloatingCondition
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
