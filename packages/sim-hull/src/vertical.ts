import { abs, sin, sqrt } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import { pitchFromDesign } from './kinematics.ts'
import type { PreparedHull } from './prepared.ts'
import { blockParameters } from './radiation.ts'
import { BODY, SECTION, SECTION_STRIDE } from './types.ts'

/** m: a section narrower than this at the surface radiates no waves; its memory is let go rather than divided by it. */
const RADIATING_BREADTH = 1e-3

/**
 * The vertical law (ADR 0014 step 5; reference model.js lines 354 to 395): per section the water's vertical impulse
 * P = rho a33 w_rel with a33 the sampled section's heave added mass, its force on the hull -(dP/dt + u dP/ds); the
 * cross-flow drag of a section moving vertically; and the radiated-wave memory. Sums the explicit forces and the
 * couplings the heave and pitch update solves with. Pitch is positive bow down, so a station's pitch lever is minus
 * its distance ahead of the centre of gravity (the reference's arm, its pitch being bow up).
 */
export const verticalForces = (
  hull: PreparedHull,
  state: Float64Array,
  dt: number,
  density: number,
  gravity: number,
): void => {
  const { sections, strip, radiation, layout, workspace: ws } = hull
  const { section, sums } = ws
  const n = sections.stationCount
  const blocks = layout.memoryBlocks
  const u = state[BODY.u] ?? 0
  const w = state[BODY.w] ?? 0
  const q = state[BODY.pitchRate] ?? 0
  const forward = u * sin(pitchFromDesign(hull, state))
  const dragCoefficient = hullLaw.heaveCrossFlowDrag.value

  for (let i = 0; i < n; i += 1) {
    const s = i * SECTION_STRIDE
    const length = strip[i] ?? 0
    const lever = -(ws.dx[i] ?? 0)
    const breadth = section[s + SECTION.breadth] ?? 0
    const addedMass = density * (section[s + SECTION.heaveMass] ?? 0)
    const wavePart = forward - (ws.orbitalUp[i] ?? 0)
    const wrel = w + lever * q + wavePart
    ws.wavePart[i] = wavePart
    const g33 = addedMass * length
    sums.h33 += g33
    sums.h35 += g33 * lever
    sums.h55 += g33 * lever * lever
    sums.impulse += g33 * wavePart
    sums.impulsePitch += g33 * lever * wavePart
    const drag = -0.5 * density * dragCoefficient * breadth * abs(wrel) * wrel * length

    // The memory's blocks, advanced by the trapezoid rule at the step's midpoint: the midpoint state is m + g w_new,
    // so the part in g goes into the solve and the rest is an explicit force.
    let explicit = 0
    let coupling = 0
    const m = layout.memory + 2 * blocks * i
    const b = blocks * i
    if (breadth > RADIATING_BREADTH) {
      // The fit's shape ratio is the mean draft over the breadth, (area / breadth) / breadth, dimensionless as the fit
      // defines it. The reference passed the mean draft itself as the ratio, in metres,
      // which reads a different row of the fit on any section not about a metre wide.
      blockParameters(
        radiation,
        breadth,
        (section[s + SECTION.area] ?? 0) / breadth,
        length,
        density,
        gravity,
        ws.blocks,
        3 * b,
      )
      for (let j = 0; j < blocks; j += 1) {
        const kap = ws.blocks[3 * (b + j)] ?? 0
        const a = ws.blocks[3 * (b + j) + 1] ?? 0
        const om = ws.blocks[3 * (b + j) + 2] ?? 0
        const beta = sqrt(kap)
        const x1 = state[m + 2 * j] ?? 0
        const x2 = state[m + 2 * j + 1] ?? 0
        const d = 2 + a * dt + 0.5 * om * om * dt * dt
        const mid = (2 * x1 - dt * om * x2) / d
        const gain = (dt * beta) / d
        ws.midpoint[b + j] = mid
        ws.midpointGain[b + j] = gain
        explicit -= beta * mid
        coupling += beta * gain
      }
    } else {
      for (let j = 0; j < blocks; j += 1) {
        ws.blocks[3 * (b + j)] = 0
        ws.blocks[3 * (b + j) + 1] = 0
        ws.blocks[3 * (b + j) + 2] = 0
        ws.midpoint[b + j] = 0
        ws.midpointGain[b + j] = 0
        state[m + 2 * j] = 0
        state[m + 2 * j + 1] = 0
      }
    }
    ws.momentum[i] = addedMass * wrel
    const memoryForce = explicit - coupling * wavePart
    sums.c33 += coupling
    sums.c35 += coupling * lever
    sums.c55 += coupling * lever * lever
    sums.heave += memoryForce + drag
    sums.pitch += (memoryForce + drag) * lever
    // The dynamic force at this step's velocities, for the share a pitched hull feels fore and aft.
    sums.heaveDamping += drag + explicit - coupling * wrel
  }

  // What the moving hull carries along, -u dP/ds with s aft, differenced upwind: from the bow ahead, from the stern
  // astern. dP is the station's momentum less its upwind neighbour's, which is -dP/ds times the spacing astern, so the
  // force is -|u| dP either way (the reference's u (P[i] - Pn) astern). The memory's own impulse, (beta / om) x2 per
  // block, is not carried: its zero-frequency added mass is several times the boat's, and carried along it overturns
  // the hull in pitch between 4 and 5 knots under a steady bow-down moment.
  const ahead = u >= 0
  const speed = abs(u)
  for (let k = 0; k < n; k += 1) {
    const i = ahead ? k : n - 1 - k
    const up = ahead ? i - 1 : i + 1
    const inside = up >= 0 && up < n
    const dP = (ws.momentum[i] ?? 0) - (inside ? (ws.momentum[up] ?? 0) : 0)
    const force = -speed * dP
    sums.heave += force
    sums.pitch += force * -(ws.dx[i] ?? 0)
  }
}

/** Advances the memory's states to the step's end with the heave and pitch rates the update solved for. */
export const advanceMemory = (hull: PreparedHull, state: Float64Array, w: number, q: number, dt: number): void => {
  const { layout, workspace: ws } = hull
  const blocks = layout.memoryBlocks
  for (let i = 0; i < hull.sections.stationCount; i += 1) {
    const rate = w - (ws.dx[i] ?? 0) * q + (ws.wavePart[i] ?? 0)
    const m = layout.memory + 2 * blocks * i
    for (let j = 0; j < blocks; j += 1) {
      const k = blocks * i + j
      const om = ws.blocks[3 * k + 2] ?? 0
      const mid = (ws.midpoint[k] ?? 0) + (ws.midpointGain[k] ?? 0) * rate
      state[m + 2 * j] = 2 * mid - (state[m + 2 * j] ?? 0)
      state[m + 2 * j + 1] = (state[m + 2 * j + 1] ?? 0) + dt * om * mid
    }
  }
}
