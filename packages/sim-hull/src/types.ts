// What the section momentum law (ADR 0014) keeps between steps and what a step is handed. A boat is the ship
// definition's hull block and the mass properties of a load condition (ADR 0016); nothing here names a hull family, a
// sailing state or a mode.
//
// Frames (CODING_STANDARDS.md). Body: the drawing's, x forward, y to port, z up, the origin where the drawing puts it.
// World: x east, y north, z up from the mean water level. Roll (heel) is positive to starboard, pitch is positive bow
// down, yaw is the bow's angle from east, counter-clockwise seen from above. Velocities are held in the levelled axes
// that turn with yaw only: u ahead, v to port, w up.

import type { EnvironmentQuery, HullBlock, MassProperties, Vec3 } from '@luovi/core'

/** One point of a transverse section: y outboard from the centreplane (>= 0), z up in the body frame, m. */
export type SectionPoint = readonly [y: number, z: number]

/** How finely a boat is prepared; the defaults are in sections.ts beside the reasons for them. */
export interface PrepareOptions {
  /** Stations of the prepared section tables along the hull; also the number of water slices under the hull. */
  readonly stationCount?: number
  /** rad, the heel angles of the tables, rising from 0; a heel beyond the last holds its row. */
  readonly heelAngles?: readonly number[]
  /** Water levels per station between its keel and its deck edge. */
  readonly levelCount?: number
}

// What one station's section is at one attitude, as the stride of SectionTables.sample. Positions are relative to the
// station's datum point (the centreplane at body z 0), in the section's own plane heeled with it: y to port, z up. The
// quantities of the section's shape come first and the added masses of the boundary-element solve after them, so a
// section's geometry is the first GEOMETRY_STRIDE words of its record.
export const SECTION = {
  /** m^2, immersed area. */
  area: 0,
  /** m, the immersed area's centroid, lateral. */
  centroidY: 1,
  /** m, the immersed area's centroid, vertical. */
  centroidZ: 2,
  /** m, breadth at the water surface. */
  breadth: 3,
  /** m, the deepest immersed point below the water surface, 0 when dry. */
  depth: 4,
  /** m, the canoe body's deepest immersed point below the water surface (the blade excluded). */
  canoeDepth: 5,
  /** m, the canoe body's immersed area centroid, lateral (the blade excluded). */
  canoeCentroidY: 6,
  /** m, wetted girth, both sides. */
  girth: 7,
  /** m^2, sideways added mass over density with the water surface a rigid wall (the low Froude number limit). */
  swayMass: 8,
  /** m, the height at which the sideways added mass acts. */
  swayMassZ: 9,
  /** m^2, vertical added mass over density with the water surface at constant pressure (the impact limit). */
  heaveMass: 10,
} as const
export const SECTION_STRIDE = 11
/** Words of a section's record that its shape alone gives: SECTION.area to SECTION.girth. */
export const GEOMETRY_STRIDE = 8

/**
 * The shape of one boat's sections: per station, a table over heel and water level of what the clipped outline gives,
 * without the added masses. What a rest attitude reads, and the first part of the hull law's own tables.
 */
export interface SectionGeometry {
  readonly stationCount: number
  /** m, body x of each station, bow first, evenly spaced. */
  readonly x: Float64Array
  /** m, the spacing of the stations. */
  readonly spacing: number
  /** m, body z of the lowest and the highest point of the sections upright. */
  readonly lowest: number
  readonly highest: number
  /**
   * Writes every station's section geometry at its own attitude into the first GEOMETRY_STRIDE words of its record in
   * out (stride SECTION_STRIDE) and leaves the rest of the record as it is. heel is the section's heel against the
   * local water surface, rad, positive to starboard; level is the water surface's height above the station's datum
   * point, m. Linear between table rows, so a force that reads it is continuous in attitude.
   */
  sample(heel: Float64Array, level: Float64Array, out: Float64Array): void
}

/** The prepared sections of one boat: their geometry and their added masses, from the real section shapes. */
export interface SectionTables extends SectionGeometry {
  /**
   * 0 for a round bilge to 1 for a knife edge, per station: how sharply the cross-flow must turn round the section,
   * upright at the design flotation of the hull block's wave drag table. This and the two below are properties of the
   * section's shape, read once at the attitude the hull was drawn to float at.
   */
  readonly sharpness: Float64Array
  /** The same for the canoe body alone, on its own draft: where a blade hangs below it, sharpness is the blade's. */
  readonly canoeSharpness: Float64Array
  /** 0 to 1 per station: the share of the section that turns with the helm. */
  readonly turning: Float64Array
  /** As SectionGeometry.sample, but writing every word of each station's record, the added masses with the geometry. */
  sample(heel: Float64Array, level: Float64Array, out: Float64Array): void
}

/** A mass and its centre, body frame: kg and m. */
export interface Weight {
  readonly mass: number
  readonly centre: Vec3
}

/** A prepared boat: immutable, shared by every state stepped against it. */
export interface HullModel {
  readonly block: HullBlock
  /** The load condition's rigid body: the law turns about its centre and reads its whole inertia tensor. */
  readonly load: MassProperties
  readonly sections: SectionTables
  /** Words of the state buffer. */
  readonly stateLength: number
}

// The state buffer's first words, the rigid body; the water's state (the slices' momentum and wake, the stations'
// attachment and airing, the sections' radiated-wave memory) follows them and is the model's own business. There is no
// other state: no mode, no flag, nothing remembered outside this buffer.
export const BODY = {
  /** m, world position of the centre of gravity. */
  x: 0,
  y: 1,
  z: 2,
  /** rad. */
  roll: 3,
  pitch: 4,
  yaw: 5,
  /** m/s, in the levelled axes that turn with yaw: ahead, to port, up. */
  u: 6,
  v: 7,
  w: 8,
  /** rad/s. */
  rollRate: 9,
  pitchRate: 10,
  yawRate: 11,
} as const
export const BODY_LENGTH = 12

/**
 * Where and how a hull starts; everything left out is zero, the height putting body z 0 at the mean water level.
 * restAttitude gives the height, roll and pitch at which a load floats at rest.
 */
export interface HullStart {
  /** m, world position of the centre of gravity. */
  readonly position?: readonly [x: number, y: number, z: number]
  /** rad. */
  readonly roll?: number
  readonly pitch?: number
  readonly yaw?: number
  /** m/s, levelled axes: ahead, to port, up. */
  readonly velocity?: readonly [number, number, number]
  /** rad/s: roll, pitch, yaw. */
  readonly rates?: readonly [number, number, number]
  /** rad, the turning blade's angle at the start, as HullControls. */
  readonly rudder?: number
}

/**
 * The turning blade's angle about its hinge over the step, rad, positive with its trailing edge to port (the bow then
 * turns to port when moving ahead). The helm is the definition's pivot control, slewed at its own cited rate by whoever
 * steps the hull, so the law reads where the blade was and where it is, and remembers neither.
 */
export interface HullControls {
  /** rad, at the step's start: the last step's end. */
  readonly rudderFrom: number
  /** rad, at the step's end. */
  readonly rudderTo: number
}

/** Force and moment from everything that is not water: sails, windage, crew weight, a tow rope. */
export interface Wrench {
  /** N, in the levelled axes that turn with yaw: ahead, to port, up. */
  readonly force: readonly [number, number, number]
  /** N m about the centre of gravity: roll (to starboard), pitch (bow down), yaw (bow to port). */
  readonly moment: readonly [number, number, number]
}

// Derived each step from the state and never fed back: the stride of the readout a step can fill.
export const READOUT = {
  /** N, the water's sideways force on hull and keel, to port. */
  hullSide: 0,
  /** N, the water's sideways force on the turning blade, to port. */
  rudderSide: 1,
  /** N, the slices' force along the hull (suction less the wake's cost), ahead. */
  sliceSurge: 2,
  /** N, skin friction, a drag. */
  friction: 3,
  /** N, wave-making drag from the hull block's table. */
  waveDrag: 4,
  /** N, buoyancy and wave pressure, up. */
  buoyancy: 5,
  /** N m, the water's yaw moment about the centre of gravity, bow to port. */
  yawMoment: 6,
  /** N m, the water's roll moment about the centre of gravity, to starboard. */
  rollMoment: 7,
  /** N m, the water's pitch moment about the centre of gravity, bow down. */
  pitchMoment: 8,
  /** N m, the water's moment on the blade about its hinge. */
  hingeMoment: 9,
  /** 0 to 1, how much of its linear loading the blade holds (1 attached, 0 let go). */
  rudderAttachment: 10,
  /** 0 to 1, the share of the blade's span that has drawn air. */
  rudderAir: 11,
  /** rad, the cross-flow angle the blade works in after the wash of the bodies ahead of it. */
  rudderFlowAngle: 12,
  /** kg, the water moving sideways with the hull this step. */
  entrainedSway: 13,
} as const
export const READOUT_LENGTH = 14

/** What a step reads besides the boat and its state. */
export interface HullStepInput {
  readonly controls: HullControls
  readonly wrench: Wrench
  /** The sea and the water's properties; flat water is a query that answers zero. */
  readonly environment: EnvironmentQuery
  /** The simulation tick the step starts in; the sea is read at it. */
  readonly tick: number
  /** s, the length of the step: a tick, or a whole fraction of one. */
  readonly dt: number
}

/** Where a load floats at rest in still water, as HullStart and CaptiveMotion place a hull. */
export interface RestAttitude {
  /** m, the height of the centre of gravity above the water surface. */
  readonly height: number
  /** rad, to starboard. */
  readonly roll: number
  /** rad, bow down. */
  readonly pitch: number
}

/** A prescribed motion for a captive test, as a towing carriage holds a model: the body moves so, whatever the forces. */
export interface CaptiveMotion {
  /** m/s, levelled axes: ahead, to port, up. */
  readonly velocity: readonly [number, number, number]
  /** rad/s: roll, pitch, yaw. */
  readonly rates: readonly [number, number, number]
  /** rad. */
  readonly roll: number
  readonly pitch: number
  /** m, the height of the centre of gravity above the mean water level. */
  readonly height: number
}
