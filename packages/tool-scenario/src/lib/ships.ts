import {
  type DressingInput,
  type EffectiveScenario,
  type ShipControl,
  type ShipDefinition,
  type StateLayout,
} from '@luovi/core'
import { ships } from '@luovi/data'
import { dressings } from '@luovi/data/dressing'
import type { DrawnShip } from '@luovi/render-ship'
import { readControl, readShipBody } from '@luovi/sim-world'
import { bearingOf, toDegrees } from './angles.ts'
import type { LoadedShip } from './host/protocol.ts'

// The loaded world's ships as the page holds them: each resolved from `data` by the id the Worker posted (ADR 0003), and
// read back out of a slot for the panel. The panel speaks knots, degrees and compass bearings; every conversion from
// the state's SI and radians happens here.

/** m/s per knot, exact: the international nautical mile is 1852 m. */
const KNOT = 1852 / 3600

const definitions: Readonly<Record<string, ShipDefinition>> = ships
/** The looks of the ships that have one, by the same id. */
const dressed: Readonly<Record<string, DressingInput>> = dressings

/** A ship the page draws and reads: what render-ship draws, with every control she has in her state's order. */
export interface PageShip extends DrawnShip {
  /** In the layout's control order: the definition's, then her composed rig's. */
  readonly controls: readonly ShipControl[]
}

/** The ships of a load, in the scenario's order; throws for a ship the page cannot resolve as the Worker did. */
export const shipsOf = (
  loaded: readonly LoadedShip[],
  layout: StateLayout,
  scenario: EffectiveScenario,
): readonly PageShip[] =>
  loaded.map((ship, i) => {
    const definition = Object.hasOwn(definitions, ship.definitionId) ? definitions[ship.definitionId] : undefined
    const regions = layout.ships[i]
    const instance = scenario.ships[i]
    if (definition === undefined || regions === undefined || instance === undefined) {
      throw new Error(`The page cannot resolve the loaded ship ${ship.instance} (${ship.definitionId})`)
    }
    const { sailSets } = instance
    // Every control she declares, by an id unique across her; the layout says which are aboard and in what order.
    const { base, sailSets: parts } = definition.rig
    const declared = [
      ...definition.controls,
      ...base.controls,
      ...Object.values(parts).flatMap((part) => part.controls),
    ]
    const controls = regions.controlIds.map((id) => {
      const control = declared.find((candidate) => candidate.id === id)
      if (control === undefined) throw new Error(`The page cannot find the control ${id} of ${ship.definitionId}`)
      return control
    })
    const dressing = Object.hasOwn(dressed, ship.definitionId) ? dressed[ship.definitionId] : undefined
    return { definition, dressing, sailSets, regions, report: ship.report, controls }
  })

/** A control's name as the panel prints it: its dotted or camel-cased id in words. */
const controlLabel = (id: string): string => {
  const words = id
    .replaceAll('.', ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A control's value in the unit its kind is set in. */
const controlValue = (control: ShipControl, value: number): string => {
  switch (control.kind) {
    case 'pivot':
      return `${toDegrees(value).toFixed(1)}°`
    case 'line':
      return `${value.toFixed(2)} m`
    case 'slide':
    case 'mass':
      return value.toFixed(2)
  }
}

export interface ShipReadout {
  readonly instance: string
  readonly rows: readonly { readonly label: string; readonly value: string }[]
}

/** What the panel shows of one ship at the slot's tick, and of her load report. */
export const shipReadout = (ship: PageShip, state: Float64Array): ShipReadout => {
  const body = readShipBody(state, ship)
  const [u, v] = body.velocity
  const heel = toDegrees(body.roll)
  const { mass, waterline } = ship.report
  const trim = toDegrees(waterline.trim)
  return {
    instance: ship.regions.instance,
    rows: [
      { label: 'Speed', value: `${(Math.hypot(u, v) / KNOT).toFixed(2)} kn` },
      { label: 'Heel', value: `${Math.abs(heel).toFixed(1)}° to ${heel >= 0 ? 'starboard' : 'port'}` },
      { label: 'Heading', value: `${bearingOf(body.yaw).toFixed(0)}°` },
      { label: 'Mass', value: `${mass.mass.toFixed(0)} kg` },
      {
        label: 'Rest waterline',
        value: `${(waterline.z * 1000).toFixed(0)} mm at x 0, ${Math.abs(trim).toFixed(2)}° by the ${trim >= 0 ? 'head' : 'stern'}`,
      },
      ...ship.controls.map((control) => ({
        label: controlLabel(control.id),
        value: controlValue(control, readControl(state, ship, control.id).current),
      })),
    ],
  }
}

/** m, world: where the ship's centre of gravity is in the slot, which the following camera keeps in view. */
export const shipPosition = (ship: PageShip, state: Float64Array): readonly [number, number, number] =>
  readShipBody(state, ship).centreOfGravity
