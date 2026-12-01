// A spinnaker through the same model as every other sail (ADR 0015): cloth with neither edge on a spar or a stay, its
// tack on a pole and its clew on a sheet. Nothing in the code knows it is a spinnaker. The gates check what a trimmer
// knows: on a reach it flies steadily at one sheet length, sheeted harder it stalls and gives less, eased past the
// point where its luff curls it collapses, and before the wind it stands square and pulls. The bands on the forces are
// orders of magnitude: Collie 2006 (PhD thesis, University of Auckland, figure 2.12) measured a lift coefficient up to
// 1.81 on a rigid model of a mainsail and spinnaker cut to their best shape, and soft cloth flown from three corners
// stands well short of that. The boat is the baked H-boat with her spinnaker set and the jib down, the sail the class
// measures; no gate here is a measured force of this boat.

import { composeRig } from '@luovi/core'
import { cos, PI, sin, sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import {
  type MeanLoad,
  type RigBench,
  run,
  setControl,
  startRig,
  tunnelConstants,
  type TunnelConstants,
} from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 6
const SETTLE = 30
/** m^2: the mainsail as cut. */
const MAIN_AREA = 14.2

const hboat = ships.hboat
const rig = composeRig(hboat.rig, ['spinnaker'])

/** m^2: the spinnaker as cut, its girth over its height times the length of its luffs. */
const spinnakerArea = (): number => {
  const sail = rig.sails.find((candidate) => candidate.id === 'spinnaker')
  if (sail?.edgeA.attach !== 'free') throw new Error('The H-boat has no spinnaker on free luffs')
  const cut = [...sail.girths].sort((p, q) => p.at - q.at)
  let girthOverHeight = 0
  for (let i = 1; i < cut.length; i += 1) {
    const low = cut[i - 1]
    const high = cut[i]
    if (low !== undefined && high !== undefined)
      girthOverHeight += (high.at - low.at) * 0.5 * (low.length + high.length)
  }
  return girthOverHeight * sail.edgeA.length
}

/** The trim for a wind `degrees` off the bow: the pole's angle off the bow, held level, and the sheets in m. */
interface Trim {
  readonly wind: number
  readonly pole: number
  readonly mainsheet: number
  readonly spinnakerSheet: number
}

/** Pole well forward and the boom well out, for a wind 120 degrees off the bow. */
const REACHING: Omit<Trim, 'spinnakerSheet'> = { wind: 120, pole: 56, mainsheet: 2.4 }
/** Pole squared and the boom right out, for a wind 170 degrees off the bow. */
const RUNNING: Trim = { wind: 170, pole: 90, mainsheet: 3.3, spinnakerSheet: 3.6 }

/** Where the rig's nodes are at rest, body frame, by id. */
const restNodes = (bench: RigBench): ReadonlyMap<string, readonly [number, number, number]> => {
  const { rig: built } = bench.stepper
  const nodes = new Float64Array(3 * built.nodeIds.length)
  bench.stepper.readShape(bench.state, bench.controls, bench.motion, nodes, new Float64Array(12 * built.stripCount))
  return new Map(built.nodeIds.map((id, k) => [id, [nodes[3 * k] ?? 0, nodes[3 * k + 1] ?? 0, nodes[3 * k + 2] ?? 0]]))
}

const distance = (a: readonly number[], b: readonly number[]): number => {
  const dx = (a[0] ?? 0) - (b[0] ?? 0)
  const dy = (a[1] ?? 0) - (b[1] ?? 0)
  const dz = (a[2] ?? 0) - (b[2] ?? 0)
  return sqrt(dx * dx + dy * dy + dz * dz)
}

/**
 * The guy and the downhaul at the lengths that hold the pole `degrees` off the bow to starboard and level: each the
 * span from the pole's end there to the block it is led through.
 */
const setPole = (bench: RigBench, degrees: number): void => {
  const at = restNodes(bench)
  const node = (id: string): readonly [number, number, number] => {
    const found = at.get(id)
    if (found === undefined) throw new Error(`The H-boat's spinnaker set has no node ${id}`)
    return found
  }
  const heel = node('poleHeel')
  const length = distance(node('poleEnd'), heel)
  const end = [heel[0] + length * cos(degrees * DEGREE), heel[1] - length * sin(degrees * DEGREE), heel[2]]
  setControl(bench, 'guy', distance(end, node('spinnakerBlockStarboard')))
  setControl(bench, 'poleDownhaul', distance(end, node('poleDownhaulCheek')))
}

/** The mean load in a wind from `trim.wind` degrees off the bow on the starboard side. */
const sail = (air: TunnelConstants, trim: Trim): MeanLoad => {
  const bench = startRig(rig, air, 8, hboat.hull.deckHeight)
  setPole(bench, trim.pole)
  setControl(bench, 'mainsheet', trim.mainsheet)
  setControl(bench, 'spinnakerSheet', trim.spinnakerSheet)
  return run(bench, [-WIND * cos(trim.wind * DEGREE), WIND * sin(trim.wind * DEGREE), 0], SETTLE)
}

const size = (load: MeanLoad): number => sqrt(load.force[0] * load.force[0] + load.force[1] * load.force[1])

const gates: readonly Gate[] = [
  // Drive of main and spinnaker on their cut area, reaching: a force coefficient near 1 pointing mostly forward.
  { id: 'drive-coefficient-reaching', unit: '1', kind: 'band', min: 0.8, max: 1.6 },
  { id: 'force-coefficient-reaching', unit: '1', kind: 'band', min: 0.9, max: 1.9 },
  // A spinnaker that is drawing stands where it is; its pull pulses by about a tenth as the upper luff breathes.
  { id: 'shake-reaching', unit: '1', kind: 'band', min: 0, max: 0.2 },
  // Sheeted a metre too hard it is stalled and gives less.
  { id: 'drive-oversheeted', unit: '1', kind: 'band', min: 0.6, max: 0.95 },
  // Eased two metres too far the luff curls, the cloth empties and the drive goes.
  { id: 'drive-eased-too-far', unit: '1', kind: 'band', min: 0.2, max: 0.8 },
  // Before the wind: a bag's drag on what the mainsail's shadow leaves of it. Hoerner 1965, chapter 3, gives 1.2 to
  // 1.4 for plates and cups on their own frontal area; the cloth stands at about half its cut area across the wind.
  { id: 'drive-coefficient-running', unit: '1', kind: 'band', min: 0.4, max: 1.2 },
]

const measure = (air: TunnelConstants): Measurement => {
  const area = MAIN_AREA + spinnakerArea()
  const pressure = 0.5 * air.airDensity * WIND * WIND * area
  const drawing = sail(air, { ...REACHING, spinnakerSheet: 4 })
  const stalled = sail(air, { ...REACHING, spinnakerSheet: 3 })
  const curled = sail(air, { ...REACHING, spinnakerSheet: 6 })
  const running = sail(air, RUNNING)
  return {
    values: {
      'drive-coefficient-reaching': drawing.force[0] / pressure,
      'force-coefficient-reaching': size(drawing) / pressure,
      'shake-reaching': drawing.spread / size(drawing),
      'drive-oversheeted': stalled.force[0] / drawing.force[0],
      'drive-eased-too-far': curled.force[0] / drawing.force[0],
      'drive-coefficient-running': running.force[0] / pressure,
    },
    logs: {
      'sail-area': area,
      'drive-reaching': drawing.force[0],
      'side-force-reaching': drawing.force[1],
      'shake-eased-too-far': curled.spread / size(curled),
      'shake-running': running.spread / size(running),
    },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.spinnaker',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
