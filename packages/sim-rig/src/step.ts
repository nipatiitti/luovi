import { atan, atan2, cbrt, cos, exp, max, min, PI, sin, sqrt } from '@luovi/core/math'
import { sailAero } from '@luovi/data'
import { addHorseshoe, HORSESHOE_STRIDE, luFactor, luSolve } from './lattice.ts'
import { beamShape, type Rig } from './model.ts'
import {
  arcCamber,
  arcHalfAngle,
  attachedShare,
  bagHalfAngle,
  camberLiftShare,
  idealAngle,
  plateNormalForce,
  steadyAttachment,
} from './section.ts'

// One step of the rig (ADR 0015). The air is solved once per step as a vortex lattice over every strip of every sail;
// inside the step the particles move in substeps under the section law with that induced flow held, and the
// constraints are projected once per substep (ADR 0008). The hull is felt as moving attach points and answered with
// the mean force and moment the rig put on it.

const attachmentLag = sailAero.attachmentLag.value
const separationLag = sailAero.separationLag.value
const wakeShare = sailAero.wakeShare.value
const wakeLag = sailAero.wakeLag.value
const skinFriction = sailAero.skinFriction.value
const camberFormDrag = sailAero.camberFormDrag.value
const flagDrag = sailAero.flagDrag.value
const cylinderDrag = sailAero.cylinderDrag.value
const wakeGrowth = sailAero.wakeGrowth.value
const cupGain = sailAero.cupGain.value

/**
 * Chords of travel over which cloth takes the camber its entry allows. Pressure q C_n moving the plate's added mass
 * rho pi c / 4 per unit area through the depth 2 kappa c takes (c / V) sqrt(2 pi kappa / C_n), about 0.8 chords of
 * travel at 10% camber and C_n near 1; one chord is that figure rounded.
 */
const FILL_TRAVEL = 1

/** The vortex core as a fraction of the strip's chord: far below a strip's width, so only a point on a vortex feels it */
const CORE_FRACTION = 0.02

/** Pieces a spar is cut into for its windage, so a spar across a wind gradient or a swinging boom is loaded along it */
const SPAR_PIECES = 4

/** Below this a length or a speed is treated as nothing, m or m/s. */
const TINY = 1e-9

/** Sweeps of the edge pieces in one substep. */
const RAIL_PASSES = 4

export interface RigMotion {
  /** World position of the body origin at the start of the step, m. */
  readonly position: Float64Array
  /** Body to world rotation at the start of the step, row major. */
  readonly rotation: Float64Array
  /** World frame velocity of the body origin, m/s, held through the step. */
  readonly velocity: Float64Array
  /** World frame, rad/s, held through the step. */
  readonly angularVelocity: Float64Array
}

/** Where the hull is: the world position of its body origin and its body to world rotation, row major. */
export type RigPose = Pick<RigMotion, 'position' | 'rotation'>

export interface RigLoads {
  /** N, in the body frame the step started in: the mean force of the rig on the hull over the step. */
  readonly force: Float64Array
  /** N m about the body origin, same frame. */
  readonly moment: Float64Array
}

/** Fills `out` with the wind at each world point of `points`, xyz triplets, m/s. */
export type WindSampler = (points: Float64Array, out: Float64Array) => void

/**
 * One rig's stepper (ADR 0015). Its state is `rig.stateLength` numbers: the particles' positions and then their
 * velocities, world frame, xyz each, then each strip's attachment, fill and trailing wake. Everything a step needs
 * from before it is in that buffer and the controls; what the stepper holds besides is scratch and read-outs.
 */
export interface RigStepper {
  readonly rig: Rig
  /**
   * Writes the rig at rest on a hull in this pose and motion: particles where the definition puts them, moving with the
   * hull, and the cloth let go and empty.
   */
  writeRestState(state: Float64Array, motion: RigMotion): void
  /**
   * Advances `state` by dt seconds in `substeps` equal substeps, the hull moving as `motion` says through the step, and
   * writes the mean loads on the hull to `loads` and each line's tension to `lineTension`.
   */
  step(
    state: Float64Array,
    controls: Float64Array,
    motion: RigMotion,
    wind: WindSampler,
    dt: number,
    substeps: number,
    loads: RigLoads,
  ): void
  /**
   * Writes the rig's shape in the body frame of a hull at `pose`, m, which is what a renderer draws on the hull: to
   * `nodes` xyz per node of the definition, in its order; to `corners`, strip by strip (sail by sail, foot to head),
   * the four corners xyz in the order edge A at the lower rung, edge B there, edge A at the upper rung, edge B there,
   * edge B carried out along each rung by its roach. Read from `state` and `controls` alone: a node fixed to the hull
   * is where the definition puts it, and a particle is the state's world point seen from the pose.
   */
  readShape(
    state: Float64Array,
    controls: Float64Array,
    pose: RigPose,
    nodes: Float64Array,
    corners: Float64Array,
  ): void
  /**
   * Writes each spar's line in the same frame, m: spar by spar in the definition's order, as many points xyz as `points`
   * holds per spar (two at least), at equal fractions of its length from heel to tip. A spar that bends is bent as the
   * rig bends it, by the beam's own shape between its heel, its support and the bending tip, which is a particle and no
   * node of the definition; any other spar is straight. Read from `state` and `controls` alone.
   */
  readSpars(state: Float64Array, controls: Float64Array, pose: RigPose, points: Float64Array): void
  /**
   * Writes the section of each strip's cloth, three numbers per strip in readShape's order: its camber, and the share of
   * its lower and then its upper rung, from edge A toward the corner readShape writes on edge B, that the camber's arc
   * spans. The camber is the cloth's depth over the arc's own chord: the strip's fill (state) times the camber of the
   * circular arc its girth makes across the mean of its two rungs, the depth the section law reads. It is positive
   * toward the side (B - A) x (upper - lower) faces, with B - A the strip's corners across and upper - lower along its
   * edges, each averaged over the pair. Past the arc's share the roach stands flat along the rung. Read from `state` and
   * `controls` alone.
   */
  readSections(state: Float64Array, controls: Float64Array, pose: RigPose, sections: Float64Array): void
  /** Read-outs of the last substep; computed from state and never fed back. */
  /** N per line, in the definition's order. */
  readonly lineTension: Float64Array
  /** rad, the incidence of each strip's chord to the flow it actually meets, positive when the wind is on face A. */
  readonly stripIncidence: Float64Array
  /** Depth over chord each strip carries, signed like the incidence. */
  readonly stripCamber: Float64Array
  /** m. */
  readonly stripChord: Float64Array
  /** N, world frame, xyz per strip. */
  readonly stripForce: Float64Array
  /** m, world frame, xyz per node. */
  readonly nodePosition: Float64Array
}

export const createRigStepper = (rig: Rig): RigStepper => {
  const { hullCount, particleCount, nodeCount, stripCount, termOffset, termPoint, airDensity, gravity } = rig
  const pointCount = hullCount + particleCount
  const standoffs = rig.standoffCount
  const spars = rig.sparHeel.length
  const lines = rig.lineIds.length

  const weight = Float64Array.from(rig.termWeightAtRest)
  // The standoffs follow the points: an arm each in x and its rate in v, with no mass to take a force themselves.
  const x = new Float64Array(3 * (pointCount + standoffs))
  const v = new Float64Array(3 * (pointCount + standoffs))
  const xBefore = new Float64Array(3 * particleCount)
  const vBefore = new Float64Array(3 * particleCount)
  const force = new Float64Array(3 * particleCount)
  const inverseMass = new Float64Array(pointCount + standoffs)
  for (let k = 0; k < particleCount; k += 1) inverseMass[hullCount + k] = 1 / (rig.particleMass[k] ?? 1)
  const hullArm = new Float64Array(3 * hullCount)

  const nodePosition = new Float64Array(3 * nodeCount)
  const nodeVelocity = new Float64Array(3 * nodeCount)
  const nodeInverseMass = new Float64Array(nodeCount)

  // Constraint projection scratch: the gradient of one constraint on each point it touches.
  const gradient = new Float64Array(3 * pointCount)
  const marked = new Uint8Array(pointCount)
  const touched = new Int32Array(pointCount)
  let touchedCount = 0

  const railTaken = new Float64Array(rig.railA.length)

  // Strip geometry of the current substep.
  /** A at the lower rung, B at the lower rung, A at the upper, B at the upper: xyz each. */
  const corner = new Float64Array(12 * stripCount)
  const centre = new Float64Array(3 * stripCount)
  const chordDir = new Float64Array(3 * stripCount)
  const normal = new Float64Array(3 * stripCount)
  const edgeA = new Float64Array(3 * stripCount)
  const edgeB = new Float64Array(3 * stripCount)
  const stripVelocity = new Float64Array(3 * stripCount)
  /** Velocity of edge A less that of edge B, at the strip's middle height. */
  const swing = new Float64Array(3 * stripCount)
  const stripChord = new Float64Array(stripCount)
  const stripSpan = new Float64Array(stripCount)
  const stripArea = new Float64Array(stripCount)
  const fullCamber = new Float64Array(stripCount)
  const depthGrowth = new Float64Array(stripCount)
  // The flow of the current step.
  const windPoints = new Float64Array(3 * (stripCount + spars))
  const windAt = new Float64Array(3 * (stripCount + spars))
  const shelter = new Float64Array(stripCount)
  const shoes = new Float64Array(HORSESHOE_STRIDE * stripCount)
  const control = new Float64Array(3 * stripCount)
  const controlNormal = new Float64Array(3 * stripCount)
  const boundMid = new Float64Array(3 * stripCount)
  const influence = new Float64Array(stripCount * stripCount)
  const matrix = new Float64Array(stripCount * stripCount)
  const pivot = new Int32Array(stripCount)
  const rhs = new Float64Array(stripCount)
  const circulation = new Float64Array(stripCount)
  const onset = new Float64Array(stripCount)
  const separated = new Float64Array(stripCount)
  const lift = new Float64Array(stripCount)
  const flowSide = new Float64Array(stripCount)
  const inducedInflow = new Float64Array(stripCount)
  const steadyFlow = new Float64Array(3 * stripCount)
  const alongCamber = new Float64Array(stripCount)
  const inducedAtBound = new Float64Array(3 * stripCount)
  const normalLoad = new Float64Array(stripCount)
  const scratch = new Float64Array(3)
  const solved = new Float64Array(stripCount)

  const lineTension = new Float64Array(lines)
  const stripIncidence = new Float64Array(stripCount)
  const stripCamber = new Float64Array(stripCount)
  const stripForce = new Float64Array(3 * stripCount)

  // Totals of the outside forces on the rig in the current substep, and the hull's origin they are taken about.
  let outsideX = 0
  let outsideY = 0
  let outsideZ = 0
  let outsideMx = 0
  let outsideMy = 0
  let outsideMz = 0
  let originX = 0
  let originY = 0
  let originZ = 0
  // The plane no air crosses, [nx, ny, nz, d] with n . x = d: the deck that closes the gap under the sails. It heels
  // and pitches with the hull, so a heeled sail leans over its deck and never dips through it.
  const deckPlane = new Float64Array(4)

  const resolveWeights = (controls: Float64Array): void => {
    for (let n = 0; n < nodeCount; n += 1) {
      const firstMix = rig.mixOffset[n] ?? 0
      const lastMix = rig.mixOffset[n + 1] ?? 0
      if (firstMix === lastMix) continue
      for (let t = termOffset[n] ?? 0; t < (termOffset[n + 1] ?? 0); t += 1) weight[t] = 0
      for (let m = firstMix; m < lastMix; m += 1) {
        const controlIndex = rig.mixControl[m] ?? -1
        const setting = controlIndex < 0 ? 0 : (controls[controlIndex] ?? 0)
        const factor = (rig.mixConstant[m] ?? 0) + (rig.mixSlope[m] ?? 0) * setting
        const parent = rig.mixParent[m] ?? 0
        const parentStart = termOffset[parent] ?? 0
        const mapStart = rig.mixMapOffset[m] ?? 0
        const terms = (rig.mixMapOffset[m + 1] ?? 0) - mapStart
        for (let k = 0; k < terms; k += 1) {
          const slot = rig.mixMap[mapStart + k] ?? 0
          weight[slot] = (weight[slot] ?? 0) + factor * (weight[parentStart + k] ?? 0)
        }
      }
    }
  }

  /** What a unit of force at each node meets: the sum of its weights squared over the particles' masses, 1/kg. */
  const measureNodeMasses = (): void => {
    for (let n = 0; n < nodeCount; n += 1) {
      let sum = 0
      for (let t = termOffset[n] ?? 0; t < (termOffset[n + 1] ?? 0); t += 1) {
        const w = weight[t] ?? 0
        sum += w * w * (inverseMass[termPoint[t] ?? 0] ?? 0)
      }
      nodeInverseMass[n] = sum
    }
  }

  /** Writes the weighted sum of `from` (xyz per point) over the node's terms. */
  const readNode = (from: Float64Array, node: number, out: Float64Array, o: number): void => {
    let sx = 0
    let sy = 0
    let sz = 0
    for (let t = termOffset[node] ?? 0; t < (termOffset[node + 1] ?? 0); t += 1) {
      const p = 3 * (termPoint[t] ?? 0)
      const w = weight[t] ?? 0
      sx += w * (from[p] ?? 0)
      sy += w * (from[p + 1] ?? 0)
      sz += w * (from[p + 2] ?? 0)
    }
    out[o] = sx
    out[o + 1] = sy
    out[o + 2] = sz
  }

  // One standoff's carriers: the spar's unit tangent t, the hull's tangent h and the hull's arm a, xyz each, then the
  // length of the spar's tangent before it was made a unit, k = 1 / (1 + t . h) and q = t . a. The least rotation
  // that lays h on t takes a, which is square to h, to a - q k (h + t).
  const carrier = new Float64Array(12)
  const carrierRate = new Float64Array(9)
  const pulled = new Float64Array(3)

  const measureCarrier = (from: Float64Array, standoff: number): void => {
    readNode(from, rig.standoffTangent[standoff] ?? 0, carrier, 0)
    readNode(from, rig.standoffHullTangent[standoff] ?? 0, carrier, 3)
    readNode(from, rig.standoffHullArm[standoff] ?? 0, carrier, 6)
    const hx = carrier[3] ?? 0
    const hy = carrier[4] ?? 0
    const hz = carrier[5] ?? 0
    const dx = carrier[0] ?? 0
    const dy = carrier[1] ?? 0
    const dz = carrier[2] ?? 0
    const length = sqrt(dx * dx + dy * dy + dz * dz)
    // A spar drawn together to nothing has no tangent of its own, and the arm stays as the hull carries it.
    const tx = length > TINY ? dx / length : hx
    const ty = length > TINY ? dy / length : hy
    const tz = length > TINY ? dz / length : hz
    carrier[0] = tx
    carrier[1] = ty
    carrier[2] = tz
    carrier[9] = length
    // A spar laid back along itself has no least rotation; the bound keeps the arm finite there.
    carrier[10] = 1 / max(1 + tx * hx + ty * hy + tz * hz, TINY)
    carrier[11] = tx * (carrier[6] ?? 0) + ty * (carrier[7] ?? 0) + tz * (carrier[8] ?? 0)
  }

  /**
   * Writes each standoff's arm into `points` from the points before it there, whichever frame they are in, and with
   * `rates` its rate of change from theirs. A standoff's carriers may ride on an earlier standoff (a boom's fitting, the
   * boom on a gooseneck standing off the mast), never a later one, so one pass in order places them all.
   */
  const placeStandoffs = (points: Float64Array, rates: Float64Array | null): void => {
    for (let s = 0; s < standoffs; s += 1) {
      measureCarrier(points, s)
      const o = 3 * (pointCount + s)
      const k = carrier[10] ?? 0
      const q = carrier[11] ?? 0
      for (let axis = 0; axis < 3; axis += 1) {
        points[o + axis] = (carrier[6 + axis] ?? 0) - q * k * ((carrier[3 + axis] ?? 0) + (carrier[axis] ?? 0))
      }
      if (rates === null) continue
      readNode(rates, rig.standoffTangent[s] ?? 0, carrierRate, 0)
      readNode(rates, rig.standoffHullTangent[s] ?? 0, carrierRate, 3)
      readNode(rates, rig.standoffHullArm[s] ?? 0, carrierRate, 6)
      // The unit tangent turns by the part of its node's rate square to it.
      const length = carrier[9] ?? 0
      const along =
        (carrier[0] ?? 0) * (carrierRate[0] ?? 0) +
        (carrier[1] ?? 0) * (carrierRate[1] ?? 0) +
        (carrier[2] ?? 0) * (carrierRate[2] ?? 0)
      let qRate = 0
      let turnedRate = 0
      for (let axis = 0; axis < 3; axis += 1) {
        const tRate = length > TINY ? ((carrierRate[axis] ?? 0) - along * (carrier[axis] ?? 0)) / length : 0
        carrierRate[axis] = tRate
        qRate += tRate * (carrier[6 + axis] ?? 0) + (carrier[axis] ?? 0) * (carrierRate[6 + axis] ?? 0)
        turnedRate += tRate * (carrier[3 + axis] ?? 0) + (carrier[axis] ?? 0) * (carrierRate[3 + axis] ?? 0)
      }
      const kRate = -k * k * turnedRate
      for (let axis = 0; axis < 3; axis += 1) {
        rates[o + axis] =
          (carrierRate[6 + axis] ?? 0) -
          (qRate * k + q * kRate) * ((carrier[3 + axis] ?? 0) + (carrier[axis] ?? 0)) -
          q * k * ((carrierRate[3 + axis] ?? 0) + (carrierRate[axis] ?? 0))
      }
    }
  }

  // The particles a standoff's arm turns with. A projection that moves one of them places the arms again, so that
  // the next constraint reads them where they now are; one that moves none leaves them as they stand.
  const turnsStandoff = new Uint8Array(pointCount)
  for (let s = 0; s < standoffs; s += 1) {
    const tangent = rig.standoffTangent[s] ?? 0
    for (let t = termOffset[tangent] ?? 0; t < (termOffset[tangent + 1] ?? 0); t += 1) {
      const point = termPoint[t] ?? 0
      if (point < pointCount) turnsStandoff[point] = 1
    }
  }

  /**
   * Writes to `pulled` what a force on a standoff is to the node of its spar's tangent: the force that does the same
   * work when the tangent turns, which is the moment of the lever on the spar. What the hull's own carriers take of it
   * needs no account, as no force on a point of the hull does: the hull's load is read off the particles' momentum.
   */
  const pullTangent = (standoff: number, fx: number, fy: number, fz: number): void => {
    measureCarrier(x, standoff)
    const length = carrier[9] ?? 0
    const k = carrier[10] ?? 0
    const q = carrier[11] ?? 0
    const both =
      fx * ((carrier[3] ?? 0) + (carrier[0] ?? 0)) +
      fy * ((carrier[4] ?? 0) + (carrier[1] ?? 0)) +
      fz * ((carrier[5] ?? 0) + (carrier[2] ?? 0))
    const gx = -k * both * (carrier[6] ?? 0) + q * k * k * both * (carrier[3] ?? 0) - q * k * fx
    const gy = -k * both * (carrier[7] ?? 0) + q * k * k * both * (carrier[4] ?? 0) - q * k * fy
    const gz = -k * both * (carrier[8] ?? 0) + q * k * k * both * (carrier[5] ?? 0) - q * k * fz
    // Only the part square to the tangent turns it.
    const along = gx * (carrier[0] ?? 0) + gy * (carrier[1] ?? 0) + gz * (carrier[2] ?? 0)
    pulled[0] = length > TINY ? (gx - along * (carrier[0] ?? 0)) / length : 0
    pulled[1] = length > TINY ? (gy - along * (carrier[1] ?? 0)) / length : 0
    pulled[2] = length > TINY ? (gz - along * (carrier[2] ?? 0)) / length : 0
  }

  /** Puts the hull's points where the hull is `time` seconds into the step, turning about its angular velocity. */
  const placeHull = (motion: RigMotion, time: number): void => {
    const wx = motion.angularVelocity[0] ?? 0
    const wy = motion.angularVelocity[1] ?? 0
    const wz = motion.angularVelocity[2] ?? 0
    const rate = sqrt(wx * wx + wy * wy + wz * wz)
    const angle = rate * time
    const c = cos(angle)
    const s = sin(angle)
    const kx = rate > 0 ? wx / rate : 0
    const ky = rate > 0 ? wy / rate : 0
    const kz = rate > 0 ? wz / rate : 0
    originX = (motion.position[0] ?? 0) + (motion.velocity[0] ?? 0) * time
    originY = (motion.position[1] ?? 0) + (motion.velocity[1] ?? 0) * time
    originZ = (motion.position[2] ?? 0) + (motion.velocity[2] ?? 0) * time
    for (let h = 0; h < hullCount; h += 1) {
      const o = 3 * h
      const ax = hullArm[o] ?? 0
      const ay = hullArm[o + 1] ?? 0
      const az = hullArm[o + 2] ?? 0
      // Rodrigues' rotation of the arm about the unit axis k.
      const along = (kx * ax + ky * ay + kz * az) * (1 - c)
      const rx = ax * c + (ky * az - kz * ay) * s + kx * along
      const ry = ay * c + (kz * ax - kx * az) * s + ky * along
      const rz = az * c + (kx * ay - ky * ax) * s + kz * along
      x[o] = originX + rx
      x[o + 1] = originY + ry
      x[o + 2] = originZ + rz
      v[o] = (motion.velocity[0] ?? 0) + wy * rz - wz * ry
      v[o + 1] = (motion.velocity[1] ?? 0) + wz * rx - wx * rz
      v[o + 2] = (motion.velocity[2] ?? 0) + wx * ry - wy * rx
    }
  }

  const setHullArms = (motion: RigMotion): void => {
    const r = motion.rotation
    for (let h = 0; h < hullCount; h += 1) {
      const o = 3 * h
      const bx = rig.hullBody[o] ?? 0
      const by = rig.hullBody[o + 1] ?? 0
      const bz = rig.hullBody[o + 2] ?? 0
      hullArm[o] = (r[0] ?? 0) * bx + (r[1] ?? 0) * by + (r[2] ?? 0) * bz
      hullArm[o + 1] = (r[3] ?? 0) * bx + (r[4] ?? 0) * by + (r[5] ?? 0) * bz
      hullArm[o + 2] = (r[6] ?? 0) * bx + (r[7] ?? 0) * by + (r[8] ?? 0) * bz
    }
  }

  /**
   * A force between parts of the rig: it moves particles and is no load on the rig from outside. The share a standoff
   * takes goes on to the node of its spar's tangent.
   */
  const applyInside = (node: number, fx: number, fy: number, fz: number): void => {
    for (let t = termOffset[node] ?? 0; t < (termOffset[node + 1] ?? 0); t += 1) {
      const point = termPoint[t] ?? 0
      if (point < hullCount) continue
      const w = weight[t] ?? 0
      if (point >= pointCount) {
        pullTangent(point - pointCount, w * fx, w * fy, w * fz)
        applyInside(rig.standoffTangent[point - pointCount] ?? 0, pulled[0] ?? 0, pulled[1] ?? 0, pulled[2] ?? 0)
        continue
      }
      const p = 3 * (point - hullCount)
      force[p] = (force[p] ?? 0) + w * fx
      force[p + 1] = (force[p + 1] ?? 0) + w * fy
      force[p + 2] = (force[p + 2] ?? 0) + w * fz
    }
  }

  /** A force from outside the rig (air, gravity) at a node: it goes to the particles by weight and into the totals. */
  const applyForce = (node: number, fx: number, fy: number, fz: number): void => {
    const o = 3 * node
    const rx = (nodePosition[o] ?? 0) - originX
    const ry = (nodePosition[o + 1] ?? 0) - originY
    const rz = (nodePosition[o + 2] ?? 0) - originZ
    outsideX += fx
    outsideY += fy
    outsideZ += fz
    outsideMx += ry * fz - rz * fy
    outsideMy += rz * fx - rx * fz
    outsideMz += rx * fy - ry * fx
    applyInside(node, fx, fy, fz)
  }

  /**
   * The pull of loaded cloth along its chord. A strip bellied to half angle theta under the normal load N per unit of
   * height is in tension N / (2 sin theta), and that tension has the part N / (2 tan theta) along the chord, drawing
   * the two edges together; cloth as long as its chord still bellies by its own stretch, to theta^3 = 3 N / K. A free
   * edge carries no stress across itself and cloth is stiff in shear in its own plane, so this tension does not land on
   * the edge where the rung meets it: it runs through the cloth to the ends of the edges, each rung's share to the foot
   * and head corners by its height. That loads clews, tacks and yardarms the way sheets and yards feel them and leaves
   * the middle of a leech to its own tension.
   */
  const pullCorners = (): void => {
    for (let r = 0; r < rig.rungA.length; r += 1) {
      const girth = rig.rungGirth[r] ?? 0
      if (!(girth > 0)) continue
      const lower = rig.rungLower[r] ?? -1
      const upper = rig.rungUpper[r] ?? -1
      // Half of each neighbouring strip's normal force is the load on this rung's height.
      const load = 0.5 * ((lower < 0 ? 0 : (normalLoad[lower] ?? 0)) + (upper < 0 ? 0 : (normalLoad[upper] ?? 0)))
      const height = 0.5 * ((lower < 0 ? 0 : (stripSpan[lower] ?? 0)) + (upper < 0 ? 0 : (stripSpan[upper] ?? 0)))
      if (!(load > 0) || !(height > 0)) continue
      // Cloth longer than a half circle on its chord stands wider than its edges, and the pressure on what stands
      // outside them pushes the two edges apart where they are: no cloth has to carry that anywhere. It is what holds
      // a spinnaker's shoulders open with nothing but tape on its leeches.
      const ra = 3 * (rig.rungA[r] ?? 0)
      const rb = 3 * (rig.rungB[r] ?? 0)
      const wx = (nodePosition[rb] ?? 0) - (nodePosition[ra] ?? 0)
      const wy = (nodePosition[rb + 1] ?? 0) - (nodePosition[ra + 1] ?? 0)
      const wz = (nodePosition[rb + 2] ?? 0) - (nodePosition[ra + 2] ?? 0)
      const width = sqrt(wx * wx + wy * wy + wz * wz)
      if (width > TINY && width < (girth * 2) / PI) {
        const bag = bagHalfAngle(width, girth)
        const push = (-0.5 * load * cos(bag)) / sin(bag) / width
        applyInside(rig.rungB[r] ?? 0, push * wx, push * wy, push * wz)
        applyInside(rig.rungA[r] ?? 0, -push * wx, -push * wy, -push * wz)
      }
      const at = rig.rungAt[r] ?? 0
      const foot = rig.rungFoot[r] ?? 0
      const head = rig.rungHead[r] ?? 0
      const fa = 3 * (rig.rungA[foot] ?? 0)
      const fb = 3 * (rig.rungB[foot] ?? 0)
      const ha = 3 * (rig.rungA[head] ?? 0)
      const hb = 3 * (rig.rungB[head] ?? 0)
      const dx =
        (1 - at) * ((nodePosition[fa] ?? 0) - (nodePosition[fb] ?? 0)) +
        at * ((nodePosition[ha] ?? 0) - (nodePosition[hb] ?? 0))
      const dy =
        (1 - at) * ((nodePosition[fa + 1] ?? 0) - (nodePosition[fb + 1] ?? 0)) +
        at * ((nodePosition[ha + 1] ?? 0) - (nodePosition[hb + 1] ?? 0))
      const dz =
        (1 - at) * ((nodePosition[fa + 2] ?? 0) - (nodePosition[fb + 2] ?? 0)) +
        at * ((nodePosition[ha + 2] ?? 0) - (nodePosition[hb + 2] ?? 0))
      const chord = sqrt(dx * dx + dy * dy + dz * dz)
      if (chord < TINY) continue
      const stretched = cbrt((3 * load) / (height * (rig.rungStiffness[r] ?? 1)))
      const theta = max(arcHalfAngle(chord, girth), stretched)
      const pull = (0.5 * load * cos(theta)) / sin(theta) / chord
      const fx = pull * dx
      const fy = pull * dy
      const fz = pull * dz
      applyInside(rig.rungB[foot] ?? 0, (1 - at) * fx, (1 - at) * fy, (1 - at) * fz)
      applyInside(rig.rungB[head] ?? 0, at * fx, at * fy, at * fz)
      applyInside(rig.rungA[foot] ?? 0, -(1 - at) * fx, -(1 - at) * fy, -(1 - at) * fz)
      applyInside(rig.rungA[head] ?? 0, -at * fx, -at * fy, -at * fz)
    }
  }

  const addGradient = (node: number, gx: number, gy: number, gz: number): void => {
    for (let t = termOffset[node] ?? 0; t < (termOffset[node + 1] ?? 0); t += 1) {
      const point = termPoint[t] ?? 0
      if (point < hullCount) continue
      const w = weight[t] ?? 0
      if (point >= pointCount) {
        pullTangent(point - pointCount, w * gx, w * gy, w * gz)
        addGradient(rig.standoffTangent[point - pointCount] ?? 0, pulled[0] ?? 0, pulled[1] ?? 0, pulled[2] ?? 0)
        continue
      }
      if ((marked[point] ?? 0) === 0) {
        marked[point] = 1
        touched[touchedCount] = point
        touchedCount += 1
      }
      const p = 3 * point
      gradient[p] = (gradient[p] ?? 0) + w * gx
      gradient[p + 1] = (gradient[p + 1] ?? 0) + w * gy
      gradient[p + 2] = (gradient[p + 2] ?? 0) + w * gz
    }
  }

  /**
   * One XPBD projection (Macklin et al. 2016, with the multiplier starting from zero every substep as ADR 0008
   * decided): moves the touched particles along the gathered gradient to remove `violation`, softened by the scaled
   * compliance. Returns the multiplier, which is the constraint force times the substep squared.
   */
  const project = (violation: number, scaledCompliance: number): number => {
    let sum = scaledCompliance
    for (let k = 0; k < touchedCount; k += 1) {
      const point = touched[k] ?? 0
      const p = 3 * point
      const gx = gradient[p] ?? 0
      const gy = gradient[p + 1] ?? 0
      const gz = gradient[p + 2] ?? 0
      sum += (inverseMass[point] ?? 0) * (gx * gx + gy * gy + gz * gz)
    }
    const multiplier = sum > 0 ? -violation / sum : 0
    let turned = false
    for (let k = 0; k < touchedCount; k += 1) {
      const point = touched[k] ?? 0
      if ((turnsStandoff[point] ?? 0) !== 0) turned = true
      const p = 3 * point
      const move = (inverseMass[point] ?? 0) * multiplier
      x[p] = (x[p] ?? 0) + move * (gradient[p] ?? 0)
      x[p + 1] = (x[p + 1] ?? 0) + move * (gradient[p + 1] ?? 0)
      x[p + 2] = (x[p + 2] ?? 0) + move * (gradient[p + 2] ?? 0)
      gradient[p] = 0
      gradient[p + 1] = 0
      gradient[p + 2] = 0
      marked[point] = 0
    }
    touchedCount = 0
    if (turned) placeStandoffs(x, null)
    return multiplier
  }

  const pa = new Float64Array(3)
  const pb = new Float64Array(3)

  /** Holds nodes a and b `rest` apart; with `pullOnly` only when they are farther. Returns the multiplier. */
  const projectDistance = (a: number, b: number, rest: number, scaledCompliance: number, pullOnly: boolean): number => {
    readNode(x, a, pa, 0)
    readNode(x, b, pb, 0)
    const dx = (pa[0] ?? 0) - (pb[0] ?? 0)
    const dy = (pa[1] ?? 0) - (pb[1] ?? 0)
    const dz = (pa[2] ?? 0) - (pb[2] ?? 0)
    const length = sqrt(dx * dx + dy * dy + dz * dz)
    if (length < TINY || (pullOnly && length <= rest)) return 0
    addGradient(a, dx / length, dy / length, dz / length)
    addGradient(b, -dx / length, -dy / length, -dz / length)
    return project(length - rest, scaledCompliance)
  }

  const projectPin = (a: number, b: number, scaledCompliance: number): void => {
    for (let axis = 0; axis < 3; axis += 1) {
      readNode(x, a, pa, 0)
      readNode(x, b, pb, 0)
      const gx = axis === 0 ? 1 : 0
      const gy = axis === 1 ? 1 : 0
      const gz = axis === 2 ? 1 : 0
      addGradient(a, gx, gy, gz)
      addGradient(b, -gx, -gy, -gz)
      project((pa[axis] ?? 0) - (pb[axis] ?? 0), scaledCompliance)
    }
  }

  const projectLine = (line: number, controls: Float64Array, stepSquared: number): void => {
    const first = rig.lineOffset[line] ?? 0
    const last = (rig.lineOffset[line + 1] ?? 0) - 1
    const controlIndex = rig.lineControl[line] ?? -1
    const rest = controlIndex < 0 ? (rig.lineLength[line] ?? 0) : (controls[controlIndex] ?? 0)
    let length = 0
    for (let k = first; k < last; k += 1) {
      readNode(x, rig.linePath[k] ?? 0, pa, 0)
      readNode(x, rig.linePath[k + 1] ?? 0, pb, 0)
      const dx = (pb[0] ?? 0) - (pa[0] ?? 0)
      const dy = (pb[1] ?? 0) - (pa[1] ?? 0)
      const dz = (pb[2] ?? 0) - (pa[2] ?? 0)
      const piece = sqrt(dx * dx + dy * dy + dz * dz)
      length += piece
      if (piece < TINY) continue
      addGradient(rig.linePath[k] ?? 0, -dx / piece, -dy / piece, -dz / piece)
      addGradient(rig.linePath[k + 1] ?? 0, dx / piece, dy / piece, dz / piece)
    }
    if (length <= rest) {
      // Slack: a line never pushes. The gathered gradient is dropped by a projection of nothing.
      project(0, 1)
      lineTension[line] = 0
      return
    }
    const compliance = max(rest, 0) / (rig.lineStiffness[line] ?? 1)
    lineTension[line] = -project(length - rest, compliance / stepSquared) / stepSquared
  }

  /**
   * The cloth of one rung as a tie between its two edges: when the edges are as far apart as the cloth is long it draws
   * them together, with the cloth's stiffness over the height the rung stands for. Shorter than that it bellies, and
   * what it does then is the strip forces and pullCorners.
   */
  const projectRung = (rung: number, stepSquared: number): void => {
    const girth = rig.rungGirth[rung] ?? 0
    if (!(girth > 0)) return
    const lower = rig.rungLower[rung] ?? -1
    const upper = rig.rungUpper[rung] ?? -1
    const height = 0.5 * ((lower < 0 ? 0 : (stripSpan[lower] ?? 0)) + (upper < 0 ? 0 : (stripSpan[upper] ?? 0)))
    if (!(height > 0)) return
    const compliance = girth / ((rig.rungStiffness[rung] ?? 1) * height)
    projectDistance(rig.rungA[rung] ?? 0, rig.rungB[rung] ?? 0, girth, compliance / stepSquared, true)
  }

  const refreshNodes = (): void => {
    placeStandoffs(x, v)
    for (let n = 0; n < nodeCount; n += 1) {
      readNode(x, n, nodePosition, 3 * n)
      readNode(v, n, nodeVelocity, 3 * n)
    }
  }

  /**
   * Each strip's four corners from the nodes' places in `positions`, whichever frame they are in: the rung's ends,
   * with edge B carried on along the rung by the roach.
   */
  const placeCorners = (positions: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < stripCount; i += 1) {
      const c = 12 * i
      for (let end = 0; end < 2; end += 1) {
        const rung = end === 0 ? (rig.stripLower[i] ?? 0) : (rig.stripUpper[i] ?? 0)
        const a = 3 * (rig.rungA[rung] ?? 0)
        const b = 3 * (rig.rungB[rung] ?? 0)
        const dx = (positions[b] ?? 0) - (positions[a] ?? 0)
        const dy = (positions[b + 1] ?? 0) - (positions[a + 1] ?? 0)
        const dz = (positions[b + 2] ?? 0) - (positions[a + 2] ?? 0)
        const length = sqrt(dx * dx + dy * dy + dz * dz)
        const roach = length > TINY ? (rig.rungRoach[rung] ?? 0) / length : 0
        out[c + 6 * end] = positions[a] ?? 0
        out[c + 6 * end + 1] = positions[a + 1] ?? 0
        out[c + 6 * end + 2] = positions[a + 2] ?? 0
        out[c + 6 * end + 3] = (positions[b] ?? 0) + roach * dx
        out[c + 6 * end + 4] = (positions[b + 1] ?? 0) + roach * dy
        out[c + 6 * end + 5] = (positions[b + 2] ?? 0) + roach * dz
      }
    }
  }

  /**
   * Where each strip is, which way it faces and how deep its cloth can belly, from the four corners it hangs on. Roach
   * carries the B corners on along each rung, so it adds chord and area and takes no part in the depth.
   */
  const measureStrips = (): void => {
    placeCorners(nodePosition, corner)
    for (let i = 0; i < stripCount; i += 1) {
      const lower = rig.stripLower[i] ?? 0
      const upper = rig.stripUpper[i] ?? 0
      const o = 3 * i
      const c = 12 * i
      let railChord2 = 0
      let chord2 = 0
      for (let k = 0; k < 3; k += 1) {
        const pa0 = corner[c + k] ?? 0
        const pb0 = corner[c + 3 + k] ?? 0
        const pa1 = corner[c + 6 + k] ?? 0
        const pb1 = corner[c + 9 + k] ?? 0
        centre[o + k] = 0.25 * (pa0 + pb0 + pa1 + pb1)
        const across = 0.5 * (pb0 + pb1 - pa0 - pa1)
        chordDir[o + k] = across
        chord2 += across * across
        edgeA[o + k] = pa1 - pa0
        edgeB[o + k] = pb1 - pb0
        const a0 = 3 * (rig.rungA[lower] ?? 0) + k
        const b0 = 3 * (rig.rungB[lower] ?? 0) + k
        const a1 = 3 * (rig.rungA[upper] ?? 0) + k
        const b1 = 3 * (rig.rungB[upper] ?? 0) + k
        const railAcross =
          0.5 * ((nodePosition[b0] ?? 0) + (nodePosition[b1] ?? 0) - (nodePosition[a0] ?? 0) - (nodePosition[a1] ?? 0))
        railChord2 += railAcross * railAcross
        const va = 0.5 * ((nodeVelocity[a0] ?? 0) + (nodeVelocity[a1] ?? 0))
        const vb = 0.5 * ((nodeVelocity[b0] ?? 0) + (nodeVelocity[b1] ?? 0))
        stripVelocity[o + k] = 0.5 * (va + vb)
        swing[o + k] = va - vb
      }
      const chord = sqrt(chord2)
      stripChord[i] = chord
      stripArea[i] = 0
      stripSpan[i] = 0
      fullCamber[i] = 0
      depthGrowth[i] = 0
      if (chord < TINY) continue
      const tx = (chordDir[o] ?? 0) / chord
      const ty = (chordDir[o + 1] ?? 0) / chord
      const tz = (chordDir[o + 2] ?? 0) / chord
      chordDir[o] = tx
      chordDir[o + 1] = ty
      chordDir[o + 2] = tz
      const sx = 0.5 * ((edgeA[o] ?? 0) + (edgeB[o] ?? 0))
      const sy = 0.5 * ((edgeA[o + 1] ?? 0) + (edgeB[o + 1] ?? 0))
      const sz = 0.5 * ((edgeA[o + 2] ?? 0) + (edgeB[o + 2] ?? 0))
      const nx = ty * sz - tz * sy
      const ny = tz * sx - tx * sz
      const nz = tx * sy - ty * sx
      const span = sqrt(nx * nx + ny * ny + nz * nz)
      if (span < TINY) continue
      stripSpan[i] = span
      stripArea[i] = span * chord
      normal[o] = nx / span
      normal[o + 1] = ny / span
      normal[o + 2] = nz / span
      const girth = 0.5 * ((rig.rungGirth[lower] ?? 0) + (rig.rungGirth[upper] ?? 0))
      const railChord = sqrt(railChord2)
      // The depth is the arc's between the edges; as a share of the whole chord the roach thins it.
      const depth = arcCamber(arcHalfAngle(railChord, girth)) * railChord
      fullCamber[i] = depth / chord
      // How fast the depth grows as the edges part (negative: it shrinks), by a small change of the chord.
      const probe = 1e-3 * girth
      depthGrowth[i] =
        probe > 0 ? (arcCamber(arcHalfAngle(railChord + probe, girth)) * (railChord + probe) - depth) / probe : 0
    }
  }

  /**
   * The share of the wind each strip keeps behind the stalled strips upwind of it: each stalled strip trails a wake
   * that starts at the deficit its drag takes from the stream and widens linearly (Jensen 1983), Gaussian across.
   */
  const measureShelter = (): void => {
    for (let i = 0; i < stripCount; i += 1) shelter[i] = 1
    for (let j = 0; j < stripCount; j += 1) {
      const area = stripArea[j] ?? 0
      if (!(area > 0)) continue
      const o = 3 * j
      const ux = (windAt[o] ?? 0) - (stripVelocity[o] ?? 0)
      const uy = (windAt[o + 1] ?? 0) - (stripVelocity[o + 1] ?? 0)
      const uz = (windAt[o + 2] ?? 0) - (stripVelocity[o + 2] ?? 0)
      const speed = sqrt(ux * ux + uy * uy + uz * uz)
      if (speed < TINY) continue
      const dx = ux / speed
      const dy = uy / speed
      const dz = uz / speed
      const facing = min(1, max(-1, dx * (normal[o] ?? 0) + dy * (normal[o + 1] ?? 0) + dz * (normal[o + 2] ?? 0)))
      const sine = facing < 0 ? -facing : facing
      const letGo = 1 - attachedShare(onset[j] ?? 1)
      // Thrust coefficient on the area the strip shows the wind; at 1 the stream stops behind it.
      const thrust = min(1, letGo * plateNormalForce(sine))
      const deficit = 1 - sqrt(1 - thrust)
      const radius = sqrt((area * sine) / PI)
      if (!(deficit > 0) || radius < TINY) continue
      for (let i = 0; i < stripCount; i += 1) {
        if (i === j) continue
        const p = 3 * i
        const rx = (centre[p] ?? 0) - (centre[o] ?? 0)
        const ry = (centre[p + 1] ?? 0) - (centre[o + 1] ?? 0)
        const rz = (centre[p + 2] ?? 0) - (centre[o + 2] ?? 0)
        const along = rx * dx + ry * dy + rz * dz
        if (!(along > 0)) continue
        const off2 = rx * rx + ry * ry + rz * rz - along * along
        const wide = radius + wakeGrowth * along
        // The wake starts at the strip: a neighbour beside it, at no distance downwind, is not in it.
        const started = min(1, along / radius)
        const loss = deficit * ((radius * radius) / (wide * wide)) * exp(-off2 / (wide * wide)) * started
        shelter[i] = (shelter[i] ?? 1) - loss
      }
    }
    for (let i = 0; i < stripCount; i += 1) shelter[i] = max(0, shelter[i] ?? 0)
  }

  /** The circulation a separated strip's plate force stands for, so its downwash reaches the other strips. */
  const plateCirculation = (i: number, speed: number, sine: number): number => {
    const size = sine < 0 ? -sine : sine
    const share = 1 - attachedShare(onset[i] ?? 1)
    const liftCoefficient = share * plateNormalForce(size) * sqrt(max(0, 1 - size * size)) * (sine < 0 ? -1 : 1)
    return (flowSide[i] ?? 1) * 0.5 * (stripChord[i] ?? 0) * speed * liftCoefficient
  }

  /**
   * The flow each strip would meet if it rode rigidly on the hull: the sheltered wind less the hull's motion at the
   * strip. The lattice is steady-flow theory, its wake trails as if the flow had lasted for ever, and that holds for
   * this flow and not for the cloth's own motion on the hull. So the lattice is solved in this flow alone, and the
   * cloth's own motion meets the section law directly, substep by substep, where it acts like a change of
   * incidence too quick for the wake to answer. A sail swinging in still air then trails no wake to row itself on.
   */
  const measureSteadyFlow = (motion: RigMotion): void => {
    const wx = motion.angularVelocity[0] ?? 0
    const wy = motion.angularVelocity[1] ?? 0
    const wz = motion.angularVelocity[2] ?? 0
    for (let i = 0; i < stripCount; i += 1) {
      const o = 3 * i
      const keep = shelter[i] ?? 1
      const cx = (centre[o] ?? 0) - originX
      const cy = (centre[o + 1] ?? 0) - originY
      const cz = (centre[o + 2] ?? 0) - originZ
      steadyFlow[o] = keep * (windAt[o] ?? 0) - ((motion.velocity[0] ?? 0) + wy * cz - wz * cy)
      steadyFlow[o + 1] = keep * (windAt[o + 1] ?? 0) - ((motion.velocity[1] ?? 0) + wz * cx - wx * cz)
      steadyFlow[o + 2] = keep * (windAt[o + 2] ?? 0) - ((motion.velocity[2] ?? 0) + wx * cy - wy * cx)
    }
  }

  /**
   * Solves the lattice for this step. Each strip's circulation is the share `lift` of what flow tangency at its three
   * quarter chord point would give in the flow it meets, plus its plate circulation: with dir the side the flow comes
   * from, (1 - e) G - e dir pi c sum(a G) = e dir pi c V.n + p. At e = 1 that is the plain lattice, at e = 0 the plate
   * alone, and for a row of equal strips it is e times the two-dimensional answer whatever their number.
   */
  const solveFlow = (): void => {
    const n = stripCount
    for (let i = 0; i < n; i += 1) {
      const o = 3 * i
      const s = HORSESHOE_STRIDE * i
      const ux = steadyFlow[o] ?? 0
      const uy = steadyFlow[o + 1] ?? 0
      const uz = steadyFlow[o + 2] ?? 0
      const speed = sqrt(ux * ux + uy * uy + uz * uz)
      const chord = stripChord[i] ?? 0
      const tx = chordDir[o] ?? 0
      const ty = chordDir[o + 1] ?? 0
      const tz = chordDir[o + 2] ?? 0
      const side = ux * tx + uy * ty + uz * tz >= 0 ? 1 : -1
      flowSide[i] = side
      const live = (stripArea[i] ?? 0) > 0 && speed > TINY
      const camber = stripCamber[i] ?? 0
      lift[i] = live ? camberLiftShare(camber < 0 ? -camber : camber) * attachedShare(onset[i] ?? 1) : 0
      // The quarter chord line from the edge the flow meets first, and the three quarter chord point.
      const fromA = side > 0 ? 0.25 : 0.75
      const c = 12 * i
      for (let k = 0; k < 3; k += 1) {
        const q0 = (corner[c + k] ?? 0) * (1 - fromA) + (corner[c + 3 + k] ?? 0) * fromA
        const q1 = (corner[c + 6 + k] ?? 0) * (1 - fromA) + (corner[c + 9 + k] ?? 0) * fromA
        shoes[s + k] = q0
        shoes[s + 3 + k] = q1
        boundMid[o + k] = 0.5 * (q0 + q1)
        control[o + k] = (centre[o + k] ?? 0) + (0.5 - fromA) * chord * (chordDir[o + k] ?? 0)
        controlNormal[o + k] = (normal[o + k] ?? 0) + 2 * camber * side * (chordDir[o + k] ?? 0)
      }
      shoes[s + 6] = speed > TINY ? ux / speed : tx
      shoes[s + 7] = speed > TINY ? uy / speed : ty
      shoes[s + 8] = speed > TINY ? uz / speed : tz
      shoes[s + 9] = CORE_FRACTION * chord
      const along = ux * (controlNormal[o] ?? 0) + uy * (controlNormal[o + 1] ?? 0) + uz * (controlNormal[o + 2] ?? 0)
      // Held for the right-hand side below: the onset flow through the camber line, and the plate's first guess.
      inducedInflow[i] = along
      alongCamber[i] =
        ux * (side * tx - 2 * camber * (normal[o] ?? 0)) +
        uy * (side * ty - 2 * camber * (normal[o + 1] ?? 0)) +
        uz * (side * tz - 2 * camber * (normal[o + 2] ?? 0))
      const sine =
        speed > TINY ? (ux * (normal[o] ?? 0) + uy * (normal[o + 1] ?? 0) + uz * (normal[o + 2] ?? 0)) / speed : 0
      separated[i] = live ? plateCirculation(i, speed, min(1, max(-1, sine))) : 0
      rhs[i] = speed
    }
    for (let i = 0; i < n; i += 1) {
      const o = 3 * i
      const e = lift[i] ?? 0
      const gain = e * (flowSide[i] ?? 1) * PI * (stripChord[i] ?? 0)
      for (let j = 0; j < n; j += 1) {
        scratch.fill(0)
        if ((stripArea[j] ?? 0) > 0) {
          addHorseshoe(scratch, 0, 1, control[o] ?? 0, control[o + 1] ?? 0, control[o + 2] ?? 0, shoes, j, deckPlane)
        }
        const a =
          (scratch[0] ?? 0) * (controlNormal[o] ?? 0) +
          (scratch[1] ?? 0) * (controlNormal[o + 1] ?? 0) +
          (scratch[2] ?? 0) * (controlNormal[o + 2] ?? 0)
        influence[i * n + j] = a
        matrix[i * n + j] = (i === j ? 1 - e : 0) - gain * a
      }
    }
    const factored = luFactor(matrix, n, pivot)
    // Two passes: the plate circulation needs the incidence the solved flow gives, which the first pass supplies.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < n; i += 1) {
        const gain = (lift[i] ?? 0) * (flowSide[i] ?? 1) * PI * (stripChord[i] ?? 0)
        circulation[i] = gain * (inducedInflow[i] ?? 0) + (separated[i] ?? 0)
      }
      if (factored) luSolve(matrix, n, pivot, circulation, solved)
      for (let i = 0; i < n; i += 1) circulation[i] = factored ? (solved[i] ?? 0) : (circulation[i] ?? 0)
      if (pass === 1) break
      for (let i = 0; i < n; i += 1) {
        const speed = rhs[i] ?? 0
        if (!((stripArea[i] ?? 0) > 0) || speed < TINY) continue
        const camber = stripCamber[i] ?? 0
        let inflow =
          (inducedInflow[i] ?? 0) + ((flowSide[i] ?? 1) * (circulation[i] ?? 0)) / (PI * (stripChord[i] ?? 1))
        for (let j = 0; j < n; j += 1) inflow += (influence[i * n + j] ?? 0) * (circulation[j] ?? 0)
        const incidence = atan2(inflow, alongCamber[i] ?? 0) - atan(2 * camber)
        separated[i] = plateCirculation(i, speed, sin(incidence))
      }
    }
    for (let i = 0; i < n; i += 1) {
      const o = 3 * i
      let inflow = ((flowSide[i] ?? 1) * (circulation[i] ?? 0)) / (PI * max(stripChord[i] ?? 0, TINY))
      for (let j = 0; j < n; j += 1) inflow += (influence[i * n + j] ?? 0) * (circulation[j] ?? 0)
      inducedInflow[i] = (stripArea[i] ?? 0) > 0 ? inflow : 0
      inducedAtBound[o] = 0
      inducedAtBound[o + 1] = 0
      inducedAtBound[o + 2] = 0
      if (!((stripArea[i] ?? 0) > 0)) continue
      for (let j = 0; j < n; j += 1) {
        if (!((stripArea[j] ?? 0) > 0)) continue
        addHorseshoe(
          inducedAtBound,
          o,
          circulation[j] ?? 0,
          boundMid[o] ?? 0,
          boundMid[o + 1] ?? 0,
          boundMid[o + 2] ?? 0,
          shoes,
          j,
          deckPlane,
        )
      }
      // Vortices the stream drives cannot blow harder than the stream. Where the lattice says they do, cloth has
      // folded one strip's vortex onto its neighbour's control point and the lattice has failed there, so its answer
      // is held to the stream's own speed: idle on any sail that stands, and what keeps a collapsing one finite.
      const speed = rhs[i] ?? 0
      const inflowSize = inflow < 0 ? -inflow : inflow
      if (inflowSize > speed) inducedInflow[i] = (inflow < 0 ? -1 : 1) * speed
      const bx = inducedAtBound[o] ?? 0
      const by = inducedAtBound[o + 1] ?? 0
      const bz = inducedAtBound[o + 2] ?? 0
      const atBound = sqrt(bx * bx + by * by + bz * bz)
      if (atBound > speed) {
        const hold = speed / atBound
        inducedAtBound[o] = bx * hold
        inducedAtBound[o + 1] = by * hold
        inducedAtBound[o + 2] = bz * hold
      }
    }
  }

  /**
   * The section law on every strip in the flow it meets now, with the lattice's induced flow held from the start of the
   * step: forces onto the four corners, and the two section states moved toward what this flow asks for.
   */
  const loadStrips = (state: Float64Array, step: number): void => {
    const attachmentAt = 6 * particleCount
    const fillAt = attachmentAt + stripCount
    const wakeAt = fillAt + stripCount
    for (let i = 0; i < stripCount; i += 1) {
      const o = 3 * i
      stripForce[o] = 0
      stripForce[o + 1] = 0
      stripForce[o + 2] = 0
      normalLoad[i] = 0
      const area = stripArea[i] ?? 0
      if (!(area > 0)) continue
      const chord = stripChord[i] ?? 0
      const keep = shelter[i] ?? 1
      const tx = chordDir[o] ?? 0
      const ty = chordDir[o + 1] ?? 0
      const tz = chordDir[o + 2] ?? 0
      const nx = normal[o] ?? 0
      const ny = normal[o + 1] ?? 0
      const nz = normal[o + 2] ?? 0
      const attachment = state[attachmentAt + i] ?? 1
      const fill = state[fillAt + i] ?? 0
      const full = fullCamber[i] ?? 0
      // When the edges close on each other the belly between them deepens, and the cloth of the belly moves across the
      // wind on its own: for an arc, about two thirds of the depth's rate over the chord. That motion is part of the
      // flow the cloth meets, and it is what damps a foot swinging in its own plane.
      const closing = (swing[o] ?? 0) * tx + (swing[o + 1] ?? 0) * ty + (swing[o + 2] ?? 0) * tz
      const bellying = (2 / 3) * fill * (depthGrowth[i] ?? 0) * -closing
      const ux = keep * (windAt[o] ?? 0) - (stripVelocity[o] ?? 0) - bellying * nx
      const uy = keep * (windAt[o + 1] ?? 0) - (stripVelocity[o + 1] ?? 0) - bellying * ny
      const uz = keep * (windAt[o + 2] ?? 0) - (stripVelocity[o + 2] ?? 0) - bellying * nz
      const speed = sqrt(ux * ux + uy * uy + uz * uz)
      if (speed < TINY) continue
      const side = ux * tx + uy * ty + uz * tz >= 0 ? 1 : -1
      const camber = fill * full
      const depth = camber < 0 ? -camber : camber
      const share = camberLiftShare(depth)
      const held = attachedShare(attachment)
      const e = share * held
      const slope = 2 * camber * side
      const meeting = ux * (nx + slope * tx) + uy * (ny + slope * ty) + uz * (nz + slope * tz) + (inducedInflow[i] ?? 0)
      // A strip's circulation cannot change without shedding the change into its wake, and that fresh wake sits just
      // behind the trailing edge where it cancels half of the change at once (Wagner 1925). The wake's hold fades as
      // the flow carries it off, so the strip answers the flow it met a few chords ago for one half and the flow it
      // meets now for the other. Without this a sail pitching in waves swings its lift twice as far as it should.
      const trailing = state[wakeAt + i] ?? 0
      const inflow = (1 - wakeShare) * meeting + wakeShare * trailing
      // The incidence is the angle of the flow to the camber line at the three quarter chord point, less the angle that
      // line makes with the chord: taken with both parts of the flow so that a deep bag square to the wind reads as
      // square to it and not as folded back to a small angle.
      const lengthwise =
        ux * (side * tx - 2 * camber * nx) + uy * (side * ty - 2 * camber * ny) + uz * (side * tz - 2 * camber * nz)
      const incidence = atan2(inflow, lengthwise) - atan(2 * camber)
      const bound = e * side * PI * chord * inflow

      // The flow at the bound vortex, with the downwash of every trailing leg in it: the lift leans back by it, which
      // is the induced drag.
      const lx = ux + (inducedAtBound[o] ?? 0)
      const ly = uy + (inducedAtBound[o + 1] ?? 0)
      const lz = uz + (inducedAtBound[o + 2] ?? 0)
      const fromA = side > 0 ? 0.25 : 0.75
      const bx = (edgeA[o] ?? 0) * (1 - fromA) + (edgeB[o] ?? 0) * fromA
      const by = (edgeA[o + 1] ?? 0) * (1 - fromA) + (edgeB[o + 1] ?? 0) * fromA
      const bz = (edgeA[o + 2] ?? 0) * (1 - fromA) + (edgeB[o + 2] ?? 0) * fromA
      let fx = airDensity * bound * (ly * bz - lz * by)
      let fy = airDensity * bound * (lz * bx - lx * bz)
      let fz = airDensity * bound * (lx * by - ly * bx)

      // What a separated strip and the cloth's own drag feel is the stream it stands in; the trailing legs' downwash
      // tilts attached lift and is no wind of its own.
      const pressure = 0.5 * airDensity * speed * speed * area
      const facing = min(1, max(-1, (ux * nx + uy * ny + uz * nz) / speed))
      const facingSize = facing < 0 ? -facing : facing
      // A bag with the wind blowing into its hollow holds more than a flat plate does: the cup against the disc.
      const hollow = max(0, camber * (facing < 0 ? -1 : 1))
      const plate = (1 - held) * plateNormalForce(facingSize) * (1 + cupGain * hollow)
      const push = pressure * plate * (facing < 0 ? -1 : 1)
      fx += push * nx
      fy += push * ny
      fz += push * nz

      const ideal = idealAngle(depth)
      const size = incidence < 0 ? -incidence : incidence
      const fillSize = fill < 0 ? -fill : fill
      const excess = sin(max(0, size - ideal))
      const dragCoefficient = 2 * skinFriction + camberFormDrag * depth * (1 - share) + flagDrag * (1 - fillSize)
      const drag = (pressure * dragCoefficient) / speed
      fx += drag * ux
      fy += drag * uy
      fz += drag * uz
      // A sharp edge gives back none of the suction a round nose would. The lift above is square to the flow, which for
      // the incidence past the ideal angle counts a pull of 2 pi sin^2 toward the leading edge along the chord; taking
      // it out leaves that part of the lift square to the cloth, and a strip square to the wind with no force in its
      // own plane.
      const suction = pressure * e * 2 * PI * excess * excess * side
      fx += suction * tx
      fy += suction * ty
      fz += suction * tz

      // The air pushes a strip toward the air's own speed and no further. Stepped explicitly, a force that grows with
      // the square of the relative speed could throw light cloth past it in one substep and feed on the result; this
      // bound is idle whenever the step is small enough for the cloth, and keeps a jolt from a slammed sheet finite.
      const lower = rig.stripLower[i] ?? 0
      const upper = rig.stripUpper[i] ?? 0
      const lightest = max(
        max(nodeInverseMass[rig.rungA[lower] ?? 0] ?? 0, nodeInverseMass[rig.rungB[lower] ?? 0] ?? 0),
        max(nodeInverseMass[rig.rungA[upper] ?? 0] ?? 0, nodeInverseMass[rig.rungB[upper] ?? 0] ?? 0),
      )
      const jolt = step * lightest * sqrt(fx * fx + fy * fy + fz * fz)
      if (jolt > 0.5 * speed) {
        const ease = (0.5 * speed) / jolt
        fx *= ease
        fy *= ease
        fz *= ease
      }

      stripForce[o] = fx
      stripForce[o + 1] = fy
      stripForce[o + 2] = fz
      const across = fx * nx + fy * ny + fz * nz
      normalLoad[i] = across < 0 ? -across : across
      stripIncidence[i] = incidence
      stripCamber[i] = camber
      // Centre of pressure from the edge the flow meets: the incidence loading at a quarter chord, the camber loading
      // and the plate at the middle (thin aerofoil theory; Hoerner 1965, chapter 3 for the plate).
      const byIncidence = e * 2 * PI * sin(size)
      const byShape = e * 4 * PI * depth + plate
      const total = byIncidence + byShape
      const pressureAt = total > 0 ? (0.25 * byIncidence + 0.5 * byShape) / total : 0.5
      const toA = side > 0 ? 1 - pressureAt : pressureAt
      // A strip that turns about its span in a stream is pushed by the air it carries, apart from any circulation:
      // pi rho (c / 2)^2 V times the rate its incidence grows, at three quarters of the chord (Theodorsen 1935, NACA
      // Report 496, the non-circulatory lift). The strip's lift above is taken at its mean velocity, which leaves this
      // as what damps a luff and a leech swinging against each other.
      const turning = (side * ((swing[o] ?? 0) * nx + (swing[o + 1] ?? 0) * ny + (swing[o + 2] ?? 0) * nz)) / chord
      const carried = 0.25 * PI * airDensity * chord * area * speed * turning
      const rateToA = side > 0 ? 0.25 : 0.75
      const ax = 0.5 * (toA * fx + rateToA * carried * nx)
      const ay = 0.5 * (toA * fy + rateToA * carried * ny)
      const az = 0.5 * (toA * fz + rateToA * carried * nz)
      const bx2 = 0.5 * ((1 - toA) * fx + (1 - rateToA) * carried * nx)
      const by2 = 0.5 * ((1 - toA) * fy + (1 - rateToA) * carried * ny)
      const bz2 = 0.5 * ((1 - toA) * fz + (1 - rateToA) * carried * nz)
      applyForce(rig.rungA[lower] ?? 0, ax, ay, az)
      applyForce(rig.rungA[upper] ?? 0, ax, ay, az)
      applyForce(rig.rungB[lower] ?? 0, bx2, by2, bz2)
      applyForce(rig.rungB[upper] ?? 0, bx2, by2, bz2)

      // The air the belly pushes as the edges close or part pushes back on those edges, along the chord. The belly's
      // motion is already in the flow above, where it changes the force square to the cloth; this is the other half
      // of the same work, and without it a stay is free to whip fore and aft in the plane of its own sail.
      const bellyRate = (2 / 3) * fill * (depthGrowth[i] ?? 0)
      const plateSlope = (1 - held) * (plateNormalForce(max(facingSize, TINY)) / max(facingSize, TINY))
      const resistance = airDensity * speed * area * (e * PI + 0.5 * plateSlope) * bellyRate * bellyRate
      const closingSize = closing < 0 ? -closing : closing
      const most = lightest > 0 ? (0.25 * closingSize) / (step * lightest) : resistance * closingSize
      const along = (closing < 0 ? -1 : 1) * 0.5 * min(resistance * closingSize, most)
      applyForce(rig.rungA[lower] ?? 0, -along * tx, -along * ty, -along * tz)
      applyForce(rig.rungA[upper] ?? 0, -along * tx, -along * ty, -along * tz)
      applyForce(rig.rungB[lower] ?? 0, along * tx, along * ty, along * tz)
      applyForce(rig.rungB[upper] ?? 0, along * tx, along * ty, along * tz)

      // Cloth holds only the camber its entry can. Below the full depth's ideal angle the luff lifts and the belly
      // empties to the depth whose own ideal angle is the incidence the cloth meets, which goes as the root of the
      // incidence; with the wind on the other face it fills the other way. That one rule is luffing and backing.
      const fullIdeal = idealAngle(full)
      const wanted = (incidence < 0 ? -1 : 1) * (fullIdeal > TINY ? sqrt(min(1, size / fullIdeal)) : 1)
      const travel = (speed * step) / chord
      state[wakeAt + i] = trailing + (meeting - trailing) * (1 - exp(-travel / wakeLag))
      state[fillAt + i] = fill + (wanted - fill) * (1 - exp(-travel / FILL_TRAVEL))
      const steady = steadyAttachment(size - ideal, depth)
      // Letting go is quick and taking hold again is slow. With the two times alike the attachment answers at the
      // pace a leech swings, and a sail that is only sheeted too hard on a reach pumps itself into flogging.
      const lag = steady < attachment ? separationLag : attachmentLag
      state[attachmentAt + i] = attachment + (steady - attachment) * (1 - exp(-travel / lag))
    }
  }

  /** Cross-flow drag on each spar, cut in pieces, in the wind at its middle less the piece's own motion. */
  const loadSpars = (): void => {
    for (let k = 0; k < spars; k += 1) {
      const heel = rig.sparHeel[k] ?? 0
      const tip = rig.sparTip[k] ?? 0
      const h = 3 * heel
      const t = 3 * tip
      const w = 3 * (stripCount + k)
      const ax = (nodePosition[t] ?? 0) - (nodePosition[h] ?? 0)
      const ay = (nodePosition[t + 1] ?? 0) - (nodePosition[h + 1] ?? 0)
      const az = (nodePosition[t + 2] ?? 0) - (nodePosition[h + 2] ?? 0)
      const length = sqrt(ax * ax + ay * ay + az * az)
      if (length < TINY) continue
      const piece = length / SPAR_PIECES
      for (let m = 0; m < SPAR_PIECES; m += 1) {
        const at = (m + 0.5) / SPAR_PIECES
        const ux = (windAt[w] ?? 0) - ((nodeVelocity[h] ?? 0) * (1 - at) + (nodeVelocity[t] ?? 0) * at)
        const uy = (windAt[w + 1] ?? 0) - ((nodeVelocity[h + 1] ?? 0) * (1 - at) + (nodeVelocity[t + 1] ?? 0) * at)
        const uz = (windAt[w + 2] ?? 0) - ((nodeVelocity[h + 2] ?? 0) * (1 - at) + (nodeVelocity[t + 2] ?? 0) * at)
        const along = (ux * ax + uy * ay + uz * az) / (length * length)
        const cx = ux - along * ax
        const cy = uy - along * ay
        const cz = uz - along * az
        const cross = sqrt(cx * cx + cy * cy + cz * cz)
        const scale = 0.5 * airDensity * cylinderDrag * (rig.sparDiameter[k] ?? 0) * piece * cross
        applyForce(heel, scale * cx * (1 - at), scale * cy * (1 - at), scale * cz * (1 - at))
        applyForce(tip, scale * cx * at, scale * cy * at, scale * cz * at)
      }
    }
  }

  const sampleWind = (wind: WindSampler): void => {
    for (let i = 0; i < 3 * stripCount; i += 1) windPoints[i] = centre[i] ?? 0
    for (let k = 0; k < spars; k += 1) {
      const h = 3 * (rig.sparHeel[k] ?? 0)
      const t = 3 * (rig.sparTip[k] ?? 0)
      const o = 3 * (stripCount + k)
      windPoints[o] = 0.5 * ((nodePosition[h] ?? 0) + (nodePosition[t] ?? 0))
      windPoints[o + 1] = 0.5 * ((nodePosition[h + 1] ?? 0) + (nodePosition[t + 1] ?? 0))
      windPoints[o + 2] = 0.5 * ((nodePosition[h + 2] ?? 0) + (nodePosition[t + 2] ?? 0))
    }
    wind(windPoints, windAt)
  }

  const writeRestState = (state: Float64Array, motion: RigMotion): void => {
    const r = motion.rotation
    const wx = motion.angularVelocity[0] ?? 0
    const wy = motion.angularVelocity[1] ?? 0
    const wz = motion.angularVelocity[2] ?? 0
    for (let k = 0; k < particleCount; k += 1) {
      const o = 3 * k
      const bx = rig.particleBody[o] ?? 0
      const by = rig.particleBody[o + 1] ?? 0
      const bz = rig.particleBody[o + 2] ?? 0
      const rx = (r[0] ?? 0) * bx + (r[1] ?? 0) * by + (r[2] ?? 0) * bz
      const ry = (r[3] ?? 0) * bx + (r[4] ?? 0) * by + (r[5] ?? 0) * bz
      const rz = (r[6] ?? 0) * bx + (r[7] ?? 0) * by + (r[8] ?? 0) * bz
      state[o] = (motion.position[0] ?? 0) + rx
      state[o + 1] = (motion.position[1] ?? 0) + ry
      state[o + 2] = (motion.position[2] ?? 0) + rz
      state[3 * particleCount + o] = (motion.velocity[0] ?? 0) + wy * rz - wz * ry
      state[3 * particleCount + o + 1] = (motion.velocity[1] ?? 0) + wz * rx - wx * rz
      state[3 * particleCount + o + 2] = (motion.velocity[2] ?? 0) + wx * ry - wy * rx
    }
    for (let i = 0; i < stripCount; i += 1) {
      // Slack cloth in no flow yet: let go and empty. Cloth that meets a flow it can hold takes hold within a chord or
      // two of travel, while cloth called attached in a flow square to it would start with a force no sail ever had.
      state[6 * particleCount + i] = 0
      state[6 * particleCount + stripCount + i] = 0
      state[6 * particleCount + 2 * stripCount + i] = 0
    }
  }

  const namedNodes = Int32Array.from(rig.nodeIds, (id) => rig.nodeIndex.get(id) ?? 0)
  const bodyPoint = new Float64Array(3 * (pointCount + standoffs))
  const bodyNode = new Float64Array(3 * nodeCount)
  bodyPoint.set(rig.hullBody)

  /** Fills bodyNode with every node's place in the body frame of a hull at `pose`, from `state` and `controls`. */
  const placeBody = (state: Float64Array, controls: Float64Array, pose: RigPose): void => {
    if (state.length !== rig.stateLength) {
      throw new RangeError(`The rig state has ${String(rig.stateLength)} numbers, got ${String(state.length)}`)
    }
    resolveWeights(controls)
    const r = pose.rotation
    for (let k = 0; k < particleCount; k += 1) {
      const o = 3 * k
      const dx = (state[o] ?? 0) - (pose.position[0] ?? 0)
      const dy = (state[o + 1] ?? 0) - (pose.position[1] ?? 0)
      const dz = (state[o + 2] ?? 0) - (pose.position[2] ?? 0)
      // World to body is the transpose of the pose's rotation.
      const p = 3 * (hullCount + k)
      bodyPoint[p] = (r[0] ?? 0) * dx + (r[3] ?? 0) * dy + (r[6] ?? 0) * dz
      bodyPoint[p + 1] = (r[1] ?? 0) * dx + (r[4] ?? 0) * dy + (r[7] ?? 0) * dz
      bodyPoint[p + 2] = (r[2] ?? 0) * dx + (r[5] ?? 0) * dy + (r[8] ?? 0) * dz
    }
    placeStandoffs(bodyPoint, null)
    for (let n = 0; n < nodeCount; n += 1) readNode(bodyPoint, n, bodyNode, 3 * n)
  }

  const readShape = (
    state: Float64Array,
    controls: Float64Array,
    pose: RigPose,
    nodes: Float64Array,
    corners: Float64Array,
  ): void => {
    if (nodes.length !== 3 * namedNodes.length || corners.length !== 12 * stripCount) {
      throw new RangeError(
        `The rig's shape is ${String(3 * namedNodes.length)} node and ${String(12 * stripCount)} corner numbers, got ${String(nodes.length)} and ${String(corners.length)}`,
      )
    }
    placeBody(state, controls, pose)
    namedNodes.forEach((node, k) => {
      nodes[3 * k] = bodyNode[3 * node] ?? 0
      nodes[3 * k + 1] = bodyNode[3 * node + 1] ?? 0
      nodes[3 * k + 2] = bodyNode[3 * node + 2] ?? 0
    })
    placeCorners(bodyNode, corners)
  }

  const readSpars = (state: Float64Array, controls: Float64Array, pose: RigPose, points: Float64Array): void => {
    const each = spars > 0 ? points.length / (3 * spars) : 2
    if (!Number.isInteger(each) || each < 2) {
      throw new RangeError(
        `A spar's line is two points or more for each of ${String(spars)} spars, got ${String(points.length)} numbers`,
      )
    }
    placeBody(state, controls, pose)
    for (let k = 0; k < spars; k += 1) {
      const heel = 3 * (rig.sparHeel[k] ?? 0)
      const tip = 3 * (rig.sparTip[k] ?? 0)
      const support = rig.sparSupport[k] ?? Number.NaN
      const bends = !Number.isNaN(support)
      // On a bending spar a point is the mix buildRig makes of it: the straight line from the heel to the definition's
      // tip, carried toward the bending tip by the beam's shape there. Any other spar is the line to its tip.
      const straight = bends ? 3 * (rig.sparEnd[k] ?? 0) : tip
      for (let j = 0; j < each; j += 1) {
        const at = j / (each - 1)
        const shape = bends ? beamShape(at, support) : at
        const o = 3 * (k * each + j)
        for (let axis = 0; axis < 3; axis += 1) {
          points[o + axis] =
            (1 - at) * (bodyNode[heel + axis] ?? 0) +
            (at - shape) * (bodyNode[straight + axis] ?? 0) +
            shape * (bodyNode[tip + axis] ?? 0)
        }
      }
    }
  }

  const readSections = (state: Float64Array, controls: Float64Array, pose: RigPose, sections: Float64Array): void => {
    if (sections.length !== 3 * stripCount) {
      throw new RangeError(`The rig's sections are ${String(3 * stripCount)} numbers, got ${String(sections.length)}`)
    }
    placeBody(state, controls, pose)
    const fillAt = 6 * particleCount + stripCount
    for (let i = 0; i < stripCount; i += 1) {
      const lower = rig.stripLower[i] ?? 0
      const upper = rig.stripUpper[i] ?? 0
      let railChord2 = 0
      for (let axis = 0; axis < 3; axis += 1) {
        const across =
          0.5 *
          ((bodyNode[3 * (rig.rungB[lower] ?? 0) + axis] ?? 0) +
            (bodyNode[3 * (rig.rungB[upper] ?? 0) + axis] ?? 0) -
            (bodyNode[3 * (rig.rungA[lower] ?? 0) + axis] ?? 0) -
            (bodyNode[3 * (rig.rungA[upper] ?? 0) + axis] ?? 0))
        railChord2 += across * across
      }
      // The depth measureStrips hands the section law, taken over the arc's chord rather than the whole chord.
      const girth = 0.5 * ((rig.rungGirth[lower] ?? 0) + (rig.rungGirth[upper] ?? 0))
      sections[3 * i] = (state[fillAt + i] ?? 0) * arcCamber(arcHalfAngle(sqrt(railChord2), girth))
      for (let end = 0; end < 2; end += 1) {
        const rung = end === 0 ? lower : upper
        const a = 3 * (rig.rungA[rung] ?? 0)
        const b = 3 * (rig.rungB[rung] ?? 0)
        const dx = (bodyNode[b] ?? 0) - (bodyNode[a] ?? 0)
        const dy = (bodyNode[b + 1] ?? 0) - (bodyNode[a + 1] ?? 0)
        const dz = (bodyNode[b + 2] ?? 0) - (bodyNode[a + 2] ?? 0)
        const length = sqrt(dx * dx + dy * dy + dz * dz)
        // placeCorners carries no roach on a rung of no length, so there the arc spans it all.
        sections[3 * i + 1 + end] = length > TINY ? length / (length + (rig.rungRoach[rung] ?? 0)) : 1
      }
    }
  }

  const step = (
    state: Float64Array,
    controls: Float64Array,
    motion: RigMotion,
    wind: WindSampler,
    dt: number,
    substeps: number,
    loads: RigLoads,
  ): void => {
    if (state.length !== rig.stateLength) {
      throw new RangeError(`The rig state has ${String(rig.stateLength)} numbers, got ${String(state.length)}`)
    }
    if (controls.length !== rig.controlIds.length) {
      throw new RangeError(`The rig has ${String(rig.controlIds.length)} controls, got ${String(controls.length)}`)
    }
    const h = dt / substeps
    const stepSquared = h * h
    resolveWeights(controls)
    measureNodeMasses()
    setHullArms(motion)
    placeHull(motion, 0)
    for (let k = 0; k < 3 * particleCount; k += 1) {
      x[3 * hullCount + k] = state[k] ?? 0
      v[3 * hullCount + k] = state[3 * particleCount + k] ?? 0
    }
    let sumX = 0
    let sumY = 0
    let sumZ = 0
    let sumMx = 0
    let sumMy = 0
    let sumMz = 0
    for (let sub = 0; sub < substeps; sub += 1) {
      refreshNodes()
      measureStrips()
      if (sub === 0) {
        for (let i = 0; i < stripCount; i += 1) {
          onset[i] = state[6 * particleCount + i] ?? 1
          stripCamber[i] = (state[6 * particleCount + stripCount + i] ?? 0) * (fullCamber[i] ?? 0)
        }
        sampleWind(wind)
        measureShelter()
        measureSteadyFlow(motion)
        const nx = motion.rotation[2] ?? 0
        const ny = motion.rotation[5] ?? 0
        const nz = motion.rotation[8] ?? 1
        deckPlane[0] = nx
        deckPlane[1] = ny
        deckPlane[2] = nz
        deckPlane[3] =
          nx * (motion.position[0] ?? 0) +
          ny * (motion.position[1] ?? 0) +
          nz * (motion.position[2] ?? 0) +
          rig.mirrorHeight
        solveFlow()
      }
      outsideX = 0
      outsideY = 0
      outsideZ = 0
      outsideMx = 0
      outsideMy = 0
      outsideMz = 0
      force.fill(0)
      loadStrips(state, h)
      pullCorners()
      loadSpars()
      for (let k = 0; k < rig.weightNode.length; k += 1) {
        applyForce(rig.weightNode[k] ?? 0, 0, 0, -(rig.weightMass[k] ?? 0) * gravity)
      }

      // What the hull feels is every outside force on the rig less what went into speeding the rig's own mass up.
      const heldX = originX
      const heldY = originY
      const heldZ = originZ
      for (let k = 0; k < 3 * particleCount; k += 1) {
        const p = 3 * hullCount + k
        const speed = (v[p] ?? 0) + (h * (force[k] ?? 0)) / (rig.particleMass[(k - (k % 3)) / 3] ?? 1)
        xBefore[k] = x[p] ?? 0
        vBefore[k] = v[p] ?? 0
        x[p] = (x[p] ?? 0) + h * speed
      }
      placeHull(motion, (sub + 1) * h)
      placeStandoffs(x, null)
      for (let r = 0; r < rig.rungA.length; r += 1) projectRung(r, stepSquared)
      // An edge is a chain of stiff pieces, and one pass hands a pull on from one piece to the next only: a stay of
      // many pieces would stand slacker than the same stay of few. So the edges are swept several times, up and then
      // down, each piece keeping count of what it has already taken up (the multiplier of Macklin et al. 2016).
      railTaken.fill(0)
      const rails = rig.railA.length
      for (let pass = 0; pass < RAIL_PASSES; pass += 1) {
        for (let k = 0; k < rails; k += 1) {
          const r = pass % 2 === 0 ? k : rails - 1 - k
          const scaled = (rig.railCompliance[r] ?? 0) / stepSquared
          railTaken[r] =
            (railTaken[r] ?? 0) +
            projectDistance(
              rig.railA[r] ?? 0,
              rig.railB[r] ?? 0,
              (rig.railLength[r] ?? 0) - scaled * (railTaken[r] ?? 0),
              scaled,
              true,
            )
        }
      }
      for (let l = 0; l < lines; l += 1) projectLine(l, controls, stepSquared)
      for (let r = 0; r < rig.pinA.length; r += 1) {
        projectPin(rig.pinA[r] ?? 0, rig.pinB[r] ?? 0, (rig.pinCompliance[r] ?? 0) / stepSquared)
      }
      for (let r = 0; r < rig.rodA.length; r += 1) {
        projectDistance(rig.rodA[r] ?? 0, rig.rodB[r] ?? 0, rig.rodLength[r] ?? 0, 0, false)
      }
      let gainX = 0
      let gainY = 0
      let gainZ = 0
      let gainMx = 0
      let gainMy = 0
      let gainMz = 0
      for (let k = 0; k < particleCount; k += 1) {
        const o = 3 * k
        const p = 3 * (hullCount + k)
        const mass = rig.particleMass[k] ?? 0
        const nvx = ((x[p] ?? 0) - (xBefore[o] ?? 0)) / h
        const nvy = ((x[p + 1] ?? 0) - (xBefore[o + 1] ?? 0)) / h
        const nvz = ((x[p + 2] ?? 0) - (xBefore[o + 2] ?? 0)) / h
        const ix = (mass * (nvx - (vBefore[o] ?? 0))) / h
        const iy = (mass * (nvy - (vBefore[o + 1] ?? 0))) / h
        const iz = (mass * (nvz - (vBefore[o + 2] ?? 0))) / h
        const rx = (xBefore[o] ?? 0) - heldX
        const ry = (xBefore[o + 1] ?? 0) - heldY
        const rz = (xBefore[o + 2] ?? 0) - heldZ
        gainX += ix
        gainY += iy
        gainZ += iz
        gainMx += ry * iz - rz * iy
        gainMy += rz * ix - rx * iz
        gainMz += rx * iy - ry * ix
        v[p] = nvx
        v[p + 1] = nvy
        v[p + 2] = nvz
      }
      sumX += outsideX - gainX
      sumY += outsideY - gainY
      sumZ += outsideZ - gainZ
      sumMx += outsideMx - gainMx
      sumMy += outsideMy - gainMy
      sumMz += outsideMz - gainMz
    }
    for (let k = 0; k < 3 * particleCount; k += 1) {
      state[k] = x[3 * hullCount + k] ?? 0
      state[3 * particleCount + k] = v[3 * hullCount + k] ?? 0
    }
    refreshNodes()
    const r = motion.rotation
    const fx = sumX / substeps
    const fy = sumY / substeps
    const fz = sumZ / substeps
    const mx = sumMx / substeps
    const my = sumMy / substeps
    const mz = sumMz / substeps
    // World to body is the transpose of the pose's rotation.
    loads.force[0] = (r[0] ?? 0) * fx + (r[3] ?? 0) * fy + (r[6] ?? 0) * fz
    loads.force[1] = (r[1] ?? 0) * fx + (r[4] ?? 0) * fy + (r[7] ?? 0) * fz
    loads.force[2] = (r[2] ?? 0) * fx + (r[5] ?? 0) * fy + (r[8] ?? 0) * fz
    loads.moment[0] = (r[0] ?? 0) * mx + (r[3] ?? 0) * my + (r[6] ?? 0) * mz
    loads.moment[1] = (r[1] ?? 0) * mx + (r[4] ?? 0) * my + (r[7] ?? 0) * mz
    loads.moment[2] = (r[2] ?? 0) * mx + (r[5] ?? 0) * my + (r[8] ?? 0) * mz
  }

  return {
    rig,
    writeRestState,
    step,
    readShape,
    readSpars,
    readSections,
    lineTension,
    stripIncidence,
    stripCamber,
    stripChord,
    stripForce,
    nodePosition,
  }
}
