import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../mesh.ts'
import type { Pose } from './solved.ts'

// A fitting's pose and what is done with one: made from an up and a forward, turned by a mount's heading, reflected
// for the other hand, and used to carry a point or a direction of the fitting's own frame into the body's.

/** A side of a spar by the body axis it faces with the rig at rest. */
export const FACES = {
  fore: [1, 0, 0],
  aft: [-1, 0, 0],
  port: [0, 1, 0],
  starboard: [0, -1, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
} as const

/** `direction` with its part along the unit vector `up` taken out: laid into the plane square to `up`. */
export const laid = (direction: Vec3, up: Vec3): Vec3 => sub(direction, scale(up, dot(direction, up)))

/** The pose at `origin` whose +z is `up` and whose +x is `forward` laid square to it. */
export const poseOf = (origin: Vec3, forward: Vec3, up: Vec3): Pose => {
  const z = normalize(up, [0, 0, 1])
  // A surface that faces dead ahead or astern has no bow's direction in it; the body's up serves there.
  const flat = laid(forward, z)
  const x = normalize(dot(flat, flat) > 1e-12 ? flat : laid([0, 0, 1], z), [1, 0, 0])
  return { origin, x, y: cross(z, x), z }
}

export const placeIn = (pose: Pose, [x, y, z]: Vec3): Vec3 => [
  pose.origin[0] + pose.x[0] * x + pose.y[0] * y + pose.z[0] * z,
  pose.origin[1] + pose.x[1] * x + pose.y[1] * y + pose.z[1] * z,
  pose.origin[2] + pose.x[2] * x + pose.y[2] * y + pose.z[2] * z,
]

export const turnIn = (pose: Pose, [x, y, z]: Vec3): Vec3 => [
  pose.x[0] * x + pose.y[0] * y + pose.z[0] * z,
  pose.x[1] * x + pose.y[1] * y + pose.z[1] * z,
  pose.x[2] * x + pose.y[2] * y + pose.z[2] * z,
]

/** A mount's last two steps: the frame turned about its own +z by `heading`, then moved by `offset` along the turned axes. */
export const turned = (pose: Pose, heading: number, offset: Vec3): Pose => {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)]
  const x = add(scale(pose.x, cos), scale(pose.y, sin))
  const y = sub(scale(pose.y, cos), scale(pose.x, sin))
  const stood = { origin: pose.origin, x, y, z: pose.z }
  return { ...stood, origin: placeIn(stood, offset) }
}

export const mirrored = (v: Vec3): Vec3 => [v[0], -v[1], v[2]]

/**
 * The pose of a fitting's mirror image: origin, x and z reflected in the centreplane and y made right-handed again,
 * which is why the image's mesh and ports are reflected in their own frame's y.
 */
export const reflected = (pose: Pose): Pose => {
  const [x, z] = [mirrored(pose.x), mirrored(pose.z)]
  return { origin: mirrored(pose.origin), x, y: cross(z, x), z }
}
