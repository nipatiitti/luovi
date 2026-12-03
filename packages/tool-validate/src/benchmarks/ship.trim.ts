// Three of the H-boat class's trim chains on the whole boat at a steady beat in 8 m/s (ticket #55, "Trim test cases"):
// backstay on, traveller down, jib car aft, each pulled alone from the same steady beat at full trim. The class wiki
// (hboat-trim-reference.md on the archive branch claude/project-thread-mqnuze) says what each does to the boat:
//
// - Backstay on flattens the upper main and reduces heeling force "significantly", one of the most important hard
//   weather controls; "result: less heel, better speed" (Takastaagi, Maston trimmaus).
// - Traveller down to leeward "corrects heel and weather helm" (Levanki).
// - Jib car aft tightens the foot and opens the leech; the twist "reduces heel" (Fokka), named among the fresh-wind
//   controls without the weight the wiki gives the backstay. A sailor moves the car at the same pull on the sheet: at
//   the same length the car aft only sheets the jib in. So the car goes from the middle to aft with the sheet eased to
//   the length at which the lee jib sheet pulls as it did (jibCarAft), read from the line tensions in the derived buffer.
//
// The wiki gives directions and an order of size, no numbers, so the gates hold directions and the order, and the sizes
// are logged beside the coupled reference run of ADR 0015 (at 9 m/s: backstay 29 to 26 degrees of heel and 7.2 to 4.8
// of helm, traveller 29 to 27 and 7.2 to 5.9, each a little faster; car aft 1.3 degrees more upright).

import { composeRig } from '@luovi/core'
import { abs, max, min, round } from '@luovi/core/math'
import { hboatReference } from '@luovi/data'
import type { Snapshot, WorldShip } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import {
  DEGREE,
  degrees,
  FRESH,
  hboat,
  knots,
  leeJib,
  MEDIUM,
  resumed,
  sail,
  type Sailing,
  type Sample,
  setControl,
  startSailing,
  trimControls,
  type Trim,
  type Window,
  windowOf,
} from './ships/sailing.ts'

const WIND = 8
/** rad: as the coupled reference run and ticket #55's pass mark sailed her. */
const ANGLE = 45 * DEGREE
/**
 * The class's light crew of 210 kg as a righting moment, as in ship.close-hauled and the coupled reference run: with the
 * rating's 300 kg she stands so upright in 8 m/s that the chains have little heel to take off.
 */
const CREW_REACH = 210 / hboatReference.ratingConditions.crew.value
/** s: a steady beat from the start, as ship.close-hauled finds it settled. */
const SETTLE = 40
/** s: one control pulled settles within 20 s in the time histories (the backstay's tackle runs at 5 cm a second). */
const CHAIN_SETTLE = 30
const WINDOW = 30

/** The main's chains: the controls that change from full trim, the rest of the trim as it was. */
const CHAINS: readonly { readonly id: string; readonly trim: Trim }[] = [
  { id: 'backstay', trim: { ...MEDIUM, backstay: FRESH.backstay } },
  { id: 'traveller', trim: { ...MEDIUM, traveller: FRESH.traveller } },
]

const rig = composeRig(hboat.rig, ['jib'])
/** Her rig's line ids with the jib bent on, in the order the derived buffer gives their tensions. */
const lineIds = rig.lines.map((line) => line.id)
const jibSheet = rig.controls.find((control) => control.id === 'jibSheetPort')
if (jibSheet === undefined) throw new Error('the H-boat has no jib sheet')
const sheetRange = jibSheet

/** N: a line's tension after the last tick, from the derived buffer. */
const tension = (harness: Harness, ship: WorldShip, line: string): number => {
  const index = lineIds.indexOf(line)
  if (index < 0) throw new Error(`the H-boat's rig has no line ${line}`)
  return harness.derived[ship.regions.derived.lineTensions.offset + index] ?? Number.NaN
}

/** A window and the lee jib sheet's mean tension over it, N. */
interface Pulled {
  readonly window: Window
  readonly sheetTension: number
}

/** Sails a trim from the steady beat for CHAIN_SETTLE s and measures it over WINDOW s. */
const sailTrim = (from: Sailing, snapshot: Snapshot, trim: Trim): Pulled => {
  const sailing = resumed(from, snapshot)
  const { harness, ship, tack } = sailing
  for (const [control, target] of Object.entries(trimControls(trim, tack))) setControl(harness, ship, control, target)
  sail(sailing, CHAIN_SETTLE)
  const samples: Sample[] = []
  let pull = 0
  sail(sailing, WINDOW, (s) => {
    samples.push(s)
    pull += tension(harness, ship, leeJib(tack).sheet)
  })
  return { window: windowOf(samples), sheetTension: pull / samples.length }
}

/**
 * Relative: the car aft's sheet tension within 1% of the middle's, a fifth of the 5% at which the rig tunnel calls two
 * pulls equal (rig.hboat, jib-sheet-pull-car-aft). The search stops there or after SHEET_STEPS lengths.
 */
const SAME_PULL = 0.01
const SHEET_STEPS = 6

interface CarAft {
  readonly trim: Trim
  readonly pulled: Pulled
  /** Every length sailed, m, with what it pulled. */
  readonly steps: readonly (readonly [number, Pulled])[]
}

/**
 * The jib car aft at the middle's pull on the lee jib sheet: the sheet's length found by the secant method on its
 * tension, from the middle's length and the 0.25 m at which rig.hboat's tunnel pulls the car aft (FRESH), each length
 * sailed from the same steady beat. The closest pull sailed is kept.
 */
const jibCarAft = (from: Sailing, snapshot: Snapshot, base: Pulled): CarAft => {
  const at = (length: number): Trim => ({ ...MEDIUM, jibCar: FRESH.jibCar, jibSheet: length })
  const steps: [number, Pulled][] = []
  const pullAt = (length: number): number => {
    const pulled = sailTrim(from, snapshot, at(length))
    steps.push([length, pulled])
    return pulled.sheetTension
  }
  let [a, b] = [MEDIUM.jibSheet, FRESH.jibSheet]
  let [ta, tb] = [pullAt(a), pullAt(b)]
  while (steps.length < SHEET_STEPS && abs(tb / base.sheetTension - 1) > SAME_PULL) {
    const next = max(sheetRange.min, min(sheetRange.max, b + ((base.sheetTension - tb) * (b - a)) / (tb - ta)))
    a = b
    ta = tb
    b = next
    tb = pullAt(b)
  }
  const miss = (step: readonly [number, Pulled]): number => abs(step[1].sheetTension - base.sheetTension)
  let closest = steps[0]
  for (const step of steps) if (closest === undefined || miss(step) < miss(closest)) closest = step
  if (closest === undefined) throw new Error('the jib sheet was never sailed')
  return { trim: at(closest[0]), pulled: closest[1], steps }
}

interface Change {
  readonly heel: number
  readonly weatherHelm: number
  readonly speed: number
  readonly settled: boolean
}

const change = (base: Window, pulled: Window): Change => ({
  heel: pulled.heel - base.heel,
  weatherHelm: pulled.weatherHelm - base.weatherHelm,
  speed: pulled.speed - base.speed,
  settled: base.settled && pulled.settled,
})

const millimetres = (length: number): number => round(length * 1000) / 1000

/** A row of the table: the chain, the jib's car and sheet, and the boat. */
const detail = (chain: string, trim: Trim, pulled: Pulled, base: Window): Record<string, number | string> => {
  const c = change(base, pulled.window)
  return {
    chain,
    jibCarFromAft: trim.jibCar,
    jibSheetM: millimetres(trim.jibSheet),
    jibSheetTensionN: round(pulled.sheetTension),
    speedKn: knots(pulled.window.speed),
    heelDeg: degrees(pulled.window.heel),
    weatherHelmDeg: degrees(pulled.window.weatherHelm),
    heelChangeDeg: degrees(c.heel),
    weatherHelmChangeDeg: degrees(c.weatherHelm),
    speedChangeKn: knots(c.speed),
    settled: c.settled ? 'yes' : 'no',
  }
}

const measure = (harness: Harness): Measurement => {
  const beat = startSailing(harness, {
    wind: WIND,
    angle: ANGLE,
    tack: 'port',
    trim: MEDIUM,
    sailSets: ['jib'],
    startSpeed: 2.5,
    crewReach: CREW_REACH,
  })
  sail(beat, SETTLE)
  const snapshot = harness.snapshot()
  const base = sailTrim(beat, snapshot, MEDIUM)

  const changes = new Map<string, Change>()
  const details: Record<string, number | string>[] = [detail('full trim', MEDIUM, base, base.window)]
  for (const chain of CHAINS) {
    const pulled = sailTrim(beat, snapshot, chain.trim)
    changes.set(chain.id, change(base.window, pulled.window))
    details.push(detail(chain.id, chain.trim, pulled, base.window))
  }
  const aft = jibCarAft(beat, snapshot, base)
  changes.set('jib-car', change(base.window, aft.pulled.window))
  for (const [length, pulled] of aft.steps) {
    details.push(
      detail(
        length === aft.trim.jibSheet ? 'jib-car' : 'jib-car tried',
        { ...aft.trim, jibSheet: length },
        pulled,
        base.window,
      ),
    )
  }

  const of = (id: string): Change => {
    const c = changes.get(id)
    if (c === undefined) throw new Error(`no chain ${id}`)
    return c
  }
  /** A change in degrees, failed when either window is unsteady. */
  const deg = (id: string, read: (c: Change) => number): number => (of(id).settled ? read(of(id)) / DEGREE : Number.NaN)
  const knotsOf = (id: string): number => (of(id).settled ? knots(of(id).speed) : Number.NaN)
  return {
    values: {
      'backstay.heel': deg('backstay', (c) => c.heel),
      'backstay.helm': deg('backstay', (c) => c.weatherHelm),
      'backstay.speed': knotsOf('backstay'),
      'traveller.heel': deg('traveller', (c) => c.heel),
      'traveller.helm': deg('traveller', (c) => c.weatherHelm),
      'jib-car.pull': aft.pulled.sheetTension / base.sheetTension,
      'jib-car.heel': deg('jib-car', (c) => c.heel),
      'jib-car-over-least-of-others':
        abs(deg('jib-car', (c) => c.heel)) /
        min(abs(deg('backstay', (c) => c.heel)), abs(deg('traveller', (c) => c.heel))),
    },
    logs: {
      'base.settled': base.window.settled ? 'yes' : 'no',
      'jibSheet.lee': leeJib(beat.tack).sheet,
      'jib-car.middle.sheetM': MEDIUM.jibSheet,
      'jib-car.middle.tensionN': round(base.sheetTension),
      'jib-car.aft.sheetM': millimetres(aft.trim.jibSheet),
      'jib-car.aft.tensionN': round(aft.pulled.sheetTension),
      'jib-car.helmChangeDeg': degrees(of('jib-car').weatherHelm),
      'jib-car.speedChangeKn': knots(of('jib-car').speed),
    },
    details,
  }
}

const gates: readonly Gate[] = [
  // Backstay on: less heel, less weather helm with it, and no slower ("less heel, better speed"). A tenth of a knot
  // slower is inside what a sailor reads off a log and is allowed.
  { id: 'backstay.heel', unit: 'deg', kind: 'band', min: -90, max: 0 },
  { id: 'backstay.helm', unit: 'deg', kind: 'band', min: -30, max: 0 },
  { id: 'backstay.speed', unit: 'kn', kind: 'band', min: -0.1, max: 5 },
  // Traveller down: less heel and less weather helm.
  { id: 'traveller.heel', unit: 'deg', kind: 'band', min: -90, max: 0 },
  { id: 'traveller.helm', unit: 'deg', kind: 'band', min: -30, max: 0 },
  // Jib car aft at the same pull on the sheet, within the 5% at which the rig tunnel calls two pulls equal: less heel,
  // and less than either main control takes off.
  { id: 'jib-car.pull', unit: '1', kind: 'relative', target: 1, tolerance: 0.05 },
  { id: 'jib-car.heel', unit: 'deg', kind: 'band', min: -90, max: 0 },
  { id: 'jib-car-over-least-of-others', unit: '1', kind: 'band', min: 0, max: 1 },
]

export const benchmark: Benchmark = {
  id: 'ship.trim',
  step: 3,
  tier: 'full',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
