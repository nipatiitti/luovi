// The explicit list of benchmark modules; a module not listed here never runs.

import type { Benchmark } from '../harness/types.ts'
import { benchmark as goldenVectors } from './engine.golden-vectors.ts'
import { benchmark as hullEngine } from './hull.engine.ts'
import { benchmark as hullHeel } from './hull.heel.ts'
import { benchmark as hullRudder } from './hull.rudder.ts'
import { benchmark as hullSeaway } from './hull.seaway.ts'
import { benchmark as hullSections } from './hull.sections.ts'
import { benchmark as hullSideForce } from './hull.side-force.ts'
import { benchmark as hullWaveTable } from './hull.wave-table.ts'
import { benchmark as bandHs } from './ocean.band-hs.ts'
import { benchmark as spectrumLevels } from './ocean.spectrum-levels.ts'
import { benchmark as tailVariance } from './ocean.tail-variance.ts'
import { benchmark as rigDeterminism } from './rig.determinism.ts'
import { benchmark as rigHboat } from './rig.hboat.ts'
import { benchmark as rigMass } from './rig.mass.ts'
import { benchmark as rigSection } from './rig.section.ts'
import { benchmark as shipCloseHauled } from './ship.close-hauled.ts'
import { benchmark as shipEngine } from './ship.engine.ts'
import { benchmark as shipFleet } from './ship.fleet.ts'
import { benchmark as shipReach } from './ship.reach.ts'
import { benchmark as shipRest } from './ship.rest.ts'
import { benchmark as shipSails } from './ship.sails.ts'
import { benchmark as shipTack } from './ship.tack.ts'

export const benchmarks: readonly Benchmark[] = [
  goldenVectors,
  bandHs,
  tailVariance,
  spectrumLevels,
  hullSections,
  hullWaveTable,
  hullSideForce,
  hullHeel,
  hullRudder,
  hullSeaway,
  hullEngine,
  rigSection,
  rigHboat,
  rigMass,
  rigDeterminism,
  shipRest,
  shipEngine,
  shipFleet,
  shipSails,
  shipCloseHauled,
  shipTack,
  shipReach,
]
