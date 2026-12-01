import {
  composeRig,
  ContractError,
  type HullStation,
  type MassItem,
  type ParsedAuthoredShip,
  parseAuthoredShip,
  parseShip,
  resolveLoad,
  SHIP_VERSION,
  type ShipDefinition,
  type WaveDragTable,
} from '@luovi/core'
import { round } from '@luovi/core/math'
import { waveDragTable } from '@luovi/sim-world'
import { bladeFromPlanform } from './blades.ts'
import { combine, type Flotation, floatUpright, rigWeight, type Weight } from './flotation.ts'
import { hydrostatics } from './hydrostatics.ts'
import { loftHull } from './loft.ts'
import { BAKE_VERSION, bakeChecks, misses, sourceHash } from './provenance.ts'

// One ship's bake (ADR 0009, ADR 0016): its authored source in, its ship definition out. Every ship goes through the
// same steps; a ship that needs another behaviour gets an authored field, never a branch here.

/** The shared constants the bake computes with, from the data package's tables. */
export interface BakeConstants {
  /** m/s^2. */
  readonly gravity: number
  /** kg/m^3, only for the rig's moving mass, which does not change its weight. */
  readonly airDensity: number
}

/**
 * Station coordinates are written to the micrometre, far inside the drawing's 3 mm line, so a baked hull is about a
 * third of the bytes it would be at full precision. The rounding comes before the checks, the flotation and the wave
 * drag table, so every figure of the definition is of the stations as written.
 */
const PER_METRE = 1e6

/** Rounded to the micrometre; adding 0 turns a negative zero positive. */
const micrometre = (value: number): number => round(value * PER_METRE) / PER_METRE + 0

const roundStation = (station: HullStation): HullStation => ({
  x: micrometre(station.x),
  outline: station.outline.map(([y, z]): [number, number] => [micrometre(y), micrometre(z)]),
})

/** Radii of gyration about the body axes through the item's centre become the tensor's diagonal, m r^2. */
const massItem = (item: ParsedAuthoredShip['massItems'][number]): MassItem => {
  const { inertia, ...rest } = item
  if (inertia.kind === 'tensor') return { ...rest, inertia: inertia.tensor }
  const [rx, ry, rz] = inertia.radii
  return {
    ...rest,
    inertia: { xx: item.mass * rx * rx, yy: item.mass * ry * ry, zz: item.mass * rz * rz, xy: 0, xz: 0, yz: 0 },
  }
}

/**
 * The slice method's table at the design flotation, converted to the contract's basis, and the factor it was converted
 * by. The method gives drag over the weight of the water the canoe body displaces at the cut, rho g V with V its own
 * integral of the cut sections. The hull law multiplies the contract's ratio by its load condition's rigid mass times g
 * (resolveLoad's, without the weight the rig carries), so the table holds drag over the design load's rigid weight,
 * M g, and the factor is rho V / M: at the design load the law's drag is then the method's newtons exactly.
 */
const designWaveDrag = (
  stations: readonly HullStation[],
  flotation: Flotation,
  rigid: Weight,
  density: number,
  constants: BakeConstants,
): { readonly table: WaveDragTable; readonly factor: number } => {
  const method = waveDragTable(stations, flotation, constants.gravity)
  const factor = (density * method.volume) / rigid.mass
  const table = {
    length: method.length,
    flotation: { z: flotation.z, trim: flotation.trim },
    froude: [...method.froude],
    dragOverWeight: method.dragOverWeight.map((ratio) => ratio * factor),
    src: `${method.src} tool-bake cut the stations at the design flotation and multiplied the method's ratios by rho V / M = ${String(factor)}: the canoe body's ${String(method.volume)} m^3 there in water of ${String(density)} kg/m^3 over the ${String(rigid.mass)} kg of the design load's rigid mass, its load condition without the weight the rig carries, so each ratio times that mass and g is the method's drag at the design flotation.`,
  }
  return { table, factor }
}

/** Bakes one ship from its authored module's `ship` export; throws naming the field or the check that broke it. */
export const bakeShip = (id: string, input: unknown, constants: BakeConstants): ShipDefinition => {
  const authored = parseAuthoredShip(input)
  const loft = loftHull(authored.hull.form)
  const stations = loft.stations.map(roundStation)
  const blades = authored.hull.blades.map(bladeFromPlanform)
  const shape = { stations, blades }
  const massItems = authored.massItems.map(massItem)
  const deckHeight = authored.hull.deckHeight.value

  const checks = bakeChecks(authored.checks, shape)
  const missed = misses(checks)
  if (missed.length > 0) {
    const lines = missed.map(
      (check) =>
        `${check.id}: lofted ${String(check.lofted)}, printed ${String(check.printed.value)} +/- ${String(check.tolerance)}`,
    )
    throw new RangeError(`The loft misses its printed figures: ${lines.join('; ')}`)
  }

  const { loadCondition, sailSets, density } = authored.hull.designLoad
  if (!Object.hasOwn(authored.loadConditions, loadCondition)) {
    throw new ContractError(
      'authored',
      'hull.designLoad.loadCondition',
      `Expected a load condition of this ship, got ${loadCondition}`,
    )
  }
  const load = resolveLoad({ id, loadConditions: authored.loadConditions, massItems, rig: authored.rig }, loadCondition)
  const carried = rigWeight(composeRig(authored.rig, sailSets), deckHeight, constants.gravity, constants.airDensity)
  const design = combine([load, carried])
  const flotation = floatUpright(shape, design, density.value)
  const afloat = hydrostatics(shape, flotation, density.value)
  const waveDrag = designWaveDrag(stations, flotation, load, density.value, constants)

  return parseShip({
    version: SHIP_VERSION,
    id,
    hull: {
      stations,
      blades,
      waveDrag: waveDrag.table,
      deckHeight,
    },
    rig: authored.rig,
    massItems,
    loadConditions: authored.loadConditions,
    tunings: authored.tunings,
    controls: authored.controls,
    provenance: {
      tool: BAKE_VERSION,
      sourceHash: sourceHash(authored),
      sources: authored.sources,
      loft: {
        method: `${loft.method} Every station coordinate rounded to the micrometre.`,
        parameters: { ...loft.parameters, roundedTo: 1 / PER_METRE },
      },
      checks,
      // At the design flotation, for benchmarks to log: the design load and its upright flotation, sinkage z (m) and
      // trim (rad, bow down), and the hull's hydrostatics there.
      figures: {
        designMass: design.mass,
        designCentreX: design.centre[0],
        designCentreZ: design.centre[2],
        designRigMass: carried.mass,
        designDensity: density.value,
        designFlotationZ: flotation.z,
        designFlotationTrim: flotation.trim,
        designWaterlineLength: afloat.waterlineLength,
        designDraft: afloat.draft,
        designCanoeVolume: afloat.canoeVolume,
        designVolume: afloat.volume,
        designWettedArea: afloat.wettedArea,
        // What the wave drag table's ratios were multiplied by: dividing by it gives the method's own canoe-body basis.
        waveDragFactor: waveDrag.factor,
      },
    },
  })
}
