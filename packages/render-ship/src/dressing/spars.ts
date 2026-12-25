import { type Dressing, nodeAtRest, type ShipDefinition } from '@luovi/core'
import { normalize, sub } from '../mesh.ts'
import type { SparSection } from '../rig.ts'
import { FACES, laid } from './pose.ts'

// The sections her dressing gives her spars, made ready for the rig's tubes: the dressing writes an oval by a face of
// the spar and two widths, the tube is drawn from an axis at rest, a reference square to it and two half widths.

/**
 * Each spar's section that the dressing writes, by the spar's id; a spar that is not there is drawn round. The
 * reference is the section's face laid square to the spar at rest, the same way a fitting mounted on that face is
 * stood (stand.ts), so a fitting at a stand-off of half the width through its face sits on the drawn surface.
 */
export const sparSections = (dressing: Dressing, ship: ShipDefinition): ReadonlyMap<string, SparSection> => {
  const spars = [ship.rig.base, ...Object.values(ship.rig.sailSets)].flatMap((part) => part.spars)
  return new Map(
    dressing.spars.map((section): [string, SparSection] => {
      const spar = spars.find((candidate) => candidate.id === section.spar)
      const [heel, tip] = [spar?.heel, spar?.tip].map((id) => (id === undefined ? undefined : nodeAtRest(ship, id)))
      if (heel === undefined || tip === undefined) {
        throw new Error(`Expected the spar ${section.spar} to have a place at rest`)
      }
      const restAxis = normalize(sub(tip, heel), [1, 0, 0])
      return [
        section.spar,
        {
          halfWidths: [section.widths[0] / 2, section.widths[1] / 2],
          restAxis,
          // The check refuses a face that runs along its spar, so what is left of it square to the spar has a length.
          reference: normalize(laid(FACES[section.face], restAxis), [0, 0, 1]),
          ends: section.ends,
        },
      ]
    }),
  )
}
