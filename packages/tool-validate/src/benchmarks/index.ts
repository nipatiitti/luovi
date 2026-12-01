// The explicit list of benchmark modules; a module not listed here never runs.

import type { Benchmark } from '../harness/types.ts'
import { benchmark as goldenVectors } from './engine.golden-vectors.ts'
import { benchmark as hashEnvironment } from './engine.hash-environment.ts'
import { benchmark as bandHs } from './ocean.band-hs.ts'
import { benchmark as spectrumLevels } from './ocean.spectrum-levels.ts'
import { benchmark as tailVariance } from './ocean.tail-variance.ts'
import { benchmark as rigBrig } from './rig.brig.ts'
import { benchmark as rigDeterminism } from './rig.determinism.ts'
import { benchmark as rigGenoa } from './rig.genoa.ts'
import { benchmark as rigHboat } from './rig.hboat.ts'
import { benchmark as rigSection } from './rig.section.ts'
import { benchmark as rigSpinnaker } from './rig.spinnaker.ts'
import { benchmark as rigSquare } from './rig.square.ts'

export const benchmarks: readonly Benchmark[] = [
  goldenVectors,
  hashEnvironment,
  bandHs,
  tailVariance,
  spectrumLevels,
  rigSection,
  rigHboat,
  rigGenoa,
  rigSquare,
  rigSpinnaker,
  rigBrig,
  rigDeterminism,
]
