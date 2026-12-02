import type { HullBlock, MassProperties } from '@luovi/core'
import { cos, sin } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import { buoyancy } from './buoyancy.ts'
import { pitchFromDesign, STILL_WATER, stationKinematics } from './kinematics.ts'
import { stateLayout } from './layout.ts'
import type { Floating, PreparedHull } from './prepared.ts'
import { fitRadiation, MEMORY_BLOCKS } from './radiation.ts'
import { friction, waveDrag } from './resistance.ts'
import { prepareGeometry, prepareSections } from './sections.ts'
import { advanceWater, applySliceImpulses, lateralForces, startSlices } from './slices.ts'
import { BODY, READOUT } from './types.ts'
import type { CaptiveMotion, HullStart, HullStepInput, PrepareOptions, Weight } from './types.ts'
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

/** m, each of n stations' length in sums over the hull, spaced h apart: the trapezoid rule's weights. */
const trapezoid = (n: number, h: number): Float64Array => {
  const strip = new Float64Array(n).fill(h)
  strip[0] = 0.5 * h
  strip[n - 1] = 0.5 * h
  return strip
}

/**
 * Prepares a hull block floating a load condition's rigid body (resolveLoad): its section tables, the radiation
 * memory's fit and the step's scratch space. The law turns about the load's centre, wherever it is, and reads its
 * whole inertia tensor but the products that couple pitch with roll and yaw (ADR 0016, Limits).
 */
export const createHull = (block: HullBlock, load: MassProperties, options: PrepareOptions = {}): PreparedHull => {
  const sections = prepareSections(block, options)
  const n = sections.stationCount
  const h = sections.spacing
  const layout = stateLayout(n, MEMORY_BLOCKS)
  return {
    block,
    load,
    sections,
    stateLength: layout.length,
    layout,
    radiation: fitRadiation(MEMORY_BLOCKS),
    strip: trapezoid(n, h),
    length: (n - 1) * h,
    sharpnessIntegral: runningIntegral(sections.sharpness, h),
    canoeSharpnessIntegral: runningIntegral(sections.canoeSharpness, h),
    turningIntegral: runningIntegral(sections.turning, h),
    workspace: createWorkspace(n, layout.sliceSlots, MEMORY_BLOCKS),
  }
}

/**
 * The stations and blades of a hull floating a rigid body, prepared for a rest attitude alone: the sections' geometry
 * as createHull prepares it with the same options, without the added masses, which cost seconds and which a flotation
 * does not read, and without the wave drag table, whose flotation the bake solves on this.
 */
export const floatingHull = (
  shape: Pick<HullBlock, 'stations' | 'blades'>,
  load: Weight,
  options: PrepareOptions = {},
): Floating => {
  const sections = prepareGeometry(shape, options)
  const n = sections.stationCount
  return { sections, load, strip: trapezoid(n, sections.spacing), workspace: createWorkspace(n, 0, 0) }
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
  const { layout, load, sections } = hull
  const state = new Float64Array(layout.length)
  const [x, y, z] = start.position ?? [0, 0, load.centre[2]]
  const [u, v, w] = start.velocity ?? [0, 0, 0]
  const [rollRate, pitchRate, yawRate] = start.rates ?? [0, 0, 0]
  state.set([x, y, z, start.roll ?? 0, start.pitch ?? 0, start.yaw ?? 0, u, v, w, rollRate, pitchRate, yawRate], 0)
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
  startSlices(hull, state, start.rudder ?? 0)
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

/** Every water force of the step at the body's present motion, and the resistances, into the workspace's sums. */
const waterForces = (hull: PreparedHull, state: Float64Array, input: HullStepInput, resistance: Float64Array): void => {
  const { environment, tick, dt, controls } = input
  const { waterDensity: density, gravity, waterKinematicViscosity: viscosity } = environment.constants
  const { sums } = hull.workspace
  resetSums(sums)
  stationKinematics(hull, state, environment, tick)
  buoyancy(hull, state[BODY.pitch] ?? 0, density, gravity)
  verticalForces(hull, state, dt, density, gravity)
  lateralForces(hull, state, controls.rudderFrom, controls.rudderTo, dt, density, gravity)
  const u = state[BODY.u] ?? 0
  const table = hull.block.waveDrag
  resistance[0] = friction(u, sums.wetted, table.length, density, viscosity)
  resistance[1] = waveDrag(u, table, hull.load.mass, gravity)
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
  const { load, layout } = hull
  const { sums, resistance, solution } = hull.workspace
  waterForces(hull, state, input, resistance)
  const rf = resistance[0] ?? 0
  const rw = resistance[1] ?? 0

  // The inertia tensor in (roll, pitch, yaw) = (x, y, z): its xz product couples roll with yaw in the lateral solve; the
  // xy and yz products would couple pitch, which is solved with heave apart, and only a load off the centreplane has them.
  const { mass, inertia } = load
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  const w = state[BODY.w] ?? 0
  const r = state[BODY.yawRate] ?? 0
  const q = state[BODY.pitchRate] ?? 0
  const pitch = state[BODY.pitch] ?? 0
  const attack = pitchFromDesign(hull, state)

  // Sway, yaw, roll; the levelled axes turn with yaw, hence -m u r.
  const f1 = sums.side + sums.buoyancyY + wrench.force[1] - mass * u * r
  const f2 = sums.yaw + sums.buoyancyYaw + sums.centreY * (rf + rw) + wrench.moment[2]
  const f3 = sums.roll + sums.buoyancyRoll + wrench.moment[0]
  solve3(
    mass + sums.m11,
    sums.m12,
    sums.m13,
    inertia.zz + sums.m22,
    inertia.xz + sums.m23,
    inertia.xx + sums.m33,
    f1 * dt + sums.b1,
    f2 * dt + sums.b2,
    f3 * dt + sums.b3,
    solution,
  )
  const dv = solution[0] ?? 0
  const dr = solution[1] ?? 0
  const dp = solution[2] ?? 0

  // Heave and pitch in total momentum: (M + h33) w' + h35 q' + Pex = M w + (the water's impulse last step) + F dt.
  const pitchInertia = inertia.yy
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
  const surgeOfHeave = (-(impulseNew - impulse) / dt + sums.heaveDamping) * sin(attack)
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
  advancePosition(state, dt)
  if (readout !== undefined) writeReadout(sums, rf, rw, readout)
}

/**
 * The captive rig: the body is held to the prescribed motion, as a towing carriage holds a model, while the water's
 * state advances; the forces are read out and the body does not respond. The blade turns as the controls say, as in a
 * free step.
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
  state[BODY.u] = motion.velocity[0]
  state[BODY.v] = motion.velocity[1]
  state[BODY.w] = motion.velocity[2]
  state[BODY.rollRate] = motion.rates[0]
  state[BODY.pitchRate] = motion.rates[1]
  state[BODY.yawRate] = motion.rates[2]
  state[BODY.roll] = motion.roll
  state[BODY.pitch] = motion.pitch
  state[BODY.z] = motion.height
  waterForces(hull, state, input, resistance)
  const density = input.environment.constants.waterDensity
  const q = motion.rates[1]
  const w = motion.velocity[2]
  advanceMemory(hull, state, w, q, dt)
  state[layout.waterImpulse] = (sums.h33 * w + sums.h35 * q + sums.impulse) / density
  state[layout.waterImpulse + 1] = (sums.h35 * w + sums.h55 * q + sums.impulsePitch) / density
  applySliceImpulses(hull, state, 0, 0, 0)
  advanceWater(hull, state, motion.velocity[0] * dt)
  advancePosition(state, dt)
  if (readout !== undefined) writeReadout(sums, resistance[0] ?? 0, resistance[1] ?? 0, readout)
}
