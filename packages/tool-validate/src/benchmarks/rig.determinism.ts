// The rig state after the same few seconds on every engine (ADR 0002, ADR 0015): the H-boat sheeted in, tacked through
// the wind with her sheets left alone so the jib backs and the cloth shakes, on a hull that rolls. Flogging cloth is
// the part of the model most sensitive to the last bit, so it is the part hashed. Then the state is complete (ADR 0003):
// the state and controls copied into a stepper built afresh from the same definition carry on bit for bit with the one
// they came from, so nothing a step needs lives outside the buffer.

import { composeRig } from '@luovi/core'
import { cos, PI, sin } from '@luovi/core/math'
import { ships } from '@luovi/data'
import { hashState } from '@luovi/sim-world'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import {
  type RigBench,
  run,
  setControl,
  startRig,
  stepTicks,
  type TunnelConstants,
  tunnelConstants,
} from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 9
/** Ticks the copy and the original run on together: five seconds through a tack and back, the cloth shaking. */
const RESUMED = 300

const gates: readonly Gate[] = [
  { id: 'state-hash', unit: '1', kind: 'exact' },
  // Words of the state that differ between the resumed copy and the original.
  { id: 'resume-differs', unit: '1', kind: 'exact', target: 0 },
]

const rig = composeRig(ships.hboat.rig, ['jib'])

/** Wind from `degrees` off the bow, positive from starboard, with the hull rolling to leeward of it. */
const tack = (bench: RigBench, degrees: number): readonly [number, number, number] => {
  bench.motion.angularVelocity[0] = degrees > 0 ? 0.05 : -0.05
  return [-WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0]
}

/** A fresh stepper from the same definition, carrying on from where `bench` is: its state, controls and hull. */
const resume = (bench: RigBench, air: TunnelConstants): RigBench => {
  const copy = startRig(rig, air, 6, ships.hboat.hull.deckHeight)
  copy.state.set(bench.state)
  copy.controls.set(bench.controls)
  copy.target.set(bench.target)
  copy.motion.position.set(bench.motion.position)
  copy.motion.rotation.set(bench.motion.rotation)
  copy.motion.velocity.set(bench.motion.velocity)
  copy.motion.angularVelocity.set(bench.motion.angularVelocity)
  return copy
}

const measure = (air: TunnelConstants): Measurement => {
  const bench = startRig(rig, air, 6, ships.hboat.hull.deckHeight)
  setControl(bench, 'mainsheet', 0.93)
  setControl(bench, 'jibSheetPort', 0.2)
  let drive = 0
  for (const degrees of [35, 15, -10, -40]) drive = run(bench, tack(bench, degrees), 1).force[0]
  const hash = hashState(bench.state)

  const copy = resume(bench, air)
  for (const degrees of [-20, 25]) {
    stepTicks(bench, tack(bench, degrees), RESUMED / 2)
    stepTicks(copy, tack(copy, degrees), RESUMED / 2)
  }
  const differs = bench.state.reduce((count, word, i) => (Object.is(word, copy.state[i]) ? count : count + 1), 0)
  return { values: { 'state-hash': hash, 'resume-differs': differs }, logs: { 'drive-at-end': drive } }
}

export const benchmark: Benchmark = {
  id: 'rig.determinism',
  step: 3,
  tier: 'quick',
  engines: true,
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
