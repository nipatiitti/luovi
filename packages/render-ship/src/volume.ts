import type { ShipDefinition } from '@luovi/core'
import type { RenderShipSettings } from './settings.ts'

type HullBlock = ShipDefinition['hull']
type Station = HullBlock['stations'][number]

// A hull as the space she keeps the sea out of: her half-breadth over her length and depth, read from the stations her
// skin is drawn from. Whatever draws the sea takes it as plain numbers and leaves the water out where a point lies
// within it, so that an open cockpit shows no sea on its sole when she heels.

/** The table: `columns` samples from the first of `x` to the last, `rows` from the first of `z`, row by row. */
export interface HullVolume {
  readonly columns: number
  readonly rows: number
  /** m, body x of the first and last column. */
  readonly x: readonly [number, number]
  /** m, body z of the first and last row. */
  readonly z: readonly [number, number]
  /** m, her half-breadth at each sample, 0 where she has no section there. */
  readonly halfBreadths: Float32Array
}

/** A station's half-breadth at body z: the widest its outline is at that height, 0 below its keel and above its sheer. */
const halfBreadthAt = (station: Station, z: number): number => {
  let widest = 0
  for (let i = 0; i + 1 < station.outline.length; i += 1) {
    const [y0, z0] = station.outline[i] ?? [0, 0]
    const [y1, z1] = station.outline[i + 1] ?? [0, 0]
    if (z < Math.min(z0, z1) || z > Math.max(z0, z1)) continue
    const along = z1 === z0 ? 1 : (z - z0) / (z1 - z0)
    widest = Math.max(widest, y0 + along * (y1 - y0), z1 === z0 ? Math.max(y0, y1) : 0)
  }
  return widest
}

export const hullVolume = (hull: HullBlock, settings: RenderShipSettings): HullVolume => {
  const { columns, rows, margin } = settings.volume
  const stations = [...hull.stations].sort((a, b) => a.x - b.x)
  const heights = stations.flatMap((station) => station.outline.map(([, z]) => z))
  const x: [number, number] = [stations[0]?.x ?? 0, stations[stations.length - 1]?.x ?? 0]
  const z: [number, number] = [Math.min(...heights), Math.max(...heights)]
  const halfBreadths = new Float32Array(columns * rows)
  for (let column = 0; column < columns; column += 1) {
    const at = x[0] + ((x[1] - x[0]) * column) / (columns - 1)
    // The last column's place can round to just past the last station, which then has no station at or beyond it:
    // it lies between the last two all the same.
    const found = stations.findIndex((station) => station.x >= at)
    const after = found < 0 ? stations.length - 1 : Math.max(1, found)
    const a = stations[after - 1]
    const b = stations[after]
    if (a === undefined || b === undefined) continue
    const along = b.x === a.x ? 0 : (at - a.x) / (b.x - a.x)
    for (let row = 0; row < rows; row += 1) {
      const height = z[0] + ((z[1] - z[0]) * row) / (rows - 1)
      const between = (1 - along) * halfBreadthAt(a, height) + along * halfBreadthAt(b, height)
      halfBreadths[row * columns + column] = Math.max(0, between - margin)
    }
  }
  return { columns, rows, x, z, halfBreadths }
}
