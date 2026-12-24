import type { Camera, RenderSettings } from '@luovi/render-scene'
import { azimuthOf, toRadians } from './angles.ts'

/** The orbit the tool opens on: 40 m out from the origin, looking down a little, facing south. */
const initialCamera: Camera = {
  mode: 'orbit',
  target: [0, 0, 0],
  distance: 40,
  yaw: toRadians(-90),
  pitch: toRadians(-8),
}

/**
 * The render settings the tool opens with. The Sun stands as on a Baltic summer afternoon, 35 degrees up in the
 * south-west (spec #26, ADR 0012); the exposure is one stop over the meter, which leaves a sunlit white deck its
 * shading and its non-skid, now that her shade is lit by her own surfaces and sails and no longer wants lifting.
 */
export const initialSettings: RenderSettings = {
  sunElevation: toRadians(35),
  sunAzimuth: azimuthOf(225),
  exposureCompensation: 1,
  camera: initialCamera,
}
