export { effectiveSeaBlock } from './effective.ts'
export { loadWorld, type World } from './world.ts'

// The state hash a benchmark compares across engines, so a benchmark reads sim-world's surface alone (ADR 0010).
export { hashState } from '@luovi/core'

// Every pure function a renderer or a benchmark needs is re-exported here, so nothing outside sim-world imports a model
// package (.dependency-cruiser.cjs).
export {
  bandPhases,
  type CascadeLayout,
  type CascadeRule,
  DEFAULT_CASCADE_RULE,
  defaultCascadeLayout,
  generateTail,
  type TailCascade,
  tailStream,
  type WaveSpectrum,
  waveSpectrum,
  windProfile,
} from '@luovi/sim-ocean'

// The hull model (ADR 0014): a ship definition's hull block floating a load condition. The benchmarks prepare hulls
// and run them captive or free through these, and the bake computes the wave drag table with waveDragTable.
export {
  attitudeOf,
  BODY,
  BODY_LENGTH,
  type CaptiveMotion,
  createHull,
  createHullState,
  type HullControls,
  type HullModel,
  type HullStart,
  type HullStepInput,
  type PreparedHull,
  type PrepareOptions,
  prepareSections,
  READOUT,
  READOUT_LENGTH,
  type RestAttitude,
  restAttitude,
  type RestWater,
  SECTION,
  SECTION_STRIDE,
  type SectionTables,
  stepHull,
  towHull,
  type Waterline,
  waterlineOf,
  waveDragTable,
  type Wrench,
} from '@luovi/sim-hull'

// The rig model (ADR 0015). The world does not step a rig yet: that waits for the ship data contract (#56) and the hull
// port. Until then the rig benchmarks build and step rigs through these.
export { parseRig, type RigDefinitionInput } from '@luovi/core'
export {
  buildRig,
  createRigStepper,
  type Rig,
  type RigLoads,
  type RigMotion,
  type RigOptions,
  type RigStepper,
  type WindSampler,
} from '@luovi/sim-rig'

export type {
  EffectiveScenario,
  EnvironmentQuery,
  SeaDescription,
  SpectrumParameters,
  StateLayout,
  WaveComponents,
} from '@luovi/core'
