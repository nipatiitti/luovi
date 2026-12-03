export { standardAir, type AirTable } from './shared/air.ts'
export { coxMunk } from './shared/coxMunk.ts'
export { donelanBanner, type DonelanBannerTable } from './shared/donelanBanner.ts'
export { equilibriumRange, type EquilibriumRangeTable } from './shared/equilibriumRange.ts'
export { standardGravity } from './shared/gravity.ts'
export { hullLaw, type HullLawTable } from './shared/hullLaw.ts'
export { jonswap, piersonMoskowitz, type JonswapTable, type PiersonMoskowitzTable } from './shared/jonswap.ts'
export { openSeaRoughnessLength } from './shared/roughnessLength.ts'
export { sailAero, type SailAeroTable } from './shared/sailAero.ts'
export { tma, type TmaTable } from './shared/tma.ts'
export { balticWater, towingTankWater, type WaterTable } from './shared/water.ts'
export { brunetonAtmosphere } from './shared/atmosphere.ts'
export { balticOptics } from './shared/optics.ts'
export {
  foamDecayTime,
  foamReflectance,
  whitecapCoverage,
  whitecaps,
  type FoamReflectanceTable,
  type WhitecapCoverageTable,
} from './shared/foam.ts'
export { referenceSeas, type ReferenceSea } from './scenarios/referenceSeas.ts'
export { ships } from './ships/index.ts'
export { hboatReference, type FloatingCondition, type HBoatReference } from './ships/hboat/reference.ts'
export { folkboatReference, type FolkboatReference } from './ships/folkboat/reference.ts'
export type { DelftReference, TankRun } from './ships/delftReference.ts'
export { delftSysser6Reference } from './ships/delft-sysser-6/reference.ts'
export { delftSysser20Reference } from './ships/delft-sysser-20/reference.ts'
export { delftSysser33Reference } from './ships/delft-sysser-33/reference.ts'
