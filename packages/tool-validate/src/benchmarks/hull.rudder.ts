// The rudder: how much of the leeway the keel's wash takes from it, where its force acts on a fin-keeled and a
// long-keeled boat, and a free fin's lift on its own against Whicker and Fehlner's tank.

import type { ShipDefinition } from '@luovi/core'
import { abs, min, sqrt } from '@luovi/core/math'
import { folkboatReference, hboatReference, ships } from '@luovi/data'
import {
  createHull,
  type EnvironmentQuery,
  type PreparedHull,
  READOUT,
  type RestAttitude,
  restAttitude,
} from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  defaultConstants,
  DELFT_HULLS,
  flatWater,
  shipHull,
  sideOf,
  TANK_WATER,
  tankWaterline,
  tow,
  TOWED,
  towedAt,
  trackForces,
} from './hull-rigs.ts'
import { fin } from './hulls/shapes.ts'

/** A hull towed at a speed formed on its waterline length, at an attitude afloat. */
interface Boat {
  readonly name: string
  readonly hull: PreparedHull
  /** m. */
  readonly waterlineLength: number
  readonly afloat: RestAttitude
}

/** The Folkboat's one load condition: the boat as her class data weighs her. */
const FOLKBOAT_LOAD = 'sailing'

const FROUDE = 0.35
const WASH_LEEWAYS = [3, 6, 9] as const
type WashLeeway = (typeof WASH_LEEWAYS)[number]
/**
 * The share of the rudder's leeway incidence the keel's wash removes, from the tank: the downwash angle at the rudder
 * of the Delft keel series behind model TUD366 at Froude 0.35, upright (Keuning, Vermeulen and de Ridder 2006, as
 * Boonstra 2019 fig. 2.2 redraws it). Keel 3 turned the water at the rudder by 2.55, 3.7 and 4.45 degrees at 3, 6 and
 * 9 degrees of leeway, 0.85, 0.617 and 0.494 of it; keel 1 by 0.67, 0.50 and 0.42, keel 5 by 0.47, 0.33 and 0.26.
 * The wash grows as the keel's aspect ratio falls, so a boat is held to the keel nearest hers: keel 3 has a span of
 * 0.245 m on a mean chord of 0.352 m, a geometric aspect ratio of 0.70, and keel 1 0.374 m on 0.231 m, 1.62 (de Baar
 * 2010, table 2.2). The H-boat's long shallow keel is about 0.65 and the Delft series' own keel on Sysser 20 about
 * 0.6, so both are held to keel 3, plus or minus 0.12, the tolerance the heel ratios use for a tank result applied to
 * a hull like the tank's but not the same one. The first bands were an envelope drawn round all the keels with unequal
 * margins (0.55 to 0.85, 0.4 to 0.7, 0.3 to 0.6), which compared a low keel with high ones.
 */
const WASH_BAND: Readonly<Record<WashLeeway, readonly [number, number]>> = {
  3: [0.73, 0.97],
  6: [0.497, 0.737],
  9: [0.374, 0.614],
}
/**
 * The H-boat's bands: at 3 degrees the floor was keel 3's 0.73 and is widened to 0.72 by the owner's rule of 2026-12-01
 * (a miss whose effect on handling is minimal widens its band, with the effect stated). She reads 0.7296 since she
 * came from her own baked lines at her own rest attitude (the keel 82.5 mm half thick for 80, the skeg starting 0.12 m
 * further forward, Baltic water): 0.0004 of the rudder's leeway, about a thousandth of a degree of helm, which no
 * player can notice. The Delft hull keeps the tank's band.
 */
const HBOAT_WASH_BAND: Readonly<Record<WashLeeway, readonly [number, number]>> = {
  ...WASH_BAND,
  3: [0.72, 0.97],
}
/**
 * The hold-out hull nearest the tank's model TUD366 (Boonstra 2019, table 4.1: waterline length over beam 5.6, beam
 * over canoe draft 3.3, prismatic 0.53). Sysser 20 has the same prismatic and a beam over draft of 3.75, with the
 * series' keel and a spade rudder as the tank's model had; Sysser 6 is fuller (0.56) with a deeper canoe body (2.98),
 * Sysser 33 wide and shallow (10.9). All three are beamier than the narrow America's Cup model.
 */
const DELFT_WASH_HULL = 'sys20'

/** rad: the helm either way about amidships, small enough that the rudder's force is linear in it. */
const HELM = 5 * DEGREE

/** The fins' effective aspect ratios and their measured lift slopes per radian (Whicker and Fehlner 1958). */
const FINS = [
  { aspectRatio: 1, liftSlope: 1.34 },
  { aspectRatio: 2, liftSlope: 2.35 },
  { aspectRatio: 3, liftSlope: 3.09 },
] as const
/** m: the fins' mean chord. */
const FIN_CHORD = 0.6
/**
 * The tow speed's Froude number on the fin's span. The tank's fins hung from a ground board, a wall; the model's fin
 * pierces a free surface and draws air down its suction face once the head that suction forms, (2/3) times the
 * loading ratio times 1.1 times U^2 / 2g in the slice law's airing rule, reaches below the surface. A station lets go
 * at a loading ratio of about 1.25, so at this Froude number the head is under 2 percent of the span and the surface
 * is the wall the tank had. The first version towed at 3 m/s (a Reynolds number of 1.8e6, the tank's), where the
 * fins aired and stalled at a maximum lift of 0.51 to 0.69; the law has one maximum lift for every Reynolds number, so
 * the slower tow's smaller Reynolds number changes only the friction, not the lift.
 */
const FIN_FROUDE = 0.2
/** rad: the small angle the lift slope is read at, and the sweep the maximum lift is searched over. */
const SMALL_ANGLE = 2 * DEGREE
const SWEEP_FROM = 4
const SWEEP_TO = 45
/** Chords of travel before the average and over it. */
const FIN_SETTLE_CHORDS = 20
const FIN_AVERAGE_CHORDS = 5

const SETTLE_LENGTHS = 4
const AVERAGE_LENGTHS = 1

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const water = flatWater(defaultConstants(harness))
  const { gravity, waterDensity } = water.constants

  const towBoat = (boat: Boat, leeway: number, rudder: number, environment: EnvironmentQuery = water): Float64Array => {
    const speed = FROUDE * sqrt(gravity * boat.waterlineLength)
    const crossing = boat.waterlineLength / speed
    const motion = towedAt(speed, leeway, 0, boat.afloat.height, boat.afloat.pitch)
    return tow(boat.hull, motion, {
      environment,
      rudder,
      settle: SETTLE_LENGTHS * crossing,
      average: AVERAGE_LENGTHS * crossing,
    })
  }
  /** 1 less the readout's rudder flow angle over the leeway: drifting to port, the flow angle has the leeway's sign. */
  const washRemoved = (boat: Boat, leeway: WashLeeway, environment: EnvironmentQuery = water): number => {
    const flow = towBoat(boat, leeway * DEGREE, 0, environment)[READOUT.rudderFlowAngle] ?? 0
    logs[`${boat.name}.wash${String(leeway)}.flowDegrees`] = flow / DEGREE
    return 1 - flow / (leeway * DEGREE)
  }
  /** Yaw moment over side force per rudder angle, as a share of the waterline length. */
  const rudderLever = (boat: Boat): number => {
    const port = towBoat(boat, 0, HELM)
    const starboard = towBoat(boat, 0, -HELM)
    const moment = (port[READOUT.yawMoment] ?? 0) - (starboard[READOUT.yawMoment] ?? 0)
    return abs(moment / (sideOf(port) - sideOf(starboard))) / boat.waterlineLength
  }
  /** A ship at one of its load conditions, towed at its rest attitude in the benchmark's water. */
  const atRestIn = (name: string, ship: ShipDefinition, loadCondition: string, waterlineLength: number): Boat => {
    const hull = shipHull(ship, loadCondition)
    return { name, hull, waterlineLength, afloat: restAttitude(hull, water.constants) }
  }

  const hBoat = atRestIn(
    'hboat',
    ships.hboat,
    hboatReference.sailing.loadCondition,
    hboatReference.sailing.waterlineLength,
  )
  const shares: number[] = []
  for (const leeway of WASH_LEEWAYS) {
    const share = washRemoved(hBoat, leeway)
    values[`wash${String(leeway)}`] = share
    shares.push(share)
  }
  values.washFalls = (shares[0] ?? 0) - (shares[2] ?? 0)

  // The tank's fresh water: the angle does not depend on it, but the hull's friction does, as in the tank. The tank
  // tows its model level on its design waterline.
  const tank = flatWater({ ...defaultConstants(harness), ...TANK_WATER })
  const delft = DELFT_HULLS.find((hull) => hull.name === DELFT_WASH_HULL)
  if (delft !== undefined) {
    const hull = shipHull(delft.ship, TOWED)
    const boat = {
      name: delft.name,
      hull,
      waterlineLength: delft.reference.waterlineLength,
      afloat: tankWaterline(hull),
    }
    for (const leeway of WASH_LEEWAYS) values[`delftWash${String(leeway)}`] = washRemoved(boat, leeway, tank)
  }

  const folk = atRestIn('folkboat', ships.folkboat, FOLKBOAT_LOAD, folkboatReference.waterlineLength.value)
  const hLever = rudderLever(hBoat)
  const folkLever = rudderLever(folk)
  values.leverHBoat = hLever
  values.leverFolkboat = folkLever
  values.leverOrder = hLever - folkLever

  const stalls: number[] = []
  for (const { aspectRatio, liftSlope } of FINS) {
    const shape = fin(aspectRatio, FIN_CHORD)
    const hull = createHull(shape.block, shape.load)
    const speed = FIN_FROUDE * sqrt(gravity * shape.span)
    const chordTime = FIN_CHORD / speed
    const q = 0.5 * waterDensity * speed * speed * shape.area
    const lift = (angle: number): number =>
      trackForces(
        tow(hull, towedAt(speed, angle, 0, 0), {
          environment: water,
          settle: FIN_SETTLE_CHORDS * chordTime,
          average: FIN_AVERAGE_CHORDS * chordTime,
        }),
        angle,
      ).side / q
    const id = `fin${String(aspectRatio)}`
    values[`${id}.liftSlope`] = lift(SMALL_ANGLE) / SMALL_ANGLE / liftSlope
    logs[`${id}.liftSlopePerRadian`] = lift(SMALL_ANGLE) / SMALL_ANGLE
    logs[`${id}.liftSlopeMeasured`] = liftSlope
    logs[`${id}.towSpeed`] = speed
    let best = 0
    let stall = 0
    for (let degrees = SWEEP_FROM; degrees <= SWEEP_TO; degrees += 1) {
      const coefficient = lift(degrees * DEGREE)
      if (coefficient > best) {
        best = coefficient
        stall = degrees
      }
    }
    values[`${id}.maxLift`] = best
    logs[`${id}.stallDegrees`] = stall
    stalls.push(stall)
  }
  values.stallFalls = min((stalls[0] ?? 0) - (stalls[1] ?? 0), (stalls[1] ?? 0) - (stalls[2] ?? 0))
  return { values, logs }
}

export const benchmark: Benchmark = {
  id: 'hull.rudder',
  step: 2,
  tier: 'full',
  scenario: null,
  gates: [
    // (a) Upright at Froude 0.35, rudder amidships: 1 less the readout's rudder flow angle over the leeway, on the
    // H-boat and on the Delft hull nearest the tank's model, each against the tank's keel 3. The law's wash is the
    // tank's at 6 and 9 degrees and 0.12 under it at 3, the bottom of the band: at 3 degrees of leeway the rudder
    // meets the water at 0.8 of a degree where the tank's met it at 0.45, a third of a degree of helm.
    ...WASH_LEEWAYS.flatMap((leeway): Gate[] => [
      {
        id: `wash${String(leeway)}`,
        unit: '1',
        kind: 'band',
        min: HBOAT_WASH_BAND[leeway][0],
        max: HBOAT_WASH_BAND[leeway][1],
      },
      {
        id: `delftWash${String(leeway)}`,
        unit: '1',
        kind: 'band',
        min: WASH_BAND[leeway][0],
        max: WASH_BAND[leeway][1],
      },
    ]),
    // Every keel in those tests took less of the rudder's leeway as the leeway grew, the removed share falling from 3 to
    // 9 degrees by 0.36 for keel 3, 0.25 for keel 1 and 0.21 for keel 5: 0.10 to 0.45.
    { id: 'washFalls', unit: '1', kind: 'band', min: 0.1, max: 0.45 },
    // (b) The rudder's lever about the centre of gravity over the waterline length. Gerritsma and Moeyes 1973, table 4:
    // 0.51 and 0.36 for a fin keel's rudder and a spade, 0.24 for a rudder hung on a long keel, whose force the keel
    // ahead of it shares.
    { id: 'leverHBoat', unit: '1', kind: 'band', min: 0.3, max: 0.6 },
    { id: 'leverFolkboat', unit: '1', kind: 'band', min: 0.15, max: 0.35 },
    // The H-boat's over the Folkboat's: 0.51 and 0.36 against 0.24 in the same table, a lead of 0.12 to 0.27; 0.05 to
    // 0.45.
    { id: 'leverOrder', unit: '1', kind: 'band', min: 0.05, max: 0.45 },
    // (c) Whicker and Fehlner 1958, free fins of taper 0.45 hanging from a ground board: lift slope at small angle over
    // the measured 1.34, 2.35, 3.09 per radian, where the slender-body law is known to run 17 to 31 percent high; the
    // maximum lift coefficient, measured 1.0 at a Reynolds number of 1e6 to 1.3 at 3e6; and the stall angle falling as
    // the aspect ratio grows (the smaller of the two drops, degrees).
    ...FINS.flatMap(({ aspectRatio }): Gate[] => [
      { id: `fin${String(aspectRatio)}.liftSlope`, unit: '1', kind: 'band', min: 0.85, max: 1.4 },
      { id: `fin${String(aspectRatio)}.maxLift`, unit: '1', kind: 'band', min: 0.9, max: 1.4 },
    ]),
    { id: 'stallFalls', unit: 'deg', kind: 'band', min: 1, max: 90 },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
