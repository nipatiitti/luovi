import * as v from 'valibot'
import { CitedValueSchema } from '../cited.ts'
import { ContractError, type ContractName } from './error.ts'
import { ownEntry, parseContract } from './parse.ts'
import { Vec3Schema } from './scenario.ts'

// The rig block of the ship definition (ADR 0015, ADR 0016). One vocabulary covers every rig: rig nodes, spars, lines,
// sails and the controls that set lines and slides. A sail is cloth between two edges, each edge running from a foot
// corner to a head corner; nothing here names a sail type, a tack or a sailing state. A Bermudan main, a jib, a
// spinnaker, a gaff sail and a square sail differ only in which nodes their corners are and in whether an edge slides on
// a spar or hangs on its own tape or wire. Positions are in the body frame of the drawing (x forward, y port, z up), SI.
//
// A ship's rig is a base and named sail sets, each a rig part in this vocabulary. composeRig merges the base with the
// sail sets a scenario bends on into the one rig definition sim-rig reads.

const id = v.pipe(v.string(), v.nonEmpty())
const finite = v.pipe(v.number(), v.finite())
const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const positive = v.pipe(v.number(), v.finite(), v.gtValue(0))
const PositiveCitedSchema = v.pipe(
  CitedValueSchema,
  v.check((cited) => cited.value > 0, 'Expected a value greater than 0'),
)
const NonNegativeCitedSchema = v.pipe(
  CitedValueSchema,
  v.check((cited) => cited.value >= 0, 'Expected a value of 0 or more'),
)

/**
 * A named attach point. `hull` is fixed in the body frame. `free` moves under the forces on it (a clew, a block, a spar
 * end) and starts at `position`. `spar` sits on a spar at a fraction of its length from heel to tip and follows the spar,
 * its bend included. `slide` sits between two other nodes at the fraction its control holds (a traveller car, an outhaul,
 * a jib car).
 */
const RigNodeSchema = v.variant('kind', [
  v.strictObject({ id, kind: v.literal('hull'), position: Vec3Schema }),
  /** `mass`: kg, what is lumped at the node, such as a clew's ring and patches. */
  v.strictObject({ id, kind: v.literal('free'), position: Vec3Schema, mass: NonNegativeCitedSchema }),
  v.strictObject({
    id,
    kind: v.literal('spar'),
    spar: id,
    at: fraction,
    /**
     * m, for a node that stands off the spar on a fitting bolted to it (a backstay crane, a tang, a bail under a boom):
     * from the spar's point at `at` to the node, in the body frame of the drawing like every position here, with the
     * spar straight and where the definition puts it. The spar carries it rigidly: it turns as the spar's axis turns at
     * `at`, swing and bend alike, and does not roll about that axis against the hull. A pull on the node loads the
     * spar at `at` with the pull and with its moment about that point. Absent, the node is on the axis.
     */
    offset: v.optional(Vec3Schema),
  }),
  v.strictObject({ id, kind: v.literal('slide'), from: id, to: id, control: id }),
])

/**
 * A mast, boom, yard, gaff or pole between two nodes, rigid along its length. A spar whose ends are both fixed to the
 * hull is part of it, and its mass joins every load condition's (ADR 0016) but for the share that swings with a bending
 * tip, which the rig carries; a free end swings. `pivot` holds a point of
 * the spar on another node (a yard on its truss). `flex` lets the tip bend away under load as a beam held at the heel and
 * at `support` (the hounds), which is what a backstay pulls on.
 */
const SparSchema = v.strictObject({
  id,
  heel: id,
  tip: id,
  /** kg, spread evenly along the spar. */
  mass: NonNegativeCitedSchema,
  /** m, the width the wind sees. */
  diameter: PositiveCitedSchema,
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
 * unstretched length; a running line names the line control that sets it instead. Standing rigging is a line with a
 * fixed length shorter than the path it spans, which is its pretension; a tuning may set that length.
 */
const LineSchema = v.strictObject({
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
    linearMass: NonNegativeCitedSchema,
  }),
])

/**
 * Cloth between edge A (a0 to a1) and edge B (b0 to b1). The foot runs a0 to b0 and the head a1 to b1; a three-cornered
 * sail names the same node for a1 and b1. `girths` is the cut: the cloth length from edge to edge at fractions of the
 * height, foot 0 to head 1, which is more than the straight distance wherever the sail is to carry depth. The edges are
 * the lines the sail's tension runs along; cloth that battens hold out past edge B is that station's `roach`.
 */
const SailSchema = v.strictObject({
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

/** What every control declares, whatever it moves (GLOSSARY: Control). */
export const controlFields = {
  /** Dotted, unique across the whole ship: the name an input and a scenario set it by. */
  id,
  /** The least and the greatest value an input may set, in the control's unit. */
  min: finite,
  max: finite,
  /** The value it starts at where the scenario names none; a tuning may move a rig control's. */
  rest: finite,
  /**
   * Where the range and the rest come from: one authored fact, so one source; an estimate says so, starting "Estimate:".
   * A tuning's rest carries its own.
   */
  src: v.pipe(v.string(), v.nonEmpty()),
  /** The most the current value moves toward the target in a second, in the control's unit (ADR 0003). */
  rate: PositiveCitedSchema,
}

/** A control's rest lies in its range; a fraction stays between 0 and 1. */
export const withinRange = (control: {
  readonly kind: string
  readonly min: number
  readonly max: number
  readonly rest: number
}): boolean =>
  control.min <= control.rest &&
  control.rest <= control.max &&
  (control.kind !== 'slide' && control.kind !== 'mass' ? true : control.min >= 0 && control.max <= 1)

/**
 * What an input can set on the rig: a running line's unstretched length in metres (`line`) or a slide node's fraction
 * from its first node to its second (`slide`). Declared in the rig part whose lines and slides use it, so a sail set
 * brings its own controls.
 */
const RigControlSchema = v.pipe(
  v.variant('kind', [
    v.strictObject({ ...controlFields, kind: v.literal('line') }),
    v.strictObject({ ...controlFields, kind: v.literal('slide') }),
  ]),
  v.forward(
    v.check((control) => withinRange(control), 'Expected min <= rest <= max, and a slide within 0 to 1'),
    ['rest'],
  ),
)

/** A base rig or a sail set: the five lists of the rig vocabulary, free to name nodes, spars and controls of the base. */
const RigPartSchema = v.strictObject({
  nodes: v.array(RigNodeSchema),
  spars: v.array(SparSchema),
  lines: v.array(LineSchema),
  sails: v.array(SailSchema),
  controls: v.array(RigControlSchema),
})

/**
 * The ship definition's rig block. `base` is what is always rigged (the mast, the boom, the mainsail, the standing
 * rigging); each sail set is what bending on a sail adds to it (a jib with its sheets and cars, a spinnaker with its
 * pole, guy and sheet). A set names only its own parts and the base's, so any choice of sets composes.
 */
export const RigBlockSchema = v.strictObject({
  base: RigPartSchema,
  sailSets: v.record(id, RigPartSchema),
})

/**
 * Named settings of the standing rigging and the rig controls, such as a tuning guide's light-air or heavy-air setup.
 * Lines and controls of a sail set not bent on are left alone, so one tuning serves every choice of sail sets.
 */
export const TuningSchema = v.strictObject({
  /** m, the unstretched length of a line of fixed length, by line id. */
  lines: v.optional(v.record(id, PositiveCitedSchema), {}),
  /** The rest value of a rig control, by control id, in the control's unit. */
  controls: v.optional(v.record(id, CitedValueSchema), {}),
})

export type RigNode = v.InferOutput<typeof RigNodeSchema>
export type Spar = v.InferOutput<typeof SparSchema>
export type Line = v.InferOutput<typeof LineSchema>
export type SailEdge = v.InferOutput<typeof SailEdgeSchema>
export type Sail = v.InferOutput<typeof SailSchema>
export type RigControl = v.InferOutput<typeof RigControlSchema>
export type RigPart = v.InferOutput<typeof RigPartSchema>
export type RigBlock = v.InferOutput<typeof RigBlockSchema>
export type Tuning = v.InferOutput<typeof TuningSchema>
/**
 * A rig part whose every reference resolves within it: what sim-rig reads, made by composeRig from a ship's rig block or
 * checked by parseRig for a rig built on its own (a tunnel's test article).
 */
export type RigDefinition = RigPart
/** The authored form, with every defaulted field optional. */
export type RigDefinitionInput = v.InferInput<typeof RigPartSchema>

/** A rig part and the dotted path it sits at in its document, so a broken reference names the field at fault. */
interface PlacedPart {
  readonly path: string
  readonly part: RigPart
}

const under = (prefix: string, rest: string): string => (prefix === '' ? rest : `${prefix}.${rest}`)

/**
 * Checks that the parts, merged in order, are one rig: ids unique within each list and every node, spar and control
 * that something names defined, a running line set by a line control and a slide by a slide control. Throws
 * ContractError at the first field that breaks it.
 */
const checkRig = (parts: readonly PlacedPart[], contract: ContractName): void => {
  const fail = (path: string, reason: string): never => {
    throw new ContractError(contract, path, reason)
  }
  const index = <T extends { readonly id: string }>(list: keyof RigPart, items: (part: RigPart) => readonly T[]) => {
    const found = new Map<string, T>()
    const where = new Map<string, string>()
    for (const { path, part } of parts) {
      items(part).forEach((item, i) => {
        const at = under(path, `${list}.${String(i)}`)
        const earlier = where.get(item.id)
        if (earlier !== undefined) fail(`${at}.id`, `Expected a unique id, got ${item.id}, which ${earlier} has`)
        found.set(item.id, item)
        where.set(item.id, at)
      })
    }
    return found
  }
  const nodes = index('nodes', (part) => part.nodes)
  const spars = index('spars', (part) => part.spars)
  index('lines', (part) => part.lines)
  index('sails', (part) => part.sails)
  const controls = index('controls', (part) => part.controls)

  const node = (name: string, path: string): void => {
    if (!nodes.has(name)) fail(path, `Expected a node of this rig, got ${name}`)
  }
  const spar = (name: string, path: string): void => {
    if (!spars.has(name)) fail(path, `Expected a spar of this rig, got ${name}`)
  }
  const control = (name: string, kind: RigControl['kind'], path: string): void => {
    const found = controls.get(name)
    if (found === undefined) fail(path, `Expected a control of this rig, got ${name}`)
    else if (found.kind !== kind) fail(path, `Expected a ${kind} control, got the ${found.kind} control ${name}`)
  }

  for (const { path, part } of parts) {
    part.nodes.forEach((item, i) => {
      const at = under(path, `nodes.${String(i)}`)
      if (item.kind === 'spar') spar(item.spar, `${at}.spar`)
      if (item.kind === 'slide') {
        node(item.from, `${at}.from`)
        node(item.to, `${at}.to`)
        control(item.control, 'slide', `${at}.control`)
      }
    })
    part.spars.forEach((item, i) => {
      const at = under(path, `spars.${String(i)}`)
      node(item.heel, `${at}.heel`)
      node(item.tip, `${at}.tip`)
      if (item.pivot !== undefined) node(item.pivot.node, `${at}.pivot.node`)
    })
    part.lines.forEach((item, i) => {
      const at = under(path, `lines.${String(i)}`)
      item.path.forEach((name, k) => {
        node(name, `${at}.path.${String(k)}`)
      })
      if ('control' in item.length) control(item.length.control, 'line', `${at}.length.control`)
    })
    part.sails.forEach((item, i) => {
      const at = under(path, `sails.${String(i)}`)
      for (const [corner, name] of Object.entries(item.corners)) node(name, `${at}.corners.${corner}`)
      if (item.edgeA.attach === 'spar') spar(item.edgeA.spar, `${at}.edgeA.spar`)
      if (item.edgeB.attach === 'spar') spar(item.edgeB.spar, `${at}.edgeB.spar`)
    })
  }
}

/** The rig with a tuning's line lengths and control rests applied to the parts it has; the rest is left as it was. */
const tune = (rig: RigDefinition, tuning: Tuning): RigDefinition => ({
  ...rig,
  lines: rig.lines.map((line) => {
    const length = ownEntry(tuning.lines, line.id)
    if (length === undefined) return line
    if ('control' in line.length) {
      throw new ContractError('ship', `tuning.lines.${line.id}`, `Expected a line of fixed length, got a running line`)
    }
    return { ...line, length: { fixed: length.value } }
  }),
  controls: rig.controls.map((control) => {
    const rest = ownEntry(tuning.controls, control.id)
    if (rest === undefined) return control
    const tuned = { ...control, rest: rest.value }
    if (!withinRange(tuned)) {
      throw new ContractError(
        'ship',
        `tuning.controls.${control.id}`,
        `Expected a rest within ${String(control.min)} to ${String(control.max)}, got ${String(rest.value)}`,
      )
    }
    return tuned
  }),
})

/**
 * Merges the base rig with the named sail sets, in that order, into the one rig definition sim-rig reads, and applies a
 * tuning if given. Pure. Throws ContractError for a sail set the rig does not have or names twice, for an id two merged
 * parts share, for a reference nothing merged defines and for a tuning setting a running line or a rest out of range.
 */
export const composeRig = (rig: RigBlock, sailSetIds: readonly string[], tuning?: Tuning): RigDefinition => {
  const parts: PlacedPart[] = [{ path: 'rig.base', part: rig.base }]
  sailSetIds.forEach((setId, i) => {
    const set = ownEntry(rig.sailSets, setId)
    if (set === undefined)
      throw new ContractError('ship', 'rig.sailSets', `Expected a sail set of this rig, got ${setId}`)
    if (sailSetIds.indexOf(setId) < i) {
      throw new ContractError('ship', 'rig.sailSets', `Expected each sail set once, got ${setId} twice`)
    }
    parts.push({ path: `rig.sailSets.${setId}`, part: set })
  })
  checkRig(parts, 'ship')
  const merged: RigDefinition = {
    nodes: parts.flatMap(({ part }) => part.nodes),
    spars: parts.flatMap(({ part }) => part.spars),
    lines: parts.flatMap(({ part }) => part.lines),
    sails: parts.flatMap(({ part }) => part.sails),
    controls: parts.flatMap(({ part }) => part.controls),
  }
  return tuning === undefined ? merged : tune(merged, tuning)
}

/** Validates a rig built on its own and fills its defaults; throws ContractError naming the field that broke it. */
export const parseRig = (input: unknown): RigDefinition => {
  const rig = parseContract(RigPartSchema, 'rig', input)
  checkRig([{ path: '', part: rig }], 'rig')
  return rig
}
