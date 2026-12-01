import type { EnvironmentQuery } from '@luovi/core'
import { cos, max, min, sin } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import { buoyancy } from './buoyancy.ts'
import { stationKinematics } from './kinematics.ts'
import { stateLayout } from './layout.ts'
import type { PreparedHull } from './prepared.ts'
import { fitRadiation, MEMORY_BLOCKS } from './radiation.ts'
import { friction, waveDrag } from './resistance.ts'
import { prepareSections } from './sections.ts'
import { advanceWater, applySliceImpulses, lateralForces, startSlices } from './slices.ts'
import { BODY, READOUT } from './types.ts'
import type { CaptiveMotion, HullLines, HullStart, HullStepInput, PrepareOptions } from './types.ts'
import { advanceMemory, verticalForces } from './vertical.ts'
import { createWorkspace, resetSums } from './workspace.ts'
import type { Sums } from './workspace.ts'

const runningIntegral = (values: Float64Array, h: number): Float64Array => {
  const out = new Float64Array(values.length)
  for (let i = 1; i < values.length; i += 1) {
    out[i] = (out[i - 1] ?? 0) + 0.5 * ((values[i] ?? 0) + (values[i - 1] ?? 0)) * h
  }
  return out
}

/** Prepares a boat: its section tables, the radiation memory's fit and the step's scratch space. */
export const createHull = (lines: HullLines, options: PrepareOptions = {}): PreparedHull => {
  const sections = prepareSections(lines, options)
  const n = sections.stationCount
  const h = sections.spacing
  const layout = stateLayout(n, MEMORY_BLOCKS)
  const strip = new Float64Array(n).fill(h)
  strip[0] = 0.5 * h
  strip[n - 1] = 0.5 * h
  return {
    lines,
    sections,
    stateLength: layout.length,
    layout,
    radiation: fitRadiation(MEMORY_BLOCKS),
    strip,
    length: (n - 1) * h,
    sharpnessIntegral: runningIntegral(sections.sharpness, h),
    canoeSharpnessIntegral: runningIntegral(sections.canoeSharpness, h),
    turningIntegral: runningIntegral(sections.turning, h),
    workspace: createWorkspace(n, layout.sliceSlots, MEMORY_BLOCKS),
  }
}

/** Water at rest with unit density and gravity: the start's water impulse comes out over density. */
const STILL_WATER: EnvironmentQuery = {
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

/**
 * A hull's state at its start: the body as given, the water around it unloaded (it takes up the load of its passage
 * over the first hull length of travel, as a towed model does) but for the momentum the start's motion relative to the
 * sea gives the entrained water sideways and vertically, the stations attached, no waves radiated yet. Without a
 * sea the start is in still water; a start in a seaway must name its environment and the tick of its first step, or
 * the water's impulse is wrong by the orbital motion and the first step kicks the hull.
 */
export const createHullState = (
  hull: PreparedHull,
  start: HullStart = {},
  sea?: Pick<HullStepInput, 'environment' | 'tick'>,
): Float64Array => {
  const { layout, lines, sections } = hull
  const state = new Float64Array(layout.length)
  const [x, y, z] = start.position ?? [0, 0, lines.centreOfGravity[1]]
  const [u, v, w] = start.velocity ?? [0, 0, 0]
  const [rollRate, pitchRate, yawRate] = start.rates ?? [0, 0, 0]
  state.set(
    [
      x,
      y,
      z,
      start.roll ?? 0,
      start.pitch ?? 0,
      start.yaw ?? 0,
      u,
      v,
      w,
      rollRate,
      pitchRate,
      yawRate,
      start.rudder ?? 0,
    ],
    0,
  )
  // Half a spacing puts the slices midway between stations, so their cells (one spacing wide) tile the hull from the
  // first station to the last exactly; from zero the end slices' cells would reach half a spacing past each end, where
  // the sections are held, and count the end sections half again.
  state[layout.waterTravel] = 0.5 * sections.spacing
  for (let i = 0; i < sections.stationCount; i += 1) state[layout.stationFlow + 2 * i] = 1
  resetSums(hull.workspace.sums)
  stationKinematics(hull, state, sea?.environment ?? STILL_WATER, sea?.tick ?? 0)
  verticalForces(hull, state, 1, 1, 1)
  const { sums } = hull.workspace
  state[layout.waterImpulse] = sums.h33 * w + sums.h35 * pitchRate + sums.impulse
  state[layout.waterImpulse + 1] = sums.h35 * w + sums.h55 * pitchRate + sums.impulsePitch
  startSlices(hull, state)
  return state
}

const solve3 = (
  a11: number,
  a12: number,
  a13: number,
  a22: number,
  a23: number,
  a33: number,
  b1: number,
  b2: number,
  b3: number,
  out: Float64Array,
): void => {
  const c11 = a22 * a33 - a23 * a23
  const c12 = a13 * a23 - a12 * a33
  const c13 = a12 * a23 - a13 * a22
  const det = a11 * c11 + a12 * c12 + a13 * c13
  const c22 = a11 * a33 - a13 * a13
  const c23 = a12 * a13 - a11 * a23
  const c33 = a11 * a22 - a12 * a12
  out[0] = (c11 * b1 + c12 * b2 + c13 * b3) / det
  out[1] = (c12 * b1 + c22 * b2 + c23 * b3) / det
  out[2] = (c13 * b1 + c23 * b2 + c33 * b3) / det
}

/**
 * rad: the blade's angle at the step's end. It follows the helm's command at no more than the law's tiller rate, so a
 * change of command pushes the water by the same amount whatever the step's length.
 */
const bladeAngle = (state: Float64Array, commanded: number, dt: number): number => {
  const previous = state[BODY.rudder] ?? 0
  const reach = hullLaw.tillerRate.value * dt
  return previous + min(reach, max(-reach, commanded - previous))
}

/** Every water force of the step at the body's present motion, and the resistances, into the workspace's sums. */
const waterForces = (
  hull: PreparedHull,
  state: Float64Array,
  input: HullStepInput,
  blade: number,
  resistance: Float64Array,
): void => {
  const { environment, tick, dt } = input
  const { waterDensity: density, gravity, waterKinematicViscosity: viscosity } = environment.constants
  const { sums } = hull.workspace
  resetSums(sums)
  stationKinematics(hull, state, environment, tick)
  buoyancy(hull, density, gravity)
  verticalForces(hull, state, dt, density, gravity)
  lateralForces(hull, state, blade, dt, density, gravity)
  const u = state[BODY.u] ?? 0
  resistance[0] = friction(u, sums.wetted, hull.lines.waveDrag.length, density, viscosity)
  resistance[1] = waveDrag(u, hull.lines.waveDrag, hull.lines.mass, gravity)
}

const writeReadout = (sums: Sums, friction: number, wave: number, out: Float64Array): void => {
  out[READOUT.hullSide] = sums.hullSide
  out[READOUT.rudderSide] = sums.rudderSide
  out[READOUT.sliceSurge] = sums.surge
  out[READOUT.friction] = friction
  out[READOUT.waveDrag] = wave
  out[READOUT.buoyancy] = sums.buoyancyZ
  out[READOUT.yawMoment] = sums.yaw + sums.buoyancyYaw + sums.centreY * (friction + wave)
  out[READOUT.rollMoment] = sums.roll + sums.buoyancyRoll
  out[READOUT.pitchMoment] = sums.pitch + sums.bladePitch + sums.buoyancyPitch
  out[READOUT.hingeMoment] = sums.hinge
  const weight = sums.rudderWeight
  out[READOUT.rudderAttachment] = weight > 0 ? sums.rudderAttachment / weight : 1
  out[READOUT.rudderAir] = weight > 0 ? sums.rudderAirWeight / weight : 0
  out[READOUT.rudderFlowAngle] = weight > 0 ? sums.rudderFlow / weight : 0
  out[READOUT.entrainedSway] = sums.m11
}

/** Advances position and heading with the step's end velocities. */
const advancePosition = (state: Float64Array, dt: number): void => {
  const yaw = state[BODY.yaw] ?? 0
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  state[BODY.x] = (state[BODY.x] ?? 0) + (u * cos(yaw) - v * sin(yaw)) * dt
  state[BODY.y] = (state[BODY.y] ?? 0) + (u * sin(yaw) + v * cos(yaw)) * dt
  state[BODY.yaw] = yaw + (state[BODY.yawRate] ?? 0) * dt
}

/**
 * One step of the hull (ADR 0014 step 7): the semi-implicit update of the reference model. Sway, yaw and roll are
 * solved together with the entrained water in the mass matrix; heave and pitch in boat plus water momentum, so the
 * change of the water's added mass with immersion is a force; surge explicitly. The wrench is everything that is not
 * water. Roll, pitch and yaw advance as Euler angles by their rates.
 */
export const stepHull = (
  hull: PreparedHull,
  state: Float64Array,
  input: HullStepInput,
  readout?: Float64Array,
): void => {
  const { dt, wrench, environment } = input
  const { waterDensity: density, gravity } = environment.constants
  const { lines, layout } = hull
  const { sums, resistance, solution } = hull.workspace
  const blade = bladeAngle(state, input.controls.rudder, dt)
  waterForces(hull, state, input, blade, resistance)
  const rf = resistance[0] ?? 0
  const rw = resistance[1] ?? 0

  const mass = lines.mass
  const { roll: kRoll, pitch: kPitch, yaw: kYaw } = lines.radiiOfGyration
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  const w = state[BODY.w] ?? 0
  const r = state[BODY.yawRate] ?? 0
  const q = state[BODY.pitchRate] ?? 0
  const pitch = state[BODY.pitch] ?? 0

  // Sway, yaw, roll; the levelled axes turn with yaw, hence -m u r.
  const f1 = sums.side + sums.buoyancyY + wrench.force[1] - mass * u * r
  const f2 = sums.yaw + sums.buoyancyYaw + sums.centreY * (rf + rw) + wrench.moment[2]
  const f3 = sums.roll + sums.buoyancyRoll + wrench.moment[0]
  solve3(
    mass + sums.m11,
    sums.m12,
    sums.m13,
    mass * kYaw * kYaw + sums.m22,
    sums.m23,
    mass * kRoll * kRoll + sums.m33,
    f1 * dt + sums.b1,
    f2 * dt + sums.b2,
    f3 * dt + sums.b3,
    solution,
  )
  const dv = solution[0] ?? 0
  const dr = solution[1] ?? 0
  const dp = solution[2] ?? 0

  // Heave and pitch in total momentum: (M + h33) w' + h35 q' + Pex = M w + (the water's impulse last step) + F dt.
  const pitchInertia = mass * kPitch * kPitch
  const heave = sums.heave + sums.bladeHeave + sums.buoyancyZ - mass * gravity + wrench.force[2]
  const pitchMoment = sums.pitch + sums.bladePitch + sums.buoyancyPitch + wrench.moment[1]
  const impulse = density * (state[layout.waterImpulse] ?? 0)
  const impulsePitch = density * (state[layout.waterImpulse + 1] ?? 0)
  const r1 = mass * w + impulse - sums.impulse + heave * dt
  const r2 = pitchInertia * q + impulsePitch - sums.impulsePitch + pitchMoment * dt
  const a11 = mass + sums.h33 + sums.c33 * dt
  const a12 = sums.h35 + sums.c35 * dt
  const a22 = pitchInertia + sums.h55 + sums.c55 * dt
  const det = a11 * a22 - a12 * a12
  const wNew = (r1 * a22 - r2 * a12) / det
  const qNew = (a11 * r2 - a12 * r1) / det
  const impulseNew = sums.h33 * wNew + sums.h35 * qNew + sums.impulse
  advanceMemory(hull, state, wNew, qNew, dt)
  // The dynamic vertical force acts square to the hull's axis, so a pitched hull feels part of it fore and aft.
  const surgeOfHeave = (-(impulseNew - impulse) / dt + sums.heaveDamping) * sin(pitch)
  state[layout.waterImpulse] = impulseNew / density
  state[layout.waterImpulse + 1] = (sums.h35 * wNew + sums.h55 * qNew + sums.impulsePitch) / density

  const surge =
    sums.surge + sums.buoyancyX - rf - rw + r * (mass * v + sums.sideImpulse) + surgeOfHeave + wrench.force[0]
  const du = (surge * dt) / (mass * (1 + hullLaw.surgeAddedMass.value))

  applySliceImpulses(hull, state, dv, dr, dp)
  advanceWater(hull, state, u * dt)

  state[BODY.u] = u + du
  state[BODY.v] = v + dv
  state[BODY.w] = wNew
  state[BODY.yawRate] = r + dr
  state[BODY.rollRate] = (state[BODY.rollRate] ?? 0) + dp
  state[BODY.pitchRate] = qNew
  state[BODY.z] = (state[BODY.z] ?? 0) + wNew * dt
  state[BODY.roll] = (state[BODY.roll] ?? 0) + (state[BODY.rollRate] ?? 0) * dt
  state[BODY.pitch] = pitch + qNew * dt
  state[BODY.rudder] = blade
  advancePosition(state, dt)
  if (readout !== undefined) writeReadout(sums, rf, rw, readout)
}

/**
 * The captive rig: the body is held to the prescribed motion, as a towing carriage holds a model, while the water's
 * state advances; the forces are read out and the body does not respond. The blade follows the controls as in a free
 * step.
 */
export const towHull = (
  hull: PreparedHull,
  state: Float64Array,
  motion: CaptiveMotion,
  input: HullStepInput,
  readout?: Float64Array,
): void => {
  const { dt } = input
  const { layout } = hull
  const { sums, resistance } = hull.workspace
  const blade = bladeAngle(state, input.controls.rudder, dt)
  state[BODY.u] = motion.velocity[0]
  state[BODY.v] = motion.velocity[1]
  state[BODY.w] = motion.velocity[2]
  state[BODY.rollRate] = motion.rates[0]
  state[BODY.pitchRate] = motion.rates[1]
  state[BODY.yawRate] = motion.rates[2]
  state[BODY.roll] = motion.roll
  state[BODY.pitch] = motion.pitch
  state[BODY.z] = motion.height
  waterForces(hull, state, input, blade, resistance)
  const density = input.environment.constants.waterDensity
  const q = motion.rates[1]
  const w = motion.velocity[2]
  advanceMemory(hull, state, w, q, dt)
  state[layout.waterImpulse] = (sums.h33 * w + sums.h35 * q + sums.impulse) / density
  state[layout.waterImpulse + 1] = (sums.h35 * w + sums.h55 * q + sums.impulsePitch) / density
  applySliceImpulses(hull, state, 0, 0, 0)
  advanceWater(hull, state, motion.velocity[0] * dt)
  state[BODY.rudder] = blade
  advancePosition(state, dt)
  if (readout !== undefined) writeReadout(sums, resistance[0] ?? 0, resistance[1] ?? 0, readout)
}
