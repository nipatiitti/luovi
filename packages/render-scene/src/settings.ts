import type { Camera, Vec3 } from './camera.ts'

/**
 * What the viewer chooses, never what the scenario says (ADR 0012): the tool owns one of these and hands it to the
 * renderer each frame. Angles are radians; the panel converts degrees and compass bearings at its edge.
 */
export interface RenderSettings {
  /** Height of the Sun's centre above the horizon. */
  readonly sunElevation: number
  /** Direction towards the Sun in the horizontal plane, counter-clockwise from east as the camera's yaw. */
  readonly sunAzimuth: number
  /**
   * Exposure compensation in photographic stops, positive brighter. The exposure itself is metered off the light: at 0
   * a perfect white card facing the Sun sits where the tone curve begins to compress, so no matt surface is pressed
   * toward white. Each stop above that trades the shading of sunlit whites for a brighter sea and sky.
   */
  readonly exposureCompensation: number
  readonly camera: Camera
}

/** World-frame unit vector towards the Sun: east is x, north is y, z up. */
export const sunDirection = (elevation: number, azimuth: number): Vec3 => [
  Math.cos(elevation) * Math.cos(azimuth),
  Math.cos(elevation) * Math.sin(azimuth),
  Math.sin(elevation),
]
