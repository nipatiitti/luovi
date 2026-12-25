import type { DressingPort } from '@luovi/core'
import type { Vec3 } from '../mesh.ts'
import type { RopeStyle } from '../ropes.ts'

// What the fitting meshes and the route solver say to each other each frame, types only. The meshes' side knows where
// every fitting stands that no rope moves (on a pad, a spar, a node, a point, a track) and where its ports are; the
// solver's side takes those, runs every rope's route through them, and gives back the ropes as centrelines and the
// poses of the fittings that only their ropes place: a block that hangs and one that floats on a rope's end.
//
// Everything here is in the ship's body frame (x forward, y to port, z up, m) and holds for one frame.

/** The rig as the derived buffer gives it this frame, read by id. */
export interface RigState {
  /** Where a rig node is, a base node or a hull node of a sail set that is up. */
  readonly node: (id: string) => Vec3
  /** The points of a spar's line, heel to tip, as many as the derived buffer gives every spar. */
  readonly spar: (id: string) => readonly Vec3[]
  /** A control's value now, in the units its range is written in. */
  readonly control: (id: string) => number
  /** The way things fall, a unit vector: the world's down as the heeled and pitched body sees it. */
  readonly down: Vec3
  /**
   * A sail's edge as the cloth is drawn this frame, from its foot corner to its head corner, in the body frame: at
   * least two points, more where the edge sags or bends. What lies in an edge or stands on it follows these, so a
   * stay stays in its sail's luff. Left out, or undefined for a sail, by a rig state that has no cloth to read: the
   * edge is then taken as straight between its corners, or along its spar.
   */
  readonly edge?: (sail: string, edge: 'a' | 'b') => readonly Vec3[] | undefined
}

/**
 * Where a fitting stands: its own frame's origin and axes in the body frame. The axes are unit vectors and always
 * right-handed. The mirror image of a fitting has a mesh and ports of its own, reflected in its frame's y, and a pose
 * whose origin, x and z are the written fitting's reflected in the centreplane, so nothing is ever drawn or solved
 * through a left-handed frame.
 */
export interface Pose {
  readonly origin: Vec3
  readonly x: Vec3
  readonly y: Vec3
  readonly z: Vec3
}

/** A port of a fitting where it is this frame. */
export interface SolvedPort {
  readonly kind: DressingPort['kind']
  /** A sheave's or a drum's centre, the middle of a jaw, an eye, a bullseye or a hook, the pin a block hangs from. */
  readonly at: Vec3
  /** A sheave's or a drum's axle, the way a rope runs through a jaw, a bullseye or an eye. A unit vector. */
  readonly axis: Vec3
  /** m, of a sheave's groove or a drum's barrel (half the rope is the solver's to add), of an eye's or a bullseye's opening; 0 where none. */
  readonly radius: number
}

/** Which of a mirrored fitting's two: the one written, to port where it has a side, or its mirror image. */
export type Hand = 1 | -1

/** The fittings no rope moves, placed for one frame's rig. */
export interface SolvedFittings {
  /** Undefined for a fitting that hangs or floats, which the solver places. */
  readonly pose: (id: string, hand: Hand) => Pose | undefined
  /**
   * A port of a fitting that stands in `pose`: of one this side places, where it stands this frame; of one that hangs
   * or floats, where the solver has put it.
   */
  readonly port: (id: string, port: string, hand: Hand, pose?: Pose) => SolvedPort
}

/** One rope, or one drawn stretch of it, as the rope writer takes it. */
export interface SolvedRope {
  readonly style: RopeStyle
  /** m, how far the rope has been hauled toward its first point, which moves its pattern along it. */
  readonly run: number
  /** The centreline, x, y, z of one point after another, body frame, m. */
  readonly points: Float32Array
  /** m of the rope left over beyond its belay this frame, which the check could only bound from below. */
  readonly tail: number
}

/** A fitting the solver has placed, by the id and hand its mesh is drawn with. */
export interface PlacedFitting {
  readonly id: string
  readonly hand: Hand
  readonly pose: Pose
}

/** The solver: every rope of a dressing run through its fittings for one frame. */
export interface RouteSolver {
  readonly solve: (
    rig: RigState,
    fixed: SolvedFittings,
    /** This frame's wires, for a rope that starts on the end of one; left out by a ship with no such rope. */
    wires?: SolvedWires,
  ) => { readonly placed: readonly PlacedFitting[]; readonly ropes: readonly SolvedRope[] }
}

/** One wire of the standing rigging, or its mirror image, drawn as a rope is: from its centreline, by the rope writer. */
export interface SolvedWire {
  readonly id: string
  readonly hand: Hand
  readonly style: RopeStyle
  /** The centreline of the wire between its terminals, x, y, z of one point after another, body frame, m. */
  readonly points: Float32Array
}

/** A wire's terminal where it stands this frame, by the wire's id, the end and the hand its mesh is drawn with. */
export interface PlacedTerminal {
  readonly id: string
  readonly end: 'start' | 'end'
  readonly hand: Hand
  /** Its frame: the origin at the wire's end, +x along the wire toward its other end. */
  readonly pose: Pose
}

/** An end of a wire, its terminal included. */
export interface WireEnd {
  /** Where the wire ends: the middle of the pin its terminal bears on, or of the eye a rope is made fast in. */
  readonly at: Vec3
  /** A unit vector along the wire out of this end, the way a rope that starts on it leaves. */
  readonly outward: Vec3
}

/** The standing rigging of the sail sets bent on, placed for one frame's rig. */
export interface SolvedWires {
  readonly wires: readonly SolvedWire[]
  readonly terminals: readonly PlacedTerminal[]
  /**
   * The rig lines these wires are the look of: the rig's plain drawing of each is left out, as it is for a line a
   * rope is led for. The same every frame.
   */
  readonly lines: readonly string[]
  /** An end of a wire that is rigged; a rope that starts on a wire starts at its `at`. */
  readonly end: (id: string, which: 'start' | 'end', hand: Hand) => WireEnd
}
