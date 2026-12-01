import { fnv1a32, type HullBlock, type ParsedAuthoredShip, type Provenance } from '@luovi/core'
import { abs } from '@luovi/core/math'
import { hydrostatics } from './hydrostatics.ts'
import { canonical } from './serialise.ts'

// The provenance record's own parts (GLOSSARY: Provenance record, Bake check): the tool's version, the hash of the
// authored input and each printed figure the loft is checked against. No timestamp and no commit, so a re-bake of the
// same source writes the same bytes (ADR 0009).

/** Bumped whenever a change to the bake changes what it writes for the same authored source. */
export const BAKE_VERSION = 'tool-bake 1'

/** FNV-1a 32 over the canonical text of the parsed authored ship, defaults filled. */
export const sourceHash = (authored: ParsedAuthoredShip): number => fnv1a32(canonical(authored))

type Check = Provenance['checks'][number]

/**
 * Each figure the authored source prints, beside the lofted hull's: length overall and greatest beam from the stations,
 * and the displacement of the canoe body and blades floating level at the printed waterline in the printed water.
 */
export const bakeChecks = (
  checks: ParsedAuthoredShip['checks'],
  hull: Pick<HullBlock, 'stations' | 'blades'>,
): Check[] => {
  const { lengthOverall, beam, displacement } = checks
  // Length overall and beam are the stations' own, whatever the waterline.
  const shape = hydrostatics(hull, { z: 0 }, 1)
  return [
    ...(lengthOverall === undefined ? [] : [{ id: 'lengthOverall', ...lengthOverall, lofted: shape.lengthOverall }]),
    ...(beam === undefined ? [] : [{ id: 'beam', ...beam, lofted: shape.beam }]),
    ...(displacement === undefined
      ? []
      : [
          {
            id: 'displacement',
            printed: displacement.printed,
            tolerance: displacement.tolerance,
            lofted: hydrostatics(hull, { z: displacement.waterline }, displacement.density.value).displacement,
          },
        ]),
  ]
}

/** The checks the loft misses by more than their tolerance. */
export const misses = (checks: readonly Check[]): Check[] =>
  checks.filter((check) => !(abs(check.lofted - check.printed.value) <= check.tolerance))
