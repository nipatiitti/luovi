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

// The hull model (ADR 0014): the benchmarks prepare boats and run them captive or free through these.
export {
  BODY,
  BODY_LENGTH,
  type Blade,
  type CaptiveMotion,
  createHull,
  createHullState,
  type HullControls,
  type HullLines,
  type HullModel,
  type HullStart,
  type HullStation,
  type HullStepInput,
  type PreparedHull,
  type PrepareOptions,
  prepareSections,
  READOUT,
  READOUT_LENGTH,
  SECTION,
  SECTION_STRIDE,
  type SectionPoint,
  type SectionTables,
  stepHull,
  towHull,
  type WaveDragCurve,
  type Wrench,
} from '@luovi/sim-hull'
export { waveDragTable } from '@luovi/sim-hull'

// The rig model (ADR 0015): a rig composed from a ship's rig block (or checked on its own, a tunnel's test article) is
// built once, then stepped on the hull's motion in the wind. Its state is the stepper's own buffer, in the world frame;
// the loads it hands the hull are in the body frame about the body origin; its shape is read in the body frame of a
// hull pose; and the weight it carries is what a load condition's rigid body leaves out.
export { parseRig, type RigDefinitionInput } from '@luovi/core'
export {
  buildRig,
  createRigStepper,
  type Rig,
  type RigLoads,
  type RigMotion,
  type RigOptions,
  type RigPose,
  type RigStepper,
  rigWeight,
  type RigWeight,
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
