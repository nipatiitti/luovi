import type { DressingInput } from '@luovi/core'
import { MAST_ATHWARTSHIPS, MAST_FORE_AND_AFT } from '../authored/rig.ts'

// The H-boat's oval spars. The spreaders are fittings, and the spinnaker pole is a round tube of the rig's diameter.

/** m, the boom's section, deep and wide. */
export const BOOM_DEPTH = 0.09
const BOOM_WIDTH = 0.075
/** m, from the mast's axis, where the rig's boom begins, to its heel: just clear of the gooseneck's plate. */
export const BOOM_HEEL = 0.075

export const spars = [
  {
    spar: 'mast',
    face: 'fore',
    widths: [MAST_FORE_AND_AFT, MAST_ATHWARTSHIPS],
    src: { widths: "authored/rig.ts, the mast's section" },
  },
  {
    spar: 'boom',
    face: 'top',
    widths: [BOOM_DEPTH, BOOM_WIDTH],
    ends: [BOOM_HEEL, 0],
    src: { widths: 'CR2022 3.5.3.1', ends: "Derived: half the mast's 116, the gooseneck's plate and 9 to swing in" },
  },
] satisfies DressingInput['spars']
