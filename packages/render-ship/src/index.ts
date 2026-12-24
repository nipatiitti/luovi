// What a tool wires: the ship layer, the shape of a ship it draws and of the slot it reads, and the picture's settings.

export {
  createShipRenderer,
  type DrawnShip,
  type ShipRenderer,
  type ShipSlot,
  type ShipTarget,
  type ShipView,
} from './ships.ts'
export type { Albedo } from './colour.ts'
export { hullVolume, type HullVolume } from './volume.ts'
export { defaultRenderShipSettings, type RenderShipSettings } from './settings.ts'
// What a headless check of a dressing reads, with no GPU: her structure's surfaces, where her fittings stand for a
// rig, and what each of her ropes has left over across the range of what moves it.
export { expandDressing } from './dressing/expand.ts'
export { resolvePads } from './dressing/pads.ts'
export { solveFittings } from './dressing/stand.ts'
export { type RopeBudget, ropeBudgets } from './route-budget.ts'
