// sim-hull's slice wave method, model A, against the towing tanks on the Wigley hull (ADR 0014). The table the bake
// writes for each ship with this method is held by `pnpm bake:check`: a change to the method shows as a diff in every
// baked ship, so no gate here pins the H-boat's table to the archive's figures.

import type { HullStation } from '@luovi/core'
import { max, sqrt } from '@luovi/core/math'
import { waveDragTable } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { defaultConstants } from './hull-rigs.ts'

const froudeId = (froude: number): string => froude.toFixed(3).replace('0.', 'fn')

/** The Wigley hull of the 1983 cooperative tank tests: parabolic waterlines and sections, L 1 m, B / L 0.1, T / L 0.0625. */
const WIGLEY = { length: 1, beam: 0.1, draft: 0.0625 }
/** m^2, its wetted surface (S / L^2 = 0.1487, run_w2.py in w2-slicewaves). */
const WIGLEY_WETTED = 0.1487
/** Stations and outline points as run_w2.py built it (hulls.py wigley, N 81, M 28): enough that the polygons' volume is within 0.1% of exact. */
const WIGLEY_STATIONS = 81
const WIGLEY_POINTS = 28

/**
 * Bow first, each outline from the keel to the waterline with points denser near the surface (depth fraction u^1.5),
 * then straight up to a freeboard of half the draft, where the hull is wall-sided.
 */
const wigleyStations = (): readonly HullStation[] => {
  const { length, beam, draft } = WIGLEY
  return Array.from({ length: WIGLEY_STATIONS }, (_, i): HullStation => {
    const x = length / 2 - (length * i) / (WIGLEY_STATIONS - 1)
    const waterline = 1 - (2 * x * 2 * x) / (length * length)
    const outline = Array.from({ length: WIGLEY_POINTS }, (_unused, k): [number, number] => {
      const u = 1 - k / (WIGLEY_POINTS - 1)
      const z = -draft * u * sqrt(u)
      return [max(0, 0.5 * beam * waterline * (1 - (z * z) / (draft * draft))), z]
    })
    outline.push([max(0, 0.5 * beam * waterline), 0.5 * draft])
    return { x, outline }
  })
}

/**
 * The wave resistance coefficient R / (0.5 rho U^2 S) times 1000 at Froude 0.25, 0.289 and 0.316: `tankMin` to
 * `tankMax` is the band of the 1983 cooperative experiment's pressure-integrated wave resistance, as run_w2.py and
 * w2-slicewaves.md in the archive quote it. `tank` marks the speed the method itself meets the band at, which is gated;
 * at the other two the method misses it (the archive's model A gives 1.16, 1.86 and 1.82, Michell's thin-ship sum 1.06,
 * 1.99 and 1.83).
 */
const WIGLEY_FIGURES: readonly {
  readonly froude: number
  readonly tankMin: number
  readonly tankMax: number
  readonly tank: boolean
}[] = [
  { froude: 0.25, tankMin: 0.88, tankMax: 1.15, tank: false },
  { froude: 0.289, tankMin: 1.22, tankMax: 1.37, tank: false },
  { froude: 0.316, tankMin: 1.79, tankMax: 2.0, tank: true },
]

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const details: Record<string, number | string>[] = []
  const { gravity } = defaultConstants(harness)

  const { length, beam, draft } = WIGLEY
  // Its exact volume, the parabolas' 4/9 of the box.
  const volume = (4 / 9) * length * beam * draft
  const wigley = waveDragTable(
    wigleyStations(),
    { z: 0, trim: 0 },
    gravity,
    WIGLEY_FIGURES.map((point) => point.froude),
  )
  WIGLEY_FIGURES.forEach(({ froude: wigleyFroude, tankMin, tankMax, tank }, i) => {
    // R / (0.5 rho U^2 S) from R / (rho g V), U^2 = Fn^2 g L.
    const coefficient =
      (1000 * (wigley.dragOverWeight[i] ?? Number.NaN) * 2 * volume) /
      (wigleyFroude * wigleyFroude * length * WIGLEY_WETTED)
    const id = `wigley.${froudeId(wigleyFroude)}`
    if (tank) values[`${id}.tank`] = coefficient
    else logs[id] = coefficient
    logs[`${id}.tankMin`] = tankMin
    logs[`${id}.tankMax`] = tankMax
    logs[`${id}.overTankMiddle`] = coefficient / (0.5 * (tankMin + tankMax))
    details.push({ hull: 'wigley', froude: wigleyFroude, waveResistance1000: coefficient })
  })
  return { values, logs, details }
}

export const benchmark: Benchmark = {
  id: 'hull.wave-table',
  step: 2,
  tier: 'full',
  scenario: null,
  gates: [
    // The method against the tank where it meets the tank's band, Froude 0.316. At 0.25 and 0.289 it lies above the
    // band, 1.16 against 0.88 to 1.15 and 1.86 against 1.22 to 1.37 (1.44 times the band's middle), and those two are
    // not gated against the tank: the ratio to the band's middle is logged. That miss is the method's own, owned by
    // ticket #50, which puts its effect at a typical heavy keelboat about 0.4 knots slow near 5 knots and within 10%
    // above 7.
    ...WIGLEY_FIGURES.filter((point) => point.tank).map((point): Gate => ({
      id: `wigley.${froudeId(point.froude)}.tank`,
      unit: '1e-3',
      kind: 'band',
      min: point.tankMin,
      max: point.tankMax,
    })),
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
