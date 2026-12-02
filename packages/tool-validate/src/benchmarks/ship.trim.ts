// Three of the H-boat class's trim chains on the whole boat at a steady beat in 8 m/s (ticket #55, "Trim test cases"):
// backstay on, traveller down, jib car aft, each pulled alone from the same steady beat at full trim. The class wiki
// (hboat-trim-reference.md on the archive branch claude/project-thread-mqnuze) says what each does to the boat:
//
// - Backstay on flattens the upper main and reduces heeling force "significantly", one of the most important hard
//   weather controls; "result: less heel, better speed" (Takastaagi, Maston trimmaus).
// - Traveller down to leeward "corrects heel and weather helm" (Levanki).
// - Jib car aft tightens the foot and opens the leech; the twist "reduces heel" (Fokka), named among the fresh-wind
//   controls without the weight the wiki gives the backstay.
//
// The wiki gives directions and an order of size, no numbers, so the gates hold directions and the order, and the sizes
// are logged beside the coupled reference run of ADR 0015 (at 9 m/s: backstay 29 to 26 degrees of heel and 7.2 to 4.8
// of helm, traveller 29 to 27 and 7.2 to 5.9, each a little faster; car aft 1.3 degrees more upright).

import { abs, min } from '@luovi/core/math'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { hboatReference } from '@luovi/data'
import {
  DEGREE,
  degrees,
  FRESH,
  knots,
  leeJib,
  MEDIUM,
  onlyShip,
  sail,
  type Sailing,
  setControl,
  settleAndMeasure,
  startSailing,
  trimControls,
  type Trim,
  type Window,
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

/** Each chain: the controls that change from full trim, the rest of the trim as it was. */
const CHAINS: readonly { readonly id: string; readonly trim: Trim }[] = [
  { id: 'backstay', trim: { ...MEDIUM, backstay: FRESH.backstay } },
  { id: 'traveller', trim: { ...MEDIUM, traveller: FRESH.traveller } },
  { id: 'jib-car', trim: { ...MEDIUM, jibCar: FRESH.jibCar, jibSheet: FRESH.jibSheet } },
]

/** The same steady beat resumed from a snapshot, with its helmsman and crew as they were. */
const resumed = (harness: Harness, from: Sailing, snapshot: ReturnType<Harness['snapshot']>): Sailing => {
  harness.resume(snapshot)
  return {
    harness,
    ship: onlyShip(harness),
    tack: from.tack,
    helmsman: { ...from.helmsman },
    crewman: { ...from.crewman },
  }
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
  const base = settleAndMeasure(resumed(harness, beat, snapshot), CHAIN_SETTLE, WINDOW)

  const changes = new Map<string, Change>()
  const details: Record<string, number | string>[] = [
    {
      chain: 'full trim',
      speedKn: knots(base.speed),
      heelDeg: degrees(base.heel),
      weatherHelmDeg: degrees(base.weatherHelm),
    },
  ]
  const lee = leeJib(beat.tack)
  for (const chain of CHAINS) {
    const sailing = resumed(harness, beat, snapshot)
    for (const [control, target] of Object.entries(trimControls(chain.trim, sailing.tack))) {
      setControl(harness, sailing.ship, control, target)
    }
    const pulled = settleAndMeasure(sailing, CHAIN_SETTLE, WINDOW)
    const c = change(base, pulled)
    changes.set(chain.id, c)
    details.push({
      chain: chain.id,
      speedKn: knots(pulled.speed),
      heelDeg: degrees(pulled.heel),
      weatherHelmDeg: degrees(pulled.weatherHelm),
      heelChangeDeg: degrees(c.heel),
      weatherHelmChangeDeg: degrees(c.weatherHelm),
      speedChangeKn: knots(c.speed),
      settled: c.settled ? 'yes' : 'no',
    })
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
      'jib-car.heel': deg('jib-car', (c) => c.heel),
      'jib-car-over-least-of-others':
        abs(deg('jib-car', (c) => c.heel)) /
        min(abs(deg('backstay', (c) => c.heel)), abs(deg('traveller', (c) => c.heel))),
    },
    logs: {
      'base.settled': base.settled ? 'yes' : 'no',
      'jibSheet.lee': lee.sheet,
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
  // Jib car aft: less heel, and less than either main control takes off.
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
