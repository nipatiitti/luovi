import type { RigDefinitionInput } from '@luovi/core'
import { hboatRig } from './hboat.ts'

// The H-boat's rig with her jib swapped for a genoa that overlaps the mast by 30% of the foretriangle's base, for the
// rig benchmarks: the sail plan Masuyama's sail dynamometer boat Fujin carried when her forces were measured, and the
// plainest case of a headsail whose leech lies along the lee side of the mainsail. No class has this sail; its clew
// is put where a 130% genoa's would be and its lead on the side deck abaft the mast.

const CLEW: [number, number, number] = [-0.35, 0, 0.754]
const FOOT = 3.81
const LEADS: Readonly<Record<string, [number, number, number]>> = {
  jibTrackAftPort: [-0.9, 0.95, 0.5],
  jibTrackForePort: [-0.5, 0.95, 0.5],
  jibTrackAftStarboard: [-0.9, -0.95, 0.5],
  jibTrackForeStarboard: [-0.5, -0.95, 0.5],
}

/** m^2: the mainsail and the genoa's triangle, the area the coefficients are taken on. */
export const GENOA_SAIL_AREA = 27.5

export const hboatGenoaRig: RigDefinitionInput = {
  ...hboatRig,
  nodes: hboatRig.nodes.map((node) => {
    if (node.id === 'jibClew' && node.kind === 'free') return { ...node, position: CLEW }
    const lead = LEADS[node.id]
    return lead !== undefined && node.kind === 'hull' ? { ...node, position: lead } : node
  }),
  sails: hboatRig.sails.map((sail) =>
    sail.id === 'jib' && sail.edgeB.attach === 'free'
      ? {
          ...sail,
          edgeB: { ...sail.edgeB, length: 7.2 },
          // Cut for 9% of depth at the foot, as the jib is.
          girths: [
            { at: 0, length: FOOT * (1 + (8 / 3) * 0.09 * 0.09) },
            { at: 1, length: 0 },
          ],
        }
      : sail,
  ),
}
