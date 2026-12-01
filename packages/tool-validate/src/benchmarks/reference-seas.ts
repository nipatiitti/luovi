// What the ocean benchmarks share: the loop that measures each of data's reference seas in turn, and the query grid
// the spec samples them on. The seas themselves are data's one copy (ADR 0010, amendment of 2026-12-01).

import { type ReferenceSea, referenceSeas } from '@luovi/data'
import type { Measurement } from '../harness/types.ts'

export type { ReferenceSea }
export { referenceSeas as REFERENCE_SEAS } from '@luovi/data'

/** The four measured Baltic cases (ADR 0005, 2026-11-15 amendment), shortest waves first, as data lists them. */
export const REFERENCE_SEA_NAMES: readonly ReferenceSea[] = ['archipelago', 'sailingDay', 'gulf', 'storm']

/** Measures every reference sea in turn into one measurement, each sea's ids already prefixed with its name. */
export const measureEachSea = (
  logs: Measurement['logs'],
  measureSea: (name: ReferenceSea, scenario: unknown) => Measurement,
): Measurement => {
  const measurement: Measurement = { values: {}, logs: { ...logs } }
  for (const name of REFERENCE_SEA_NAMES) {
    const sea = measureSea(name, referenceSeas[name])
    Object.assign(measurement.values, sea.values)
    Object.assign(measurement.logs, sea.logs)
  }
  return measurement
}

// The spec's sample: 64 by 64 cell centres over a 2 km square, for one minute of ticks.
const GRID_SIDE = 64
const GRID_SPAN = 2000
export const GRID_TICKS = 3600

/** The grid's cell centres as query points (x, y, z), every one at height `z`. */
export const gridPoints = (z: number): Float64Array => {
  const points = new Float64Array(GRID_SIDE * GRID_SIDE * 3)
  const cell = GRID_SPAN / GRID_SIDE
  for (let iy = 0; iy < GRID_SIDE; iy += 1) {
    for (let ix = 0; ix < GRID_SIDE; ix += 1) {
      const p = 3 * (iy * GRID_SIDE + ix)
      points[p] = -GRID_SPAN / 2 + (ix + 0.5) * cell
      points[p + 1] = -GRID_SPAN / 2 + (iy + 0.5) * cell
      points[p + 2] = z
    }
  }
  return points
}
