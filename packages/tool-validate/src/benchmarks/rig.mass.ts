// Mass counted once (ADR 0016): everything aboard the H-boat is in her load condition's rigid body or in her rig, and
// nothing is in both. The rig carries the boom, the cloth and its edges, the free corners and the share of the mast
// that swings with its bending tip; the rigid body carries the mass items and the rest of the mast. So the rig at rest
// in still air loads the hull with exactly the weight it says it carries, the mass items and the rig's own parts weigh
// what the class weighs, and a hull carrying its bare mast up at a steady acceleration feels the mast's weight and
// inertia once.

import { composeRig, type RigDefinition, resolveLoad, TICKS_PER_SECOND } from '@luovi/core'
import { hboatReference, ships } from '@luovi/data'
import { rigWeight } from '@luovi/sim-world'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { aboard, type Span, spanAmong } from './rigs/aboard.ts'
import { type RigBench, run, startRig, stepTicks, tunnelConstants, type TunnelConstants } from './rigs/run.ts'

const hboat = ships.hboat
/** 8 strips a sail put a strip's edge on every station of the main's and the jib's cut. */
const STRIPS = 8
const SETTLE = 40
/** s the bare mast is carried up for, at one gravity so that its weight and its inertia count alike. */
const LIFT = 2

const gates: readonly Gate[] = [
  // The settled rig's pull on the hull over the weight of what it carries. Still air barely damps the main's leech
  // swinging in its own plane, and its few hundredths of a joule move the mean over 20 s by a few parts in ten thousand.
  { id: 'weight-at-rest', unit: '1', kind: 'relative', target: 1, tolerance: 1e-3 },
  // kg: the weighed boat's mass items and the rig's spars less the class model's weighed boat, 1450 kg (CR2022 3.7.1;
  // hboatReference.weighed). The class weighs hull, keel, rudder, tiller, mast with its standing rigging and halyards,
  // boom and fittings, and no sail (CR2022 3.7.2), so the base rig's mainsail is left out of the sum. A spar counted
  // again as a mass item, or an item missing, misses by its own mass; the figure is printed to the kilogram, so half of
  // one either way.
  { id: 'counted-once', unit: 'kg', kind: 'band', min: -0.5, max: 0.5 },
  // What the hull feels of its mast carried up at one gravity, rigid body and rig together, over the mast's weight and
  // inertia.
  { id: 'mast-felt-once', unit: '1', kind: 'relative', target: 1, tolerance: 1e-3 },
]

/** The distance between two of the bench's nodes as its rig stands at rest. */
const restSpan = (bench: RigBench): Span => {
  const { rig } = bench.stepper
  const nodes = new Float64Array(3 * rig.nodeIds.length)
  bench.stepper.readShape(bench.state, bench.controls, bench.motion, nodes, new Float64Array(12 * rig.stripCount))
  return spanAmong(rig.nodeIds, nodes)
}

/** N: the mean upward pull of the hull on its bare mast over the second half of a lift at one gravity. */
const liftBareMast = (air: TunnelConstants): number => {
  const base = composeRig(hboat.rig, [])
  const mast = base.spars.find((spar) => spar.flex !== undefined)
  if (mast === undefined) throw new Error('The H-boat has no bending mast')
  const bareMast: RigDefinition = {
    nodes: base.nodes.filter((node) => node.id === mast.heel || node.id === mast.tip),
    spars: [mast],
    lines: [],
    sails: [],
    controls: [],
  }
  const bench = startRig(bareMast, air, STRIPS, hboat.hull.deckHeight)
  const ticks = LIFT * TICKS_PER_SECOND
  let pull = 0
  for (let tick = 0; tick < ticks; tick += 1) {
    // The air rises with the hull, so the mast meets no wind of its own.
    stepTicks(bench, [0, 0, bench.motion.velocity[2] ?? 0], 1)
    bench.motion.velocity[2] = (bench.motion.velocity[2] ?? 0) + air.gravity / TICKS_PER_SECOND
    if (2 * tick >= ticks) pull -= bench.loads.force[2] ?? 0
  }
  return pull / (ticks / 2)
}

const measure = (air: TunnelConstants): Measurement => {
  const rig = composeRig(hboat.rig, ['jib'])
  const deck = hboat.hull.deckHeight
  const bench = startRig(rig, air, STRIPS, deck)
  const carried = rigWeight(bench.stepper.rig)
  const span = restSpan(bench)
  const atRest = run(bench, [0, 0, 0], SETTLE)

  const { weighed, sailing } = hboatReference
  const asWeighed = aboard(hboat, weighed.loadCondition, composeRig(hboat.rig, []), span)
  const sailingAboard = aboard(hboat, sailing.loadCondition, rig, span)
  const rigid = resolveLoad(hboat, sailing.loadCondition).mass
  // The mast is the base rig's one spar fixed to the hull, so the rigid body's mass past the items is its share.
  const mastRigid = rigid - sailingAboard.items
  const mastMass = composeRig(hboat.rig, []).spars.find((spar) => spar.flex !== undefined)?.mass.value ?? 0
  const lifting = 2 * air.gravity
  const pull = liftBareMast(air)

  return {
    values: {
      'weight-at-rest': -atRest.force[2] / (air.gravity * carried.mass),
      'counted-once': asWeighed.items + asWeighed.spars - weighed.mass,
      'mast-felt-once': (mastRigid * lifting + pull) / (mastMass * lifting),
    },
    logs: {
      'rig-weight-kg': carried.mass,
      'rigid-kg': rigid,
      // Her sailing load with the jib, everything aboard, beside the class model's, which counts the stowed spinnaker
      // pole this rig carries only with the spinnaker set and lighter sails.
      'sailing-aboard-kg': sailingAboard.items + sailingAboard.spars + sailingAboard.sails,
      'sailing-aboard-kg.classModel': sailing.mass,
      'mast-rigid-kg': mastRigid,
      'mast-tip-pull': pull,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.mass',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
