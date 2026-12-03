export { effectiveSeaBlock } from './effective.ts'
export { loadWorld, resumeWorld, type Snapshot, type World } from './world.ts'
// A ship as the world loads and steps her (ADR 0016): her regions, her load report and the readers of her state.
export type { LoadReport, WorldShip } from './ship.ts'
export type { ShipBody } from './frames.ts'
export { readControl, readShipBody } from './read.ts'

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
// and run them captive or free through these, and the bake floats its design load with floatingHull and restAttitude,
// the world's own rest solve, and computes the wave drag table with waveDragTable.
export {
  attitudeOf,
  BODY,
  BODY_LENGTH,
  type CaptiveMotion,
  createHull,
  createHullState,
  type Floating,
  floatingHull,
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
  type RestOptions,
  type RestWater,
  SECTION,
  SECTION_STRIDE,
  type SectionTables,
  stepHull,
  towHull,
  type Waterline,
  waterlineOf,
  waveDragTable,
  type Weight,
  type Wrench,
} from '@luovi/sim-hull'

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
  AppliedInput,
  EffectiveScenario,
  EnvironmentQuery,
  Input,
  SeaDescription,
  SpectrumParameters,
  StateLayout,
  WaveComponents,
} from '@luovi/core'
