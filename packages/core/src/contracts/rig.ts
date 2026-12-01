import * as v from 'valibot'
import { CitedValueSchema } from '../cited.ts'
import { parseContract } from './parse.ts'
import { Vec3Schema } from './scenario.ts'

// The rig block of the ship definition (ADR 0015). One vocabulary covers every rig: rig nodes, spars, lines and sails.
// A sail is cloth between two edges, each edge running from a foot corner to a head corner; nothing here names a sail
// type, a tack or a sailing state. A Bermudan main, a jib, a spinnaker, a gaff sail and a square sail differ only in
// which nodes their corners are and in whether an edge slides on a spar or hangs on its own tape or wire. Positions are
// in the body frame (x forward, y port, z up), SI.

const id = v.pipe(v.string(), v.nonEmpty())
const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const positive = v.pipe(v.number(), v.finite(), v.gtValue(0))
const PositiveCitedSchema = v.pipe(
  CitedValueSchema,
  v.check((cited) => cited.value > 0, 'Expected a value greater than 0'),
)

/**
 * A named attach point. `hull` is fixed in the body frame. `free` moves under the forces on it (a clew, a block, a spar
 * end) and starts at `position`. `spar` sits on a spar at a fraction of its length from heel to tip and follows the spar,
 * its bend included. `slide` sits between two other nodes at the fraction its control holds (a traveller car, an outhaul,
 * a jib car).
 */
export const RigNodeSchema = v.variant('kind', [
  v.strictObject({ id, kind: v.literal('hull'), position: Vec3Schema }),
  v.strictObject({ id, kind: v.literal('free'), position: Vec3Schema, mass: v.pipe(v.number(), v.minValue(0)) }),
  v.strictObject({ id, kind: v.literal('spar'), spar: id, at: fraction }),
  v.strictObject({ id, kind: v.literal('slide'), from: id, to: id, control: id }),
])

/**
 * A mast, boom, yard, gaff or pole between two nodes, rigid along its length. A spar whose ends are both fixed to the
 * hull is part of it; a free end swings. `pivot` holds a point of the spar on another node (a yard on its truss). `flex`
 * lets the tip bend away under load as a beam held at the heel and at `support` (the hounds), which is what a backstay
 * pulls on.
 */
export const SparSchema = v.strictObject({
  id,
  heel: id,
  tip: id,
  /** kg, spread evenly along the spar. */
  mass: v.pipe(v.number(), v.finite(), v.minValue(0)),
  /** m, the width the wind sees. */
  diameter: positive,
  pivot: v.optional(v.strictObject({ node: id, at: fraction })),
  flex: v.optional(
    v.strictObject({
      /** Fraction of the length at which the spar is held sideways. */
      support: v.pipe(v.number(), v.gtValue(0), v.ltValue(1)),
      /** N m^2, bending stiffness E I. */
      stiffness: PositiveCitedSchema,
    }),
  ),
})

/**
 * A rope or wire from its first node through its blocks to its last, pulling and never pushing. `length` is the
 * unstretched length; a running line names the control that sets it instead. Standing rigging is a line with a fixed
 * length shorter than the path it spans, which is its pretension.
 */
export const LineSchema = v.strictObject({
  id,
  path: v.pipe(v.array(id), v.minLength(2)),
  /** N, axial stiffness E A. */
  stiffness: PositiveCitedSchema,
  length: v.union([v.strictObject({ fixed: positive }), v.strictObject({ control: id })]),
})

const SailEdgeSchema = v.variant('attach', [
  /** The edge slides on a spar between its corners (a luff in a mast groove, a head bent to a yard). */
  v.strictObject({
    attach: v.literal('spar'),
    spar: id,
    /** Fractions of the spar at the edge's foot and head corners. */
    from: fraction,
    to: fraction,
  }),
  /** The edge hangs between its corners on its own tape, bolt rope or wire (a leech, a jib luff on its stay). */
  v.strictObject({
    attach: v.literal('free'),
    /** m, unstretched length from corner to corner. */
    length: positive,
    /** N, axial stiffness of the tape or wire. */
    stiffness: PositiveCitedSchema,
    /** kg/m. */
    linearMass: v.pipe(v.number(), v.finite(), v.minValue(0)),
  }),
])

/**
 * Cloth between edge A (a0 to a1) and edge B (b0 to b1). The foot runs a0 to b0 and the head a1 to b1; a three-cornered
 * sail names the same node for a1 and b1. `girths` is the cut: the cloth length from edge to edge at fractions of the
 * height, foot 0 to head 1, which is more than the straight distance wherever the sail is to carry depth. The edges are
 * the lines the sail's tension runs along; cloth that battens hold out past edge B is that station's `roach`.
 */
export const SailSchema = v.strictObject({
  id,
  corners: v.strictObject({ a0: id, b0: id, a1: id, b1: id }),
  edgeA: SailEdgeSchema,
  edgeB: SailEdgeSchema,
  girths: v.pipe(
    v.array(
      v.strictObject({
        at: fraction,
        /** m of cloth between the two edges. */
        length: v.pipe(v.number(), v.finite(), v.minValue(0)),
        /** m of cloth held flat beyond edge B by battens or a headboard: chord without depth. */
        roach: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0)), 0),
      }),
    ),
    v.minLength(2),
  ),
  cloth: v.strictObject({
    /** kg/m^2. */
    arealMass: PositiveCitedSchema,
    /** N/m, tensile stiffness of the cloth across the sail (modulus times thickness). */
    stiffness: PositiveCitedSchema,
  }),
})

/**
 * What an input can set on the rig (GLOSSARY: Control): a running line's length in metres or a slide's position as a
 * fraction. The slew toward a target at `rate` per second belongs to sim-world (ADR 0003).
 */
export const RigControlSchema = v.strictObject({
  id,
  min: v.pipe(v.number(), v.finite()),
  max: v.pipe(v.number(), v.finite()),
  rest: v.pipe(v.number(), v.finite()),
  rate: PositiveCitedSchema,
})

export const RigDefinitionSchema = v.strictObject({
  nodes: v.array(RigNodeSchema),
  spars: v.array(SparSchema),
  lines: v.array(LineSchema),
  sails: v.array(SailSchema),
  controls: v.array(RigControlSchema),
})

export type RigNode = v.InferOutput<typeof RigNodeSchema>
export type Spar = v.InferOutput<typeof SparSchema>
export type Line = v.InferOutput<typeof LineSchema>
export type SailEdge = v.InferOutput<typeof SailEdgeSchema>
export type Sail = v.InferOutput<typeof SailSchema>
export type RigControl = v.InferOutput<typeof RigControlSchema>
export type RigDefinition = v.InferOutput<typeof RigDefinitionSchema>
export type RigDefinitionInput = v.InferInput<typeof RigDefinitionSchema>

/** Validates a rig definition and fills its defaults; throws ContractError naming the field that broke it. */
export const parseRig = (input: unknown): RigDefinition => parseContract(RigDefinitionSchema, 'rig', input)
