import { canonicalHash, type HullBlock, type ParsedAuthoredShip, type Provenance } from '@luovi/core'
import { abs } from '@luovi/core/math'
import { hydrostatics } from './hydrostatics.ts'

// The provenance record's own parts (GLOSSARY: Provenance record, Bake check): the tool's version, the hash of the
// authored input and each printed figure the loft is checked against. No timestamp and no commit, so a re-bake of the
// same source writes the same bytes (ADR 0009).

/** Bumped whenever a change to the bake changes what it writes for the same authored source. */
export const BAKE_VERSION = 'tool-bake 1'

/** FNV-1a 32 over the canonical text of the parsed authored ship, defaults filled. */
export const sourceHash = (authored: ParsedAuthoredShip): number => canonicalHash(authored)

type Check = Provenance['checks'][number]
type Afloat = NonNullable<ParsedAuthoredShip['checks']['afloat']>

/**
 * Each figure the authored source prints, beside the lofted hull's: length overall and greatest beam from the stations,
 * the displacement of the canoe body and blades floating level at the printed waterline in the printed water, and the
 * particulars of the hull floating level at the waterline they are printed at.
 */
export const bakeChecks = (
  checks: ParsedAuthoredShip['checks'],
  hull: Pick<HullBlock, 'stations' | 'blades'>,
): Check[] => {
  const { lengthOverall, beam, displacement, afloat } = checks
  // Length overall and beam are the stations' own, whatever the waterline.
  const shape = hydrostatics(hull, { z: 0 }, 1)
  // The particulars of the hull floating level at the waterline they are printed at.
  const particulars = (printed: Afloat): Check[] => {
    const level = hydrostatics(hull, { z: printed.waterline }, 1)
    const pairs: readonly (readonly [string, Afloat['draft'], number])[] = [
      ['waterlineLength', printed.waterlineLength, level.waterlineLength],
      ['waterlineBeam', printed.waterlineBeam, level.waterlineBeam],
      ['draft', printed.draft, level.draft],
      ['canoeDraft', printed.canoeDraft, level.canoeDraft],
      ['canoeVolume', printed.canoeVolume, level.canoeVolume],
    ]
    return pairs.flatMap(([id, check, lofted]) => (check === undefined ? [] : [{ id, ...check, lofted }]))
  }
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
    ...(afloat === undefined ? [] : particulars(afloat)),
  ]
}

/** The checks the loft misses by more than their tolerance. */
export const misses = (checks: readonly Check[]): Check[] =>
  checks.filter((check) => !(abs(check.lofted - check.printed.value) <= check.tolerance))
