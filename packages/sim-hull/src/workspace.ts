import { SECTION_STRIDE } from './types.ts'

// Scratch space for one step, made once beside the model so the step allocates nothing. Nothing in it carries from one
// step to the next: every array is written before it is read within a step, so two states stepped in turn against one
// model never see each other. Per station unless named otherwise; levelled axes turn with yaw only.

export interface Sums {
  // Lateral law: water forces, the entrained water's mass matrix in (sway, yaw, roll), the impulse of a moving blade.
  side: number
  yaw: number
  roll: number
  surge: number
  m11: number
  m12: number
  m13: number
  m22: number
  m23: number
  m33: number
  sideImpulse: number
  b1: number
  b2: number
  b3: number
  hullSide: number
  rudderSide: number
  hinge: number
  rudderAirWeight: number
  rudderFlow: number
  rudderAttachment: number
  rudderWeight: number
  bladeHeave: number
  bladePitch: number
  // Vertical law: added mass and memory couplings in (heave, pitch), the water's impulse, dynamic force and moment.
  h33: number
  h35: number
  h55: number
  c33: number
  c35: number
  c55: number
  impulse: number
  impulsePitch: number
  heave: number
  pitch: number
  heaveDamping: number
  // Buoyancy and wave pressure about the centre of gravity, and the immersed volume's lateral centre.
  buoyancyX: number
  buoyancyY: number
  buoyancyZ: number
  buoyancyRoll: number
  buoyancyPitch: number
  buoyancyYaw: number
  centreY: number
  wetted: number
}

export interface Workspace {
  /** rad and m: what each station's section is sampled at. */
  readonly heel: Float64Array
  readonly level: Float64Array
  /** stride SECTION_STRIDE: the sampled sections. */
  readonly section: Float64Array
  /** m, the station's datum point from the centre of gravity, levelled axes. */
  readonly dx: Float64Array
  readonly dy: Float64Array
  readonly dz: Float64Array
  /** m, one offset turned to levelled axes (toLevelled), before it is copied where it belongs. */
  readonly offset: Float64Array
  /** m, world position of the datum point. */
  readonly east: Float64Array
  readonly north: Float64Array
  readonly up: Float64Array
  /** m, the height of the sideways force (the sway added mass's height) above the centre of gravity. */
  readonly lever: Float64Array
  /** m/s, the water's orbital velocity to port at that height. */
  readonly orbitalSide: Float64Array
  /** m/s, the section's speed up through the water at that height, square to the hull's axis. */
  readonly rise: Float64Array
  /** m/s, the water's orbital velocity up at the immersed centroid. */
  readonly orbitalUp: Float64Array
  /** m/s^2, the water's acceleration at the immersed centroid. */
  readonly accelX: Float64Array
  readonly accelY: Float64Array
  readonly accelZ: Float64Array
  /** Running integrals from the bow of the sway added mass and of the depth, for slice cell averages. */
  readonly swayIntegral: Float64Array
  readonly depthIntegral: Float64Array
  /**
   * Running integral from the bow of the canoe body's own entrained area, the half ellipse of its depth (no more than
   * the whole section's): a slice reads what of its section's fall is the canoe body's from its cell mean.
   */
  readonly canoeIntegral: Float64Array
  /** m^2, the sway added mass the hull's length lets each section carry (its ends lose some), and its running integral. */
  readonly entrained: Float64Array
  readonly entrainedIntegral: Float64Array
  /** The canoe body's immersed centroid's lateral slope along the hull, per metre aft. */
  readonly camber: Float64Array
  /**
   * m/s to port, the section's own speed across the hull through still water, its blade unturned, in two parts: the
   * blade's (the rates' levers and its lean) and what the canoe body's camber adds over it on the canoe body's share. The
   * water a slice entrains follows changes of it along the hull reversibly.
   */
  readonly ownSpeed: Float64Array
  readonly ownCamber: Float64Array
  /** m to port of the centre of gravity: where a fore-and-aft force acts on the canoe body and on the blade. */
  readonly canoeY: Float64Array
  readonly bladeY: Float64Array
  /** The water's vertical momentum per unit length. */
  readonly momentum: Float64Array
  /** m/s, the part of the vertical relative velocity that is not the body's heave and pitch. */
  readonly wavePart: Float64Array
  /** Per station and block: stiffness, damping, frequency, then the midpoint state's two parts. */
  readonly blocks: Float64Array
  readonly midpoint: Float64Array
  readonly midpointGain: Float64Array
  /**
   * World points and the environment's answers for them, two sets of stations at once (the sideways force's height,
   * then the immersed centroids), with views made once: the datum points use the first set's room.
   */
  readonly points: Float64Array
  readonly water: Float64Array
  readonly previous: Float64Array
  readonly stationPoints: Float64Array
  readonly centroidPoints: Float64Array
  readonly stationWater: Float64Array
  readonly centroidWater: Float64Array
  readonly stationPrevious: Float64Array
  readonly centroidPrevious: Float64Array
  /**
   * Per slice slot: lever arm, roll lever, cosine of the turned surface, attachment share, impulse of a moving blade,
   * entrained water.
   */
  readonly sliceArm: Float64Array
  readonly sliceRoll: Float64Array
  readonly sliceCos: Float64Array
  readonly sliceHeld: Float64Array
  readonly sliceImpulse: Float64Array
  readonly sliceEntrained: Float64Array
  /** N: friction and wave drag. The solved sway, yaw and roll rate changes. */
  readonly resistance: Float64Array
  readonly solution: Float64Array
  readonly sums: Sums
}

const ZERO_SUMS: Readonly<Sums> = Object.freeze({
  side: 0,
  yaw: 0,
  roll: 0,
  surge: 0,
  m11: 0,
  m12: 0,
  m13: 0,
  m22: 0,
  m23: 0,
  m33: 0,
  sideImpulse: 0,
  b1: 0,
  b2: 0,
  b3: 0,
  hullSide: 0,
  rudderSide: 0,
  hinge: 0,
  rudderAirWeight: 0,
  rudderFlow: 0,
  rudderAttachment: 0,
  rudderWeight: 0,
  bladeHeave: 0,
  bladePitch: 0,
  h33: 0,
  h35: 0,
  h55: 0,
  c33: 0,
  c35: 0,
  c55: 0,
  impulse: 0,
  impulsePitch: 0,
  heave: 0,
  pitch: 0,
  heaveDamping: 0,
  buoyancyX: 0,
  buoyancyY: 0,
  buoyancyZ: 0,
  buoyancyRoll: 0,
  buoyancyPitch: 0,
  buoyancyYaw: 0,
  centreY: 0,
  wetted: 0,
})

/** Clears every sum before a step adds into it. */
export const resetSums = (sums: Sums): void => {
  Object.assign(sums, ZERO_SUMS)
}

export const createWorkspace = (stationCount: number, sliceSlots: number, memoryBlocks: number): Workspace => {
  const station = (): Float64Array => new Float64Array(stationCount)
  const slot = (): Float64Array => new Float64Array(sliceSlots)
  const points = new Float64Array(stationCount * 6)
  const water = new Float64Array(stationCount * 8)
  const previous = new Float64Array(stationCount * 8)
  return {
    heel: station(),
    level: station(),
    section: new Float64Array(stationCount * SECTION_STRIDE),
    dx: station(),
    dy: station(),
    dz: station(),
    offset: new Float64Array(3),
    east: station(),
    north: station(),
    up: station(),
    lever: station(),
    orbitalSide: station(),
    rise: station(),
    orbitalUp: station(),
    accelX: station(),
    accelY: station(),
    accelZ: station(),
    swayIntegral: station(),
    depthIntegral: station(),
    canoeIntegral: station(),
    entrained: station(),
    entrainedIntegral: station(),
    camber: station(),
    ownSpeed: station(),
    ownCamber: station(),
    canoeY: station(),
    bladeY: station(),
    momentum: station(),
    wavePart: station(),
    blocks: new Float64Array(stationCount * memoryBlocks * 3),
    midpoint: new Float64Array(stationCount * memoryBlocks),
    midpointGain: new Float64Array(stationCount * memoryBlocks),
    points,
    water,
    previous,
    stationPoints: points.subarray(0, 3 * stationCount),
    centroidPoints: points.subarray(3 * stationCount),
    stationWater: water.subarray(0, 4 * stationCount),
    centroidWater: water.subarray(4 * stationCount),
    stationPrevious: previous.subarray(0, 4 * stationCount),
    centroidPrevious: previous.subarray(4 * stationCount),
    sliceArm: slot(),
    sliceRoll: slot(),
    sliceCos: slot(),
    sliceHeld: slot(),
    sliceImpulse: slot(),
    sliceEntrained: slot(),
    resistance: new Float64Array(2),
    solution: new Float64Array(3),
    sums: { ...ZERO_SUMS },
  }
}
