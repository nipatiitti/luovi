// The whole H-boat stepped by the world on the sailing day (ADR 0002, ADR 0003, ADR 0016): hull, rig and controls in
// one state buffer, driven for twelve seconds by a short script of control inputs and one wind edit. The state hash at
// the end has no committed value; under --engines it passes when Node and every browser engine that ran it agree, and
// it is the one whole-simulation comparison of the engines: lint keeps every engine-dependent operation out of the
// simulation and the golden vectors hold core's math, so this run only watches for a hole in that list. A world
// resumed from a snapshot taken on the way, and a second load of the same scenario run through the same script, must
// end on the same bits, and a control must slew across its range at exactly its cited rate. How she sails is logged,
// not judged here.

import { type ShipDefinition, TICKS_PER_SECOND } from '@luovi/core'
import { abs, atan2, max, PI, sqrt } from '@luovi/core/math'
import { referenceSeas, ships } from '@luovi/data'
import { type Input, readControl, readShipBody, type WorldShip } from '@luovi/sim-world'
import type { Benchmark, Harness, Measurement } from '../harness/types.ts'

const DEGREE = PI / 180
const KNOT = 1852 / 3600
const hboat: ShipDefinition = ships.hboat
const SECONDS = 12
/** s: where the snapshot is taken, past the script's helm and wind inputs and before its last sheet. */
const SNAPSHOT = 8

const crew = hboat.controls.find((control) => control.kind === 'mass')
if (crew === undefined) throw new Error('the H-boat has no crew control')

/**
 * The sailing day's 7 m/s blows toward the east, so heading 135 degrees counter-clockwise from east she has the wind 45
 * degrees on her port bow: close-hauled on port tack, started at 2.5 m/s with the leeward jib sheet and the main
 * sheeted as the rig benchmark sheets her close-hauled. A boat started at rest that close to the wind falls off it
 * before her keel can bite.
 */
const scenario = {
  ...referenceSeas.sailingDay,
  ships: [
    {
      definition: hboat.id,
      loadCondition: 'sailing',
      tuning: 'northMedium',
      sailSets: ['jib'],
      pose: { x: 0, y: 0, yaw: 135 * DEGREE },
      velocity: { linear: [2.5, 0, 0], angular: [0, 0, 0] },
      controls: { jibSheetStarboard: 0.2, mainsheet: 0.93 },
    },
  ],
}

/** An input of the script without its tick, which the driver stamps; at `second` s into the run. */
interface Cue {
  readonly second: number
  readonly input: Input
}

const control = (second: number, id: string, target: number): Cue => ({
  second,
  input: { kind: 'control', ship: hboat.id, control: id, target },
})

/**
 * The script: the crew to the windward rail; the wind turns 10 degrees and frees her; she bears away on the helm for
 * two seconds and comes back; the main is eased.
 */
const CRUISE: readonly Cue[] = [
  control(1, crew.id, crew.min),
  { second: 3, input: { kind: 'environment', block: 'wind', value: { vector10m: [6.894, 1.216] } } },
  control(5, 'helm', -0.15),
  control(7, 'helm', 0),
  control(9, 'mainsheet', 1.2),
]

const ticksOf = (seconds: number): number => seconds * TICKS_PER_SECOND
const CREW_TICK = ticksOf(1)

/** What the driver saw of the run. */
interface Trace {
  /** Ticks the crew took from its input's tick to its target. */
  crewTicks: number
  largestHeel: number
}

/** Drives the loaded world from tick `from` to `to`: each cue is applied for the tick it names, then the world steps. */
const drive = (harness: Harness, ship: WorldShip, from: number, to: number, trace?: Trace): void => {
  for (let tick = from; tick < to; tick += 1) {
    for (const cue of CRUISE) {
      if (ticksOf(cue.second) === tick + 1) harness.applyInput({ ...cue.input, tick: tick + 1 })
    }
    harness.step(1)
    if (!harness.state.every(Number.isFinite)) {
      throw new Error(`the state stopped being finite at tick ${String(harness.tick)}`)
    }
    if (trace === undefined) continue
    const { target, current } = readControl(harness.state, ship, crew.id)
    if (trace.crewTicks < 0 && harness.tick > CREW_TICK && current === target)
      trace.crewTicks = harness.tick - CREW_TICK
    trace.largestHeel = max(trace.largestHeel, abs(readShipBody(harness.state, ship).roll))
  }
}

const onlyShip = (harness: Harness): WorldShip => {
  const ship = harness.ships[0]
  if (ship === undefined) throw new Error('the scenario loaded no ship')
  return ship
}

/** Words that differ between two state buffers, bit for bit; every word when their lengths differ. */
const differing = (a: Float64Array, b: Float64Array): number => {
  if (a.length !== b.length) return max(a.length, b.length)
  let count = 0
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) count += 1
  return count
}

const measure = (harness: Harness): Measurement => {
  const end = ticksOf(SECONDS)
  const half = ticksOf(SNAPSHOT)
  const ship = onlyShip(harness)
  const startHash = harness.hash()
  const trace: Trace = { crewTicks: -1, largestHeel: 0 }
  const before = harness.timing
  drive(harness, ship, 0, half, trace)
  const snapshot = harness.snapshot()
  drive(harness, ship, half, end, trace)
  const after = harness.timing
  const whole = Float64Array.from(harness.state)
  const body = readShipBody(whole, ship)
  const hash = harness.hash()
  const applied = harness.inputs.length

  harness.load(scenario)
  const reloadStartHash = harness.hash()
  drive(harness, onlyShip(harness), 0, end)
  const reloaded = differing(harness.state, whole)

  harness.resume(snapshot)
  drive(harness, onlyShip(harness), half, end)
  const resumed = differing(harness.state, whole)

  const ticks = after.ticks - before.ticks
  const speed = sqrt(body.velocity[0] * body.velocity[0] + body.velocity[1] * body.velocity[1])
  return {
    values: {
      hash,
      resumed,
      reloaded,
      reloadStart: reloadStartHash === startHash ? 0 : 1,
      crewTicks: trace.crewTicks,
    },
    logs: {
      'end.speedKnots': speed / KNOT,
      'end.leewayDegrees': atan2(body.velocity[1], body.velocity[0]) / DEGREE,
      'end.heelDegrees': body.roll / DEGREE,
      'end.pitchDegrees': body.pitch / DEGREE,
      'end.headingDegrees': body.yaw / DEGREE,
      headingChangeDegrees: (body.yaw - 135 * DEGREE) / DEGREE,
      largestHeelDegrees: trace.largestHeel / DEGREE,
      'end.east': body.centreOfGravity[0],
      'end.north': body.centreOfGravity[1],
      'end.mainsheet': readControl(whole, ship, 'mainsheet').current,
      startHash,
      appliedInputs: applied,
      'tick.wallMs': (after.stepMs - before.stepMs) / ticks,
    },
  }
}

export const benchmark: Benchmark = {
  id: 'ship.engine',
  step: 3,
  tier: 'quick',
  engines: true,
  scenario,
  gates: [
    { id: 'hash', unit: 'u32', kind: 'exact' },
    // Words of the state buffer that differ at the end between the uninterrupted run and the world resumed from its
    // snapshot at 8 s, and the world loaded a second time and driven through the same script (ADR 0003).
    { id: 'resumed', unit: 'words', kind: 'exact', target: 0 },
    { id: 'reloaded', unit: 'words', kind: 'exact', target: 0 },
    // The second load's state hash at tick 0 against the first's: 0 when they agree.
    { id: 'reloadStart', unit: '1', kind: 'exact', target: 0 },
    // The crew from the middle to the windward rail, half its range at its cited 0.5 a second: exactly a second.
    {
      id: 'crewTicks',
      unit: 'ticks',
      kind: 'exact',
      target: ((crew.rest - crew.min) / crew.rate.value) * TICKS_PER_SECOND,
    },
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
