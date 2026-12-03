import { cos, sin } from '@luovi/core/math'
import type { Floating } from './prepared.ts'
import { SECTION, SECTION_STRIDE } from './types.ts'

/**
 * Buoyancy and wave pressure (ADR 0014 step 3): per station the pressure of the undisturbed water on the immersed
 * section, rho times area times (g up plus the water's own acceleration at the centroid), acting at the immersed
 * centroid. Under a crest the water accelerates down and the hull weighs less on it (the Smith effect); on a wave's
 * face it accelerates sideways and pushes the hull. Heave force, righting moments in roll and pitch, and the wave's
 * surge, sway and yaw pushes are all this one force and its levers about the centre of gravity. Also sums the wetted
 * girth and the immersed volume's lateral centre, where friction and wave drag act.
 *
 * The section's centroid is in its own plane, square to the body's x axis: heeled with the section, so its offsets
 * from the station's datum point are across and up in the rolled frame, and the pitch `pitch` (rad, bow down) then
 * turns that plane about the levelled y axis as it turns the datum point's own offset (kinematics.ts). So a centroid
 * cz below the datum point lies cz sin(pitch) along the levelled x from the datum point and cz cos(pitch) below it: in a
 * hull trimmed by the stern the sections' buoyancy acts a little forward of their stations.
 */
export const buoyancy = (hull: Floating, pitch: number, density: number, gravity: number): void => {
  const { sections, strip, workspace: ws } = hull
  const { section, sums } = ws
  const sp = sin(pitch)
  const cp = cos(pitch)
  let volume = 0
  let volumeY = 0
  for (let i = 0; i < sections.stationCount; i += 1) {
    const s = i * SECTION_STRIDE
    const area = (section[s + SECTION.area] ?? 0) * (strip[i] ?? 0)
    const cz = section[s + SECTION.centroidZ] ?? 0
    const rx = (ws.dx[i] ?? 0) + cz * sp
    const ry = (ws.dy[i] ?? 0) + (section[s + SECTION.centroidY] ?? 0)
    const rz = (ws.dz[i] ?? 0) + cz * cp
    const fx = density * area * (ws.accelX[i] ?? 0)
    const fy = density * area * (ws.accelY[i] ?? 0)
    const fz = density * area * (gravity + (ws.accelZ[i] ?? 0))
    sums.buoyancyX += fx
    sums.buoyancyY += fy
    sums.buoyancyZ += fz
    sums.buoyancyRoll += ry * fz - rz * fy
    sums.buoyancyPitch += rz * fx - rx * fz
    sums.buoyancyYaw += rx * fy - ry * fx
    volume += area
    volumeY += area * ry
    sums.wetted += (section[s + SECTION.girth] ?? 0) * (strip[i] ?? 0)
  }
  sums.centreY = volume > 0 ? volumeY / volume : 0
}
