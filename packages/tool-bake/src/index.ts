// tool-bake (ADR 0009, ADR 0016): the geometry that turns a ship's authored source into its hull block.
export { bladeFromPlanform } from './blades.ts'
export { type Hydrostatics, hydrostatics, type Waterline } from './hydrostatics.ts'
export { type Loft, loftHull, type LoftOptions } from './loft.ts'
