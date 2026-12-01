// A ship's design load (ADR 0016): the load condition and sail sets whose upright flotation the bake solved for her wave
// drag table, the rigid body and the rig's carried weight together. The definition records that load's mass, the rig's
// share of it and the water's density among the provenance's figures, but not the load condition's name or the sail
// sets, so the load is found as the one load condition and choice of sail sets that weigh what the figures record.

import {
  composeRig,
  ContractError,
  type MassProperties,
  resolveLoad,
  SettingsSchema,
  type ShipDefinition,
} from '@luovi/core'
import { abs } from '@luovi/core/math'
import { buildRig, type EnvironmentQuery, rigWeight, type RigWeight } from '@luovi/sim-world'

export interface DesignLoad {
  readonly loadCondition: string
  readonly sailSets: readonly string[]
  /** The load condition's rigid body. */
  readonly load: MassProperties
  /** The weight the rig of those sail sets carries, which floats with the rigid body. */
  readonly rig: RigWeight
  /** kg/m^3, the water the bake floated her in. */
  readonly density: number
}

/**
 * kg: a match closer than this is the same sum. The bake and this lookup add the same numbers in the same order, and the
 * nearest two choices of the H-boat (her jib or her spinnaker bent on) differ by 6 g.
 */
const SAME_MASS = 1e-6

/** Every choice of sail sets, each in the definition's order, the base rig alone first. */
const choicesOf = (ids: readonly string[]): readonly (readonly string[])[] =>
  ids.reduce<(readonly string[])[]>((choices, id) => [...choices, ...choices.map((choice) => [...choice, id])], [[]])

const figure = (ship: ShipDefinition, name: string): number => {
  const value = ship.provenance.figures[name]
  if (value === undefined) throw new Error(`${ship.id}'s provenance records no ${name}`)
  return value
}

/**
 * The weight the rig of a choice of sail sets carries, built as the bake builds it: no tuning, the scenario's default
 * strips. Null for a choice the rig refuses to compose.
 */
const carried = (
  ship: ShipDefinition,
  sailSets: readonly string[],
  constants: EnvironmentQuery['constants'],
): RigWeight | null => {
  try {
    const rig = composeRig(ship.rig, sailSets)
    return rigWeight(
      buildRig(rig, {
        rows: SettingsSchema.entries.sailStrips.default,
        airDensity: constants.airDensity,
        gravity: constants.gravity,
        mirrorHeight: ship.hull.deckHeight,
      }),
    )
  } catch (error) {
    if (error instanceof ContractError) return null
    throw error
  }
}

/** The design load of a ship; throws unless exactly one load condition and choice of sail sets weigh what it records. */
export const designLoadOf = (ship: ShipDefinition, constants: EnvironmentQuery['constants']): DesignLoad => {
  const designMass = figure(ship, 'designMass')
  const designRigMass = figure(ship, 'designRigMass')
  const density = figure(ship, 'designDensity')
  const rigs = choicesOf(Object.keys(ship.rig.sailSets)).flatMap((sailSets) => {
    const rig = carried(ship, sailSets, constants)
    return rig !== null && abs(rig.mass - designRigMass) < SAME_MASS ? [{ sailSets, rig }] : []
  })
  const found = Object.keys(ship.loadConditions).flatMap((loadCondition) => {
    const load = resolveLoad(ship, loadCondition)
    return rigs
      .filter(({ rig }) => abs(load.mass + rig.mass - designMass) < SAME_MASS)
      .map(({ sailSets, rig }) => ({ loadCondition, sailSets, load, rig, density }))
  })
  const [only, ...others] = found
  if (only === undefined || others.length > 0) {
    throw new Error(
      `${ship.id}: expected one load condition and choice of sail sets weighing the design load's ${String(designMass)} kg, found ${String(found.length)}`,
    )
  }
  return only
}
