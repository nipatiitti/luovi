// The rig state after the same few seconds on every engine (ADR 0002, ADR 0015): the H-boat sheeted in, tacked through
// the wind with her sheets left alone so the jib backs and the cloth shakes, on a hull that rolls. Flogging cloth is
// the part of the model most sensitive to the last bit, so it is the part hashed.

import { cos, PI, sin } from '@luovi/core/math'
import { hashState } from '@luovi/sim-world'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { hboatRig } from './rigs/hboat.ts'
import { run, setControl, startRig } from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 9

const gates: readonly Gate[] = [{ id: 'state-hash', unit: '1', kind: 'exact' }]

const measure = (): Measurement => {
  const bench = startRig(hboatRig, 6, 0.75)
  setControl(bench, 'mainsheet', 0.93)
  setControl(bench, 'jibSheetPort', 0.2)
  let drive = 0
  for (const degrees of [35, 15, -10, -40]) {
    bench.motion.angularVelocity[0] = degrees > 0 ? 0.05 : -0.05
    drive = run(bench, [-WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0], 1).force[0]
  }
  return { values: { 'state-hash': hashState(bench.state) }, logs: { 'drive-at-end': drive } }
}

export const benchmark: Benchmark = {
  id: 'rig.determinism',
  step: 3,
  tier: 'quick',
  engines: true,
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async () => measure(),
}
