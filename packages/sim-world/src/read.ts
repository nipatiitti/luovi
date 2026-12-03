import { bodyOf, type ShipBody } from './frames.ts'
import type { WorldShip } from './ship.ts'

// Pure readers of a ship out of a state buffer through her regions, so that no benchmark or renderer indexes a model's
// own layout. They read a buffer, the world's live one or a copy of a published slot, and allocate what they return.

/** The ship's rigid body in `state`, with the frame of each part named (ShipBody). */
export const readShipBody = (state: Float64Array, ship: Pick<WorldShip, 'regions' | 'report'>): ShipBody =>
  bodyOf(
    state.subarray(ship.regions.hull.offset, ship.regions.hull.offset + ship.regions.hull.length),
    ship.report.mass.centre,
  )

/** A control's target and the current value slewing toward it, in the control's unit. Throws for an id she lacks. */
export const readControl = (
  state: Float64Array,
  ship: Pick<WorldShip, 'regions'>,
  id: string,
): { readonly target: number; readonly current: number } => {
  const { controlIds, controlTarget, controlCurrent } = ship.regions
  const index = controlIds.indexOf(id)
  if (index < 0) throw new RangeError(`${ship.regions.instance} has no control ${id}`)
  return { target: state[controlTarget.offset + index] ?? 0, current: state[controlCurrent.offset + index] ?? 0 }
}
