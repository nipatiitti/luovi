// Mass counted once (ADR 0016): everything aboard the H-boat is in her load condition's rigid body or in her rig, and
// nothing is in both. The rig carries the boom, the cloth and its edges, the free corners and the share of the mast
// that swings with its bending tip; the rigid body carries the mass items and the rest of the mast. So the rig at rest
// in still air loads the hull with exactly the weight it says it carries, that weight and the rigid body's mass add up
// to the items and the rig's own parts, and a hull carrying its bare mast up at a steady acceleration feels the mast's
// weight and inertia once.

import { composeRig, type RigDefinition, resolveLoad, TICKS_PER_SECOND } from '@luovi/core'
import { sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import { rigWeight } from '@luovi/sim-world'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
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
  // The rigid body's mass and the rig's weight less the items and the rig's own spars, free nodes, edges and cloth.
  { id: 'counted-once', unit: 'kg', kind: 'band', min: -1e-9, max: 1e-9 },
  // What the hull feels of its mast carried up at one gravity, rigid body and rig together, over the mast's weight and
  // inertia.
  { id: 'mast-felt-once', unit: '1', kind: 'relative', target: 1, tolerance: 1e-3 },
]

/** m: the distance between two nodes as the rig stands at rest. */
const restSpan = (bench: RigBench): ((from: string, to: string) => number) => {
  const { rig } = bench.stepper
  const nodes = new Float64Array(3 * rig.nodeIds.length)
  bench.stepper.readShape(bench.state, bench.controls, bench.motion, nodes, new Float64Array(12 * rig.stripCount))
  const at = (id: string): number => 3 * rig.nodeIds.indexOf(id)
  return (from, to) => {
    const a = at(from)
    const b = at(to)
    const dx = (nodes[a] ?? 0) - (nodes[b] ?? 0)
    const dy = (nodes[a + 1] ?? 0) - (nodes[b + 1] ?? 0)
    const dz = (nodes[a + 2] ?? 0) - (nodes[b + 2] ?? 0)
    return sqrt(dx * dx + dy * dy + dz * dz)
  }
}

/**
 * kg: everything the rig is made of, read from its definition: its spars, free nodes and free edges, and each sail's
 * cloth over its cut, the girth and roach of each station joined by straight lines, times its height at rest (the mean
 * of its two edges from corner to corner).
 */
const rigParts = (rig: RigDefinition, span: (from: string, to: string) => number): number => {
  const spars = rig.spars.reduce((sum, spar) => sum + spar.mass, 0)
  const free = rig.nodes.reduce((sum, node) => sum + (node.kind === 'free' ? node.mass : 0), 0)
  const sails = rig.sails.reduce((sum, sail) => {
    const edges = [sail.edgeA, sail.edgeB].reduce(
      (total, edge) => total + (edge.attach === 'free' ? edge.linearMass * edge.length : 0),
      0,
    )
    const cut = [...sail.girths].sort((p, q) => p.at - q.at)
    let girthOverHeight = 0
    for (let i = 1; i < cut.length; i += 1) {
      const low = cut[i - 1]
      const high = cut[i]
      if (low !== undefined && high !== undefined) {
        girthOverHeight += (high.at - low.at) * 0.5 * (low.length + low.roach + high.length + high.roach)
      }
    }
    const { a0, a1, b0, b1 } = sail.corners
    const height = 0.5 * (span(a0, a1) + span(b0, b1))
    return sum + edges + sail.cloth.arealMass.value * girthOverHeight * height
  }, 0)
  return spars + free + sails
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
  const parts = rigParts(rig, restSpan(bench))
  const atRest = run(bench, [0, 0, 0], SETTLE)

  const items = hboat.loadConditions.sailing.items.reduce(
    (sum, id) => sum + (hboat.massItems.find((item) => item.id === id)?.mass ?? 0),
    0,
  )
  const rigid = resolveLoad(hboat, 'sailing').mass
  // The mast is the base rig's one spar fixed to the hull, so the rigid body's mass past the items is its share.
  const mastRigid = rigid - items
  const mastMass = composeRig(hboat.rig, []).spars.find((spar) => spar.flex !== undefined)?.mass ?? 0
  const lifting = 2 * air.gravity
  const pull = liftBareMast(air)

  return {
    values: {
      'weight-at-rest': -atRest.force[2] / (air.gravity * carried.mass),
      'counted-once': rigid + carried.mass - items - parts,
      'mast-felt-once': (mastRigid * lifting + pull) / (mastMass * lifting),
    },
    logs: { 'rig-weight-kg': carried.mass, 'rigid-kg': rigid, 'mast-rigid-kg': mastRigid, 'mast-tip-pull': pull },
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
