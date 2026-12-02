import {
  composeRig,
  ContractError,
  type HullStation,
  type MassProperties,
  parseAuthoredShip,
  parseShip,
  resolveLoad,
  SettingsSchema,
  SHIP_VERSION,
  type ShipDefinition,
  type WaveDragTable,
} from '@luovi/core'
import { min, PI, round, sqrt } from '@luovi/core/math'
import {
  buildRig,
  floatingHull,
  restAttitude,
  rigWeight,
  type Waterline,
  waterlineOf,
  waveDragTable,
} from '@luovi/sim-world'
import { bladeFromPlanform } from './blades.ts'
import { hydrostatics } from './hydrostatics.ts'
import { loftHull } from './loft.ts'
import { bakeMassItems } from './mass.ts'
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

/**
 * The wave drag table's Froude numbers run over the Delft series table's points, 0.15 to 0.75 in steps of 0.05, which
 * the method was first read against and which the table always holds. Between its points the hull law reads straight
 * lines, and the method's curve humps and hollows where the waves of the bow and of the stern meet in and out of phase:
 * once each time g L / U^2 = 1 / Fn^2 turns by 2 pi, a period in Froude number of about pi Fn^3, 0.011 at 0.15, 0.085 at
 * 0.3. So the table steps from each Delft point to the next by WAVE_STEPS_PER_PERIOD steps a period, 2 pi /
 * WAVE_STEPS_PER_PERIOD of 1 / Fn^2, ending each step that would pass the next point on it. The rule names no
 * hull: the period is any hull's on its own waterline length. Its convergence check, the method computed at a quarter,
 * a half and three quarters of each step against the straight line between the step's ends: on the H-boat, the worst
 * reading was 6.8% off at 8 steps a period (at Froude 0.17) and 3.9% from Froude 0.25 up, 3.3% and 2.0% at 12, 2.0%
 * and 1.2% at 16. It falls as the square of the step, as straight-line reading does, so the step sets it and not noise
 * in the method. On the tables as baked, 115 points each, the five hulls read within 2.3% of the method from Froude
 * 0.15 (the Delft Sysser 6 at 0.16, where the drag is a few ten-thousandths of the weight) and within 1.4% from 0.25 up
 * (the Sysser 33 at 0.32); the H-boat within 2.1% and 1.3%. At about 0.8 s a point, a ship takes about two minutes.
 */
const WAVE_STEPS_PER_PERIOD = 16
/** The Delft points in hundredths, so each is the double nearest its decimal. */
const WAVE_FIRST = 15
const WAVE_LAST = 75
const WAVE_DELFT_STEP = 5

const waveTableFroude = (): number[] => {
  const froude = [WAVE_FIRST / 100]
  for (let mark = WAVE_FIRST + WAVE_DELFT_STEP; mark <= WAVE_LAST; mark += WAVE_DELFT_STEP) {
    const end = mark / 100
    let fn = froude[froude.length - 1] ?? end
    while (fn < end) {
      const phase = 1 / (fn * fn) - (2 * PI) / WAVE_STEPS_PER_PERIOD
      fn = phase > 0 ? min(end, 1 / sqrt(phase)) : end
      froude.push(fn)
    }
  }
  return froude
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
  flotation: Waterline,
  rigid: MassProperties,
  density: number,
  constants: BakeConstants,
): { readonly table: WaveDragTable; readonly factor: number } => {
  const method = waveDragTable(stations, flotation, constants.gravity, waveTableFroude())
  const factor = (density * method.volume) / rigid.mass
  const table = {
    length: method.length,
    flotation: { z: flotation.z, trim: flotation.trim },
    froude: [...method.froude],
    dragOverWeight: method.dragOverWeight.map((ratio) => ratio * factor),
    src: `${method.src} tool-bake computed it at ${String(method.froude.length)} Froude numbers, from each of 0.15, 0.20, ..., 0.75 to the next in steps of 2 pi / ${String(WAVE_STEPS_PER_PERIOD)} of 1 / Fn^2, so straight lines between them follow the curve's humps; it cut the stations at the design flotation and multiplied the method's ratios by rho V / M = ${String(factor)}: the canoe body's ${String(method.volume)} m^3 there in water of ${String(density)} kg/m^3 over the ${String(rigid.mass)} kg of the design load's rigid mass, its load condition without the weight the rig carries, so each ratio times that mass and g is the method's drag at the design flotation.`,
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
  const massItems = bakeMassItems(authored, shape)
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
  // The weight the rig of the design load's sail sets carries at its rest pose, as the world builds it: no tuning, the
  // scenario's default strips. The cloth's weight is spread over the strips, which places it to within a strip's
  // height and does not change its total; the air density sets only the mass that resists acceleration.
  const carried = rigWeight(
    buildRig(composeRig(authored.rig, sailSets), {
      rows: SettingsSchema.entries.sailStrips.default,
      airDensity: constants.airDensity,
      gravity: constants.gravity,
      mirrorHeight: deckHeight,
    }),
  )
  // The design flotation is the hull law's own rest of the design load, the solve the world starts a ship from.
  const floating = floatingHull(shape, load)
  const water = { waterDensity: density.value, gravity: constants.gravity }
  const flotation = waterlineOf(floating, restAttitude(floating, water, { outside: carried }))
  const afloat = hydrostatics(shape, flotation, density.value)
  const waveDrag = designWaveDrag(stations, flotation, load, density.value, constants)

  return parseShip({
    version: SHIP_VERSION,
    id,
    hull: {
      stations,
      blades,
      designLoad: { loadCondition, sailSets, density },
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
      // At the design flotation, for benchmarks to log: the design load's mass, the rig's share of it, its upright
      // flotation, sinkage z (m) and trim (rad, bow down), and the hull's hydrostatics there.
      figures: {
        designMass: load.mass + carried.mass,
        designRigMass: carried.mass,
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
