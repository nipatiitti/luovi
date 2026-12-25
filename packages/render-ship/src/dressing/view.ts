import type { Vec3 } from '../mesh.ts'
import type { P2 } from './curve.ts'

// The six sides an outline can be seen from, each as a plane to draw in and a height off it toward the eye, so that
// what is built on an outline is written once and never asks which body axis it looks along.

export type View = 'above' | 'below' | 'port' | 'starboard' | 'ahead' | 'astern'

export interface Plane {
  /** From the drawing toward the eye, a unit vector of the body frame. */
  readonly eye: Vec3
  /** A body point as the view draws it: [x, y] from above or below, [x, z] from a side, [y, z] from an end. */
  readonly flat: (point: Vec3) => P2
  /** How far toward the eye a body point lies. */
  readonly height: (point: Vec3) => number
  /** The height of a coordinate written along the view's own axis. */
  readonly level: (coordinate: number) => number
  /** The body point drawn at `at`, `height` toward the eye. A height of 0 carries a direction of the drawing over. */
  readonly body: (at: P2, height: number) => Vec3
}

/** The two body axes a view draws in, the one it looks along, and which way along that one the eye stands. */
const AXES = {
  above: [0, 1, 2, 1],
  below: [0, 1, 2, -1],
  port: [0, 2, 1, 1],
  starboard: [0, 2, 1, -1],
  ahead: [1, 2, 0, 1],
  astern: [1, 2, 0, -1],
} as const

export const planeOf = (view: View): Plane => {
  const [u, v, w, sign] = AXES[view]
  const body = (at: P2, height: number): Vec3 => {
    const point: [number, number, number] = [0, 0, 0]
    point[u] = at[0]
    point[v] = at[1]
    point[w] = sign * height
    return point
  }
  return {
    eye: body([0, 0], 1),
    flat: (point) => [point[u], point[v]],
    height: (point) => sign * point[w],
    level: (coordinate) => sign * coordinate,
    body,
  }
}
