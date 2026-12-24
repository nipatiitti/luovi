import * as v from 'valibot'
import { ContractError } from './error.ts'
import type { RigDefinition, Spar } from './rig.ts'
import { type Vec3, Vec3Schema } from './scenario.ts'

// A ship's mass as items and load conditions (ADR 0016). Mass is counted once: the rig block owns the mass of every
// part it carries, and a mass item never repeats one. Of the rig, what moves (boom, cloth, a pole, a free block) loads
// the hull through the rig's force; a spar fixed to the hull at both ends is part of the rigid body and joins every load
// condition here, all but the share of a bending spar that swings with its tip, which the rig carries. Body frame of the
// drawing: x forward, y port, z up, SI.

const id = v.pipe(v.string(), v.nonEmpty())
const finite = v.pipe(v.number(), v.finite())
const nonNegative = v.pipe(v.number(), v.finite(), v.minValue(0))

/**
 * kg m^2, a symmetric inertia tensor in body axes. The products are the tensor's own entries, minus the integral of
 * x y dm and so on, so the tensor about a new centre is the sum of these and m (|d|^2 1 - d d^T).
 */
export const InertiaTensorSchema = v.strictObject({
  xx: nonNegative,
  yy: nonNegative,
  zz: nonNegative,
  xy: finite,
  xz: finite,
  yz: finite,
})

/** One thing aboard: the hull shell, the keel, the corrector lead, the crew. */
export const MassItemSchema = v.strictObject({
  id,
  /** kg. */
  mass: v.pipe(v.number(), v.finite(), v.gtValue(0)),
  /** m, the item's centre of gravity. */
  centre: Vec3Schema,
  /** About the item's own centre of gravity. */
  inertia: InertiaTensorSchema,
  /** Where the mass, centre and inertia come from; an estimate says so, starting "Estimate:". */
  src: v.pipe(v.string(), v.nonEmpty()),
})

/** A named set of mass items, such as the weighed boat or the boat sailing with her crew. A scenario names one. */
export const LoadConditionSchema = v.strictObject({
  items: v.pipe(v.array(id), v.minLength(1)),
})

export type InertiaTensor = v.InferOutput<typeof InertiaTensorSchema>
export type MassItem = v.InferOutput<typeof MassItemSchema>
export type LoadCondition = v.InferOutput<typeof LoadConditionSchema>

/** The rigid body a load condition makes. */
export interface MassProperties {
  /** kg. */
  readonly mass: number
  /** m, the centre of gravity. */
  readonly centre: Vec3
  /** About the centre of gravity, body axes. */
  readonly inertia: InertiaTensor
}

/** Sums masses about their common centre by the parallel axis theorem, in the order given. */
export const sumMasses = (parts: readonly MassProperties[]): MassProperties => {
  let mass = 0
  let mx = 0
  let my = 0
  let mz = 0
  for (const part of parts) {
    mass += part.mass
    mx += part.mass * part.centre[0]
    my += part.mass * part.centre[1]
    mz += part.mass * part.centre[2]
  }
  const centre: Vec3 = [mx / mass, my / mass, mz / mass]
  const inertia = { xx: 0, yy: 0, zz: 0, xy: 0, xz: 0, yz: 0 }
  for (const part of parts) {
    const dx = part.centre[0] - centre[0]
    const dy = part.centre[1] - centre[1]
    const dz = part.centre[2] - centre[2]
    inertia.xx += part.inertia.xx + part.mass * (dy * dy + dz * dz)
    inertia.yy += part.inertia.yy + part.mass * (dx * dx + dz * dz)
    inertia.zz += part.inertia.zz + part.mass * (dx * dx + dy * dy)
    inertia.xy += part.inertia.xy - part.mass * dx * dy
    inertia.xz += part.inertia.xz - part.mass * dx * dz
    inertia.yz += part.inertia.yz - part.mass * dy * dz
  }
  return { mass, centre, inertia }
}

/**
 * kg of a bending spar's mass that swings with its tip: a third of what stands above the support, the moment of inertia
 * of that overhang turning rigidly about the support (m b^2 / 3) lumped at the tip. It is the rig model's estimate from
 * the sail physics session, not a mode of the beam; ADR 0015's Open list sets it against a Rayleigh estimate. sim-rig
 * hangs it on the tip, which bends on the beam's spring, and carries its weight and momentum there; a spar that does
 * not bend keeps none.
 */
export const flexTipMass = (spar: Spar): number =>
  spar.flex === undefined ? 0 : ((1 - spar.flex.support) * spar.mass.value) / 3

/** A spar no force on the rig can move, with its ends where the rig holds them at rest. */
export interface FixedSpar {
  readonly id: string
  readonly mass: number
  /** kg of `mass` the rig carries on the spar's bending tip (flexTipMass), at `tip`. */
  readonly tipMass: number
  readonly heel: Vec3
  readonly tip: Vec3
}

/**
 * What the rigid body carries of a spar fixed to the hull: a uniform rod from heel to tip, about its middle m L^2 / 12
 * across it, less the point mass the rig carries at the tip, so the two together hold the spar's mass, centre and
 * inertia exactly once.
 */
export const rodMass = (spar: FixedSpar): MassProperties => {
  const { heel, tip, mass } = spar
  const dx = tip[0] - heel[0]
  const dy = tip[1] - heel[1]
  const dz = tip[2] - heel[2]
  const squared = dx * dx + dy * dy + dz * dz
  const k = mass / 12
  const rod: MassProperties = {
    mass,
    centre: [(heel[0] + tip[0]) / 2, (heel[1] + tip[1]) / 2, (heel[2] + tip[2]) / 2],
    inertia: {
      xx: k * (squared - dx * dx),
      yy: k * (squared - dy * dy),
      zz: k * (squared - dz * dz),
      xy: -k * dx * dy,
      xz: -k * dx * dz,
      yz: -k * dy * dz,
    },
  }
  if (!(spar.tipMass > 0)) return rod
  // Summing a negative point mass by the parallel axis theorem takes it out of the rod exactly.
  const none = { xx: 0, yy: 0, zz: 0, xy: 0, xz: 0, yz: 0 }
  return sumMasses([rod, { mass: -spar.tipMass, centre: tip, inertia: none }])
}

const add = (a: Vec3, b: Vec3 | undefined): Vec3 => (b === undefined ? a : [a[0] + b[0], a[1] + b[1], a[2] + b[2]])

const lerp = (a: Vec3, b: Vec3, at: number): Vec3 => [
  a[0] + at * (b[0] - a[0]),
  a[1] + at * (b[1] - a[1]),
  a[2] + at * (b[2] - a[2]),
]

/**
 * The spars fixed to the hull at both ends, which sim-rig leaves out of the rig's own weight but for a bending spar's
 * tip (ADR 0015, ADR 0016). A node is fixed when it is a hull node, a slide between fixed nodes at its control's rest,
 * or a point of a fixed spar that does not bend, on its axis or standing off it: every point of a bending spar rides
 * its tip, and a free node moves.
 * Throws ContractError for a node that names itself through others.
 */
export const fixedSpars = (rig: RigDefinition): readonly FixedSpar[] => {
  const nodes = new Map(rig.nodes.map((node) => [node.id, node]))
  const spars = new Map(rig.spars.map((spar) => [spar.id, spar]))
  const rests = new Map(rig.controls.map((control) => [control.id, control.rest]))
  // null: the node moves.
  const placed = new Map<string, Vec3 | null>()
  const placing = new Set<string>()
  const refuse = (name: string): never => {
    throw new ContractError('ship', 'rig', `Expected a node placed by other nodes, got ${name}, which names itself`)
  }

  const ends = (spar: Spar): readonly [Vec3, Vec3] | null => {
    const heel = place(spar.heel)
    const tip = place(spar.tip)
    return heel === null || tip === null ? null : [heel, tip]
  }
  function place(name: string): Vec3 | null {
    const known = placed.get(name)
    if (known !== undefined) return known
    const node = nodes.get(name)
    if (node === undefined || placing.has(name)) return refuse(name)
    placing.add(name)
    let at: Vec3 | null = null
    if (node.kind === 'hull') at = node.position
    if (node.kind === 'spar') {
      const spar = spars.get(node.spar)
      const held = spar === undefined || spar.flex !== undefined ? null : ends(spar)
      // A fixed spar does not turn against the hull, so a node standing off it is where the drawing has it.
      at = held === null ? null : add(lerp(held[0], held[1], node.at), node.offset)
    }
    if (node.kind === 'slide') {
      const from = place(node.from)
      const to = place(node.to)
      at = from === null || to === null ? null : lerp(from, to, rests.get(node.control) ?? 0)
    }
    placing.delete(name)
    placed.set(name, at)
    return at
  }

  return rig.spars.flatMap((spar) => {
    const held = ends(spar)
    return held === null
      ? []
      : [{ id: spar.id, mass: spar.mass.value, tipMass: flexTipMass(spar), heel: held[0], tip: held[1] }]
  })
}
