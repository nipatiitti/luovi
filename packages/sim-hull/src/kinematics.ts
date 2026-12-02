import { TICKS_PER_SECOND } from '@luovi/core'
import type { EnvironmentQuery } from '@luovi/core'
import { atan2, cos, max, min, sin } from '@luovi/core/math'
import type { Floating, PreparedHull } from './prepared.ts'
import { BODY, SECTION, SECTION_STRIDE } from './types.ts'

/**
 * rad: a blade's lateral offset and its vertical coupling go with tan(heel), which a blade lying flat would make
 * infinite; held here, about 80 degrees, as the reference model held them.
 */
export const HEEL_TANGENT_LIMIT = 1.4

/**
 * rad, bow down: the hull's pitch from the trim of the design flotation, the attitude its stations were drawn to float
 * at. The slender-body terms (a section moving ahead along a pitched axis meets the water at u sin of this, and its
 * vertical force leans fore and aft by it) read this angle, not the pitch of the drawing's own axis, so where a drawing
 * puts its datum does not change a force: the reference model met trim this way, its lines drawn level at their load.
 */
export const pitchFromDesign = (hull: PreparedHull, state: Float64Array): number =>
  (state[BODY.pitch] ?? 0) - hull.block.waveDrag.flotation.trim

/** Water at rest with unit density and gravity: a start's water impulse comes out over density. */
export const STILL_WATER: EnvironmentQuery = {
  water: (_tick, _points, out) => {
    out.fill(0)
  },
  wind: (_tick, _points, out) => {
    out.fill(0)
  },
  depth: (_points, out) => {
    out.fill(Infinity)
  },
  constants: { waterDensity: 1, waterKinematicViscosity: 1, airDensity: 1, gravity: 1 },
}

/** 1/s: what a difference between this tick's water and the previous tick's is divided by; zero at tick 0, which has no previous tick, so the difference is multiplied away. */
const tickRate = (tick: number): number => (tick > 0 ? TICKS_PER_SECOND : 0)

/**
 * A body-frame offset (bx, by, bz) in levelled axes, written into out: the body rotates from levelled axes by pitch
 * about y, then roll about x, given here by their sines and cosines; levelled axes turn with yaw only.
 */
export const toLevelled = (
  bx: number,
  by: number,
  bz: number,
  sr: number,
  cr: number,
  sp: number,
  cp: number,
  out: Float64Array,
): void => {
  const rolledZ = by * sr + bz * cr
  out[0] = bx * cp + rolledZ * sp
  out[1] = by * cr - bz * sr
  out[2] = -bx * sp + rolledZ * cp
}

/**
 * Each station's datum point from the rigid body: its offset from the centre of gravity in levelled axes and its world
 * position, which is also where the sea is first asked. A centre off the centreplane puts every datum point beside
 * it, so the buoyancy's lever about it carries the weight's heeling moment.
 */
const placeDatumPoints = (hull: Floating, state: Float64Array): void => {
  const { sections, workspace: ws } = hull
  const [xG, yG, zG] = hull.load.centre
  const roll = state[BODY.roll] ?? 0
  const pitch = state[BODY.pitch] ?? 0
  const yaw = state[BODY.yaw] ?? 0
  const sr = sin(roll)
  const cr = cos(roll)
  const sp = sin(pitch)
  const cp = cos(pitch)
  const sy = sin(yaw)
  const cy = cos(yaw)
  const xW = state[BODY.x] ?? 0
  const yW = state[BODY.y] ?? 0
  const zW = state[BODY.z] ?? 0
  const { points, offset } = ws
  for (let i = 0; i < sections.stationCount; i += 1) {
    toLevelled((sections.x[i] ?? 0) - xG, -yG, -zG, sr, cr, sp, cp, offset)
    const dx = offset[0] ?? 0
    const dy = offset[1] ?? 0
    const dz = offset[2] ?? 0
    ws.dx[i] = dx
    ws.dy[i] = dy
    ws.dz[i] = dz
    const east = xW + dx * cy - dy * sy
    const north = yW + dx * sy + dy * cy
    const up = zW + dz
    ws.east[i] = east
    ws.north[i] = north
    ws.up[i] = up
    points[3 * i] = east
    points[3 * i + 1] = north
    points[3 * i + 2] = up
  }
}

/**
 * Each station's attitude against the sea and its section sampled there. A station's heel is its heel against the
 * local apparent vertical (gravity less the water's acceleration at the datum point), so a hull on a wave face rights
 * itself to the face; its level is the surface's height above the datum point.
 */
const sampleAttitudes = (hull: Floating, state: Float64Array, environment: EnvironmentQuery, tick: number): void => {
  const { sections, workspace: ws } = hull
  const { water, previous } = ws
  const gravity = environment.constants.gravity
  const roll = state[BODY.roll] ?? 0
  const yaw = state[BODY.yaw] ?? 0
  const sy = sin(yaw)
  const cy = cos(yaw)
  const rate = tickRate(tick)
  environment.water(tick, ws.stationPoints, ws.stationWater)
  // At tick 0 the previous answers are this tick's, so nothing a step against another state left here is read.
  if (rate > 0) environment.water(tick - 1, ws.stationPoints, ws.stationPrevious)
  else ws.stationPrevious.set(ws.stationWater)
  for (let i = 0; i < sections.stationCount; i += 1) {
    const o = 4 * i
    const ae = ((water[o + 1] ?? 0) - (previous[o + 1] ?? 0)) * rate
    const an = ((water[o + 2] ?? 0) - (previous[o + 2] ?? 0)) * rate
    const au = ((water[o + 3] ?? 0) - (previous[o + 3] ?? 0)) * rate
    ws.heel[i] = roll + atan2(-ae * sy + an * cy, gravity + au)
    ws.level[i] = (water[o] ?? 0) - (ws.up[i] ?? 0)
  }
  sections.sample(ws.heel, ws.level, ws.section)
}

/**
 * Asks the sea at the depth where each law acts: at the sideways force's height for the lateral law, held between the
 * surface and the section's deepest point, at the immersed centroid for buoyancy and the vertical law. The answers
 * replace the datum points' in the workspace.
 */
const querySeaAtLaws = (hull: PreparedHull, state: Float64Array, environment: EnvironmentQuery, tick: number): void => {
  const { sections, workspace: ws } = hull
  const { points, water, section } = ws
  const n = sections.stationCount
  const yaw = state[BODY.yaw] ?? 0
  const sy = sin(yaw)
  const cy = cos(yaw)
  for (let i = 0; i < n; i += 1) {
    const s = i * SECTION_STRIDE
    const cy0 = section[s + SECTION.centroidY] ?? 0
    points[3 * i] = ws.east[i] ?? 0
    points[3 * i + 1] = ws.north[i] ?? 0
    // A wide shallow section's sway added mass can act above the water: right as a lever, but the orbital velocity
    // the section moves water against is the water's own, between the surface and the section's foot.
    const level = ws.level[i] ?? 0
    const lateral = min(level, max(level - (section[s + SECTION.depth] ?? 0), section[s + SECTION.swayMassZ] ?? 0))
    points[3 * i + 2] = (ws.up[i] ?? 0) + lateral
    const c = 3 * (n + i)
    points[c] = (ws.east[i] ?? 0) - cy0 * sy
    points[c + 1] = (ws.north[i] ?? 0) + cy0 * cy
    points[c + 2] = (ws.up[i] ?? 0) + (section[s + SECTION.centroidZ] ?? 0)
  }
  environment.water(tick, points, water)
  if (tickRate(tick) > 0) environment.water(tick - 1, ws.centroidPoints, ws.centroidPrevious)
  else ws.centroidPrevious.set(ws.centroidWater)
}

/**
 * Each station's motion relative to the water the laws read: the lateral lever and the orbital velocity across the
 * hull at the sideways force's height, the section's speed up through the water, and the water's velocity and
 * acceleration at the immersed centroid.
 */
const relativeMotion = (hull: PreparedHull, state: Float64Array, tick: number): void => {
  const { sections, workspace: ws } = hull
  const { water, previous, section } = ws
  const n = sections.stationCount
  const yaw = state[BODY.yaw] ?? 0
  const sy = sin(yaw)
  const cy = cos(yaw)
  const w = state[BODY.w] ?? 0
  const pitchRate = state[BODY.pitchRate] ?? 0
  const forward = (state[BODY.u] ?? 0) * sin(pitchFromDesign(hull, state))
  const rate = tickRate(tick)
  for (let i = 0; i < n; i += 1) {
    const s = i * SECTION_STRIDE
    const l = 4 * i
    const c = 4 * (n + i)
    ws.lever[i] = (ws.dz[i] ?? 0) + (section[s + SECTION.swayMassZ] ?? 0)
    ws.orbitalSide[i] = -(water[l + 1] ?? 0) * sy + (water[l + 2] ?? 0) * cy
    // Square to the hull's axis: a pitched hull moving ahead meets the water at u sin(pitch), as strip theory has it.
    ws.rise[i] = w - pitchRate * (ws.dx[i] ?? 0) + forward - (water[l + 3] ?? 0)
    ws.orbitalUp[i] = water[c + 3] ?? 0
    const ae = ((water[c + 1] ?? 0) - (previous[c + 1] ?? 0)) * rate
    const an = ((water[c + 2] ?? 0) - (previous[c + 2] ?? 0)) * rate
    ws.accelX[i] = ae * cy + an * sy
    ws.accelY[i] = -ae * sy + an * cy
    ws.accelZ[i] = ((water[c + 3] ?? 0) - (previous[c + 3] ?? 0)) * rate
  }
}

/**
 * Each station's attitude from the rigid body and the sea, and its section sampled there (ADR 0014 step 1): all that
 * buoyancy in still water reads.
 */
export const placeSections = (
  hull: Floating,
  state: Float64Array,
  environment: EnvironmentQuery,
  tick: number,
): void => {
  placeDatumPoints(hull, state)
  sampleAttitudes(hull, state, environment, tick)
}

/**
 * Each station's attitude from the rigid body and the sea, the sections sampled at it, and its motion through the
 * water (ADR 0014 steps 1 and 2). The water's acceleration is its orbital velocity's change since the previous tick at
 * the same points; at tick 0 there is no previous tick and it is zero.
 */
export const stationKinematics = (
  hull: PreparedHull,
  state: Float64Array,
  environment: EnvironmentQuery,
  tick: number,
): void => {
  placeSections(hull, state, environment, tick)
  querySeaAtLaws(hull, state, environment, tick)
  relativeMotion(hull, state, tick)
}
