import type { AuthoredShip, DressingInput } from '@luovi/core'
import { hull } from '../authored/hull.ts'
import { finishes } from './finishes.ts'
import { fittings } from './fittings.ts'
import { pads } from './pads.ts'
import { purchases, ropes } from './ropes.ts'
import { spars } from './spars.ts'
import { structure } from './structure.ts'
import { wires } from './wires.ts'

// The H-boat's dressing, the entry every dressed ship has: render-ship expands `dressing` at load and the dressing
// check parses it against the baked ship. The hull figures are read from the authored hull, which alone holds them,
// so no figure is typed twice.

/**
 * The centreline profile of the deck and the ends of the hull as the authored table of offsets gives them. The printed
 * centreline deck heights stop short of both ends, so the line runs on to the two authored points where the deck's
 * centreline ends: the top of the transom and the stem head.
 */
const hullFigures = (form: AuthoredShip['hull']['form']): NonNullable<DressingInput['hull']> => {
  if (form.kind !== 'offsets' || form.stem === undefined || form.transom === undefined) return {}
  const { stations, stem, transom } = form
  const metres = form.unit === 'mm' ? 0.001 : 1
  const printed = form.rows.flatMap((row): [number, number][] =>
    row.centrelineDeck === null
      ? []
      : [[(row.station - stations.origin) * stations.spacing * metres, row.centrelineDeck * metres]],
  )
  const head = stem.profile[stem.profile.length - 1]
  return {
    deckCentreline: {
      points: [transom.top, ...printed, ...(head === undefined ? [] : [head])],
      src: `authored/hull.ts: the centreline deck heights of ${form.src.split(',')[0] ?? 'the table of offsets'}, between the transom's top and the stem head`,
    },
    stem: { points: stem.profile, src: `authored/hull.ts: ${stem.src}` },
    transom: { bottom: transom.bottom, top: transom.top, src: `authored/hull.ts: ${transom.src}` },
  }
}

export const dressing: DressingInput = {
  version: 1,
  hull: hullFigures(hull.form),
  finishes,
  structure,
  purchases,
  spars,
  pads,
  fittings,
  wires,
  ropes,
}
