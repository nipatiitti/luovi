import type { Vec3 } from '@luovi/core'
import { cos, sin, tan } from '@luovi/core/math'
import { BODY, type Wrench } from '@luovi/sim-hull'
import type { RigMotion, RigPose } from '@luovi/sim-rig'

// The one place where the hull law's frames meet the rig's (CODING_STANDARDS.md, Units and frames).
//
// The hull law holds the body at the head of its state (BODY): the centre of gravity's world position, roll (heel to
// starboard), pitch (bow down) and yaw (from east, counter-clockwise), the centre of gravity's velocity in the levelled
// axes that turn with yaw only (ahead, to port, up) and the three Euler angles' own rates. It turns the body from the
// levelled axes by pitch about y and then roll about x, so body to world is R = Rz(yaw) Ry(pitch) Rx(roll), and its
// wrench is in the levelled axes about the centre of gravity.
//
// The rig wants the world position of the body origin (the drawing's origin, not the centre of gravity), the body to
// world rotation as a row-major matrix, the body origin's world velocity and the world angular velocity, and it hands
// back its mean load in the body frame of the step's start, the moment about the body origin.
//
// The load's centre of gravity c is a body-frame point, so the body origin is at G - R c in the world.

/** Writes R = Rz(yaw) Ry(pitch) Rx(roll), body to world, row major. */
const writeRotation = (roll: number, pitch: number, yaw: number, out: Float64Array): void => {
  const sr = sin(roll)
  const cr = cos(roll)
  const sp = sin(pitch)
  const cp = cos(pitch)
  const sy = sin(yaw)
  const cy = cos(yaw)
  out[0] = cy * cp
  out[1] = cy * sp * sr - sy * cr
  out[2] = cy * sp * cr + sy * sr
  out[3] = sy * cp
  out[4] = sy * sp * sr + cy * cr
  out[5] = sy * sp * cr - cy * sr
  out[6] = -sp
  out[7] = cp * sr
  out[8] = cp * cr
}

/** A body-frame vector in the levelled axes: Ry(pitch) Rx(roll) applied, the rotation without its yaw. */
const levelled = (roll: number, pitch: number, x: number, y: number, z: number): Vec3 => {
  const sr = sin(roll)
  const cr = cos(roll)
  const sp = sin(pitch)
  const cp = cos(pitch)
  const rolledZ = y * sr + z * cr
  return [x * cp + rolledZ * sp, y * cr - z * sr, -x * sp + rolledZ * cp]
}

/** R v for a row-major R. */
const rotate = (r: Float64Array, x: number, y: number, z: number): Vec3 => [
  (r[0] ?? 0) * x + (r[1] ?? 0) * y + (r[2] ?? 0) * z,
  (r[3] ?? 0) * x + (r[4] ?? 0) * y + (r[5] ?? 0) * z,
  (r[6] ?? 0) * x + (r[7] ?? 0) * y + (r[8] ?? 0) * z,
]

/** The world angular velocity of Euler rates: yaw's about world z, pitch's about the yawed y, roll's about body x. */
const angularVelocityOf = (hull: Float64Array): Vec3 => {
  const pitch = hull[BODY.pitch] ?? 0
  const yaw = hull[BODY.yaw] ?? 0
  const rollRate = hull[BODY.rollRate] ?? 0
  const pitchRate = hull[BODY.pitchRate] ?? 0
  const sy = sin(yaw)
  const cy = cos(yaw)
  const cp = cos(pitch)
  return [
    -pitchRate * sy + rollRate * cp * cy,
    pitchRate * cy + rollRate * cp * sy,
    (hull[BODY.yawRate] ?? 0) - rollRate * sin(pitch),
  ]
}

/** The centre of gravity's world velocity from the levelled axes, which differ from the world's by yaw alone. */
const worldVelocityOf = (hull: Float64Array): Vec3 => {
  const yaw = hull[BODY.yaw] ?? 0
  const u = hull[BODY.u] ?? 0
  const v = hull[BODY.v] ?? 0
  return [u * cos(yaw) - v * sin(yaw), u * sin(yaw) + v * cos(yaw), hull[BODY.w] ?? 0]
}

/**
 * Writes the pose of a hull state's body (BODY at its head) as the rig reads one: the body origin's world position and
 * the body to world rotation. `centre` is the load's centre of gravity, body frame.
 */
export const writePose = (hull: Float64Array, centre: Vec3, pose: RigPose): void => {
  writeRotation(hull[BODY.roll] ?? 0, hull[BODY.pitch] ?? 0, hull[BODY.yaw] ?? 0, pose.rotation)
  const [cx, cy, cz] = rotate(pose.rotation, centre[0], centre[1], centre[2])
  pose.position[0] = (hull[BODY.x] ?? 0) - cx
  pose.position[1] = (hull[BODY.y] ?? 0) - cy
  pose.position[2] = (hull[BODY.z] ?? 0) - cz
}

/** Writes the rig's motion for a step from a hull state: its pose, and the body origin's and the body's world velocities. */
export const writeMotion = (hull: Float64Array, centre: Vec3, motion: RigMotion): void => {
  writePose(hull, centre, motion)
  const [wx, wy, wz] = angularVelocityOf(hull)
  const [vx, vy, vz] = worldVelocityOf(hull)
  // The origin's arm from the centre of gravity is -R c, so its velocity is that of G less omega x R c.
  const rx = (hull[BODY.x] ?? 0) - (motion.position[0] ?? 0)
  const ry = (hull[BODY.y] ?? 0) - (motion.position[1] ?? 0)
  const rz = (hull[BODY.z] ?? 0) - (motion.position[2] ?? 0)
  motion.velocity[0] = vx - (wy * rz - wz * ry)
  motion.velocity[1] = vy - (wz * rx - wx * rz)
  motion.velocity[2] = vz - (wx * ry - wy * rx)
  motion.angularVelocity[0] = wx
  motion.angularVelocity[1] = wy
  motion.angularVelocity[2] = wz
}

/**
 * The hull's wrench, levelled axes about the centre of gravity, from a load in the body frame of the hull state's
 * attitude about the body origin (the rig's), and a moment already in the levelled axes about the centre of gravity (a
 * mass control's). A moment about the origin O is one about G plus (O - G) x F, and O - G is -c in the body frame.
 */
export const wrenchOf = (
  hull: Float64Array,
  centre: Vec3,
  force: Float64Array,
  moment: Float64Array,
  extraMoment: Vec3,
): Wrench => {
  const roll = hull[BODY.roll] ?? 0
  const pitch = hull[BODY.pitch] ?? 0
  const fx = force[0] ?? 0
  const fy = force[1] ?? 0
  const fz = force[2] ?? 0
  const [cx, cy, cz] = centre
  const mx = (moment[0] ?? 0) - (cy * fz - cz * fy)
  const my = (moment[1] ?? 0) - (cz * fx - cx * fz)
  const mz = (moment[2] ?? 0) - (cx * fy - cy * fx)
  const m = levelled(roll, pitch, mx, my, mz)
  return {
    force: levelled(roll, pitch, fx, fy, fz),
    moment: [m[0] + extraMoment[0], m[1] + extraMoment[1], m[2] + extraMoment[2]],
  }
}

/**
 * N m, levelled axes about the centre of gravity: the moment of a weight of `weight` N moved by `displacement` (body
 * frame, m) from where the load condition holds it. The weight is down the world's z, which is the levelled z.
 */
export const weightMoment = (hull: Float64Array, weight: number, displacement: Vec3): Vec3 => {
  const [dx, dy] = levelled(hull[BODY.roll] ?? 0, hull[BODY.pitch] ?? 0, ...displacement)
  return [-weight * dy, weight * dx, 0]
}

/**
 * The hull law's start velocities from a body-frame start: the levelled linear velocity of the centre of gravity, and
 * the Euler rates of a body angular velocity (p, q, r) for R = Rz Ry Rx.
 */
export const startVelocities = (
  roll: number,
  pitch: number,
  linear: Vec3,
  angular: Vec3,
): { readonly velocity: Vec3; readonly rates: Vec3 } => {
  const [p, q, r] = angular
  const sr = sin(roll)
  const cr = cos(roll)
  const across = q * sr + r * cr
  return {
    velocity: levelled(roll, pitch, ...linear),
    rates: [p + across * tan(pitch), q * cr - r * sr, across / cos(pitch)],
  }
}

/**
 * A ship's rigid body read from its hull state (BODY at its head), with the frame of each part named. `centre` is the
 * load's centre of gravity, body frame.
 */
export interface ShipBody {
  /** m, world: where the hull law holds the body. */
  readonly centreOfGravity: Vec3
  /** m, world: the body origin, the drawing's origin, which the rig and the derived rig shapes are placed from. */
  readonly origin: Vec3
  /** rad: heel to starboard, trim bow down, heading counter-clockwise from east. */
  readonly roll: number
  readonly pitch: number
  readonly yaw: number
  /** Body to world, row major. */
  readonly rotation: Float64Array
  /** m/s, the centre of gravity's, in the levelled axes that turn with yaw: ahead, to port, up. */
  readonly velocity: Vec3
  /** m/s, the centre of gravity's, world. */
  readonly worldVelocity: Vec3
  /** rad/s: the rates of roll, pitch and yaw themselves. */
  readonly rates: Vec3
  /** rad/s, world. */
  readonly angularVelocity: Vec3
}

export const bodyOf = (hull: Float64Array, centre: Vec3): ShipBody => {
  const pose = { position: new Float64Array(3), rotation: new Float64Array(9) }
  writePose(hull, centre, pose)
  return {
    centreOfGravity: [hull[BODY.x] ?? 0, hull[BODY.y] ?? 0, hull[BODY.z] ?? 0],
    origin: [pose.position[0] ?? 0, pose.position[1] ?? 0, pose.position[2] ?? 0],
    roll: hull[BODY.roll] ?? 0,
    pitch: hull[BODY.pitch] ?? 0,
    yaw: hull[BODY.yaw] ?? 0,
    rotation: pose.rotation,
    velocity: [hull[BODY.u] ?? 0, hull[BODY.v] ?? 0, hull[BODY.w] ?? 0],
    worldVelocity: worldVelocityOf(hull),
    rates: [hull[BODY.rollRate] ?? 0, hull[BODY.pitchRate] ?? 0, hull[BODY.yawRate] ?? 0],
    angularVelocity: angularVelocityOf(hull),
  }
}
