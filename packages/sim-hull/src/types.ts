// The hull model's contract (ADR 0014): what a boat is to the section momentum law, what the law keeps between steps
// and what a step is handed. A boat is geometry and mass only; nothing here names a hull family, a sailing state or a
// mode. The ship definition contract of ADR 0004 is not settled yet (it waits for the sail model), so HullLines is the
// temporary input the port reads in its place.
//
// Frames (CODING_STANDARDS.md). Body: x forward, y to port, z up, the origin on the centreplane at the datum
// waterline. World: x east, y north, z up from the mean water level. Roll (heel) is positive to starboard, pitch is
// positive bow down, yaw is the bow's angle from east, counter-clockwise seen from above. Velocities are held in the
// levelled axes that turn with yaw only: u ahead, v to port, w up.

import type { EnvironmentQuery } from '@luovi/core'

/** One point of a transverse section: y outboard from the centreplane (>= 0), z up from the datum waterline, m. */
export type SectionPoint = readonly [y: number, z: number]

/** One transverse section of the canoe body: the half outline from the keel on the centreplane up to the deck edge. */
export interface HullStation {
  /** m, body x. */
  readonly x: number
  /** Keel first, deck edge last; the section is closed across the deck and mirrored in the centreplane. */
  readonly outline: readonly SectionPoint[]
}

/** A thin body on the centreplane below the canoe body: a fin keel, a long keel, a skeg, a rudder blade. */
export interface Blade {
  readonly name: string
  /** The lower edge from the forward end to the after end, as [body x, z] with x falling and z below the datum, m. */
  readonly lowerEdge: readonly (readonly [x: number, z: number])[]
  /** m, the greatest half thickness; the foil's thickness form along the chord is the law's, not the boat's. */
  readonly halfThickness: number
  /** m, the radius of the lower edge; the half thickness at the station when absent. */
  readonly edgeRadius?: number
  /** Present on a blade that turns: the blade turns about a hinge that starts at `from` and is whole at `whole`. */
  readonly hinge?: { readonly from: number; readonly whole: number }
}

/** Upright wave-making drag as data (ADR 0014: a precomputed curve per hull, provisional). */
export interface WaveDragCurve {
  /** m, the length the Froude number is formed on. */
  readonly length: number
  /** Rising Froude numbers, speed / sqrt(g length). */
  readonly froude: readonly number[]
  /** Drag over the boat's weight (mass times g) at each Froude number. */
  readonly dragOverWeight: readonly number[]
  readonly source: string
}

/** The boat as the hull law reads it. SI units, body frame. */
export interface HullLines {
  /** Bow first (x falling), spanning the whole hull, overhangs included. */
  readonly stations: readonly HullStation[]
  readonly blades: readonly Blade[]
  /** kg, everything aboard. */
  readonly mass: number
  /** m, body frame; on the centreplane. */
  readonly centreOfGravity: readonly [x: number, z: number]
  /** m, about the centre of gravity. */
  readonly radiiOfGyration: { readonly roll: number; readonly pitch: number; readonly yaw: number }
  readonly waveDrag: WaveDragCurve
}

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
// station's datum point (the centreplane at the datum waterline), in levelled axes: y to port, z up.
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
  /** m^2, sideways added mass over density with the water surface a rigid wall (the low Froude number limit). */
  swayMass: 6,
  /** m, the height at which the sideways added mass acts. */
  swayMassZ: 7,
  /** m^2, vertical added mass over density with the water surface at constant pressure (the impact limit). */
  heaveMass: 8,
  /** m, the canoe body's immersed area centroid, lateral (the blade excluded). */
  canoeCentroidY: 9,
  /** m, wetted girth, both sides. */
  girth: 10,
} as const
export const SECTION_STRIDE = 11

/** The prepared sections of one boat: per station, a table over heel and water level, from the real section shapes. */
export interface SectionTables {
  readonly stationCount: number
  /** m, body x of each station, bow first, evenly spaced. */
  readonly x: Float64Array
  /** m, the spacing of the stations. */
  readonly spacing: number
  /** 0 for a round bilge to 1 for a knife edge, per station: how sharply the cross-flow must turn round the section. */
  readonly sharpness: Float64Array
  /** The same for the canoe body alone, on its own draft: where a blade hangs below it, sharpness is the blade's. */
  readonly canoeSharpness: Float64Array
  /** 0 to 1 per station: the share of the section that turns with the helm. */
  readonly turning: Float64Array
  /**
   * Writes every station's section at its own attitude into out (stride SECTION_STRIDE). heel is the section's heel
   * against the local water surface, rad, positive to starboard; level is the water surface's height above the
   * station's datum point, m. Linear between table rows, so a force that reads it is continuous in attitude.
   */
  sample(heel: Float64Array, level: Float64Array, out: Float64Array): void
}

/** A prepared boat: immutable, shared by every state stepped against it. */
export interface HullModel {
  readonly lines: HullLines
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
  /**
   * rad, the blade's own angle, positive with its trailing edge to port (the bow then turns to port when moving ahead).
   * It follows HullControls.rudder at the hull law's tiller rate.
   */
  rudder: 12,
} as const
export const BODY_LENGTH = 13

/** Where and how a hull starts; everything left out is zero, the height the datum waterline at the mean water level. */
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
  /** rad, as BODY.rudder. */
  readonly rudder?: number
}

/** What the helm asks of the hull this step. */
export interface HullControls {
  /**
   * rad, the angle the helm asks of the blade, as BODY.rudder. The blade follows it at no more than the hull law's
   * tiller rate (hullLaw.tillerRate), so a command may jump and the push on the water does not depend on the step.
   */
  readonly rudder: number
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
  /** N, wave-making drag from the boat's curve. */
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
