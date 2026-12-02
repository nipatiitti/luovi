// A mainsail and an overlapping genoa against the sail dynamometer boat Fujin, who carried that sail plan (Masuyama et
// al. 2009, J. Mar. Sci. Technol. 14, 137-160, tables 3 to 5). Under main and 130% jib at 31 degrees apparent she
// measured lift coefficients from 1.22 to 1.59 and drag coefficients from 0.25 to 0.38 over her trims, and left
// sheeted for that wind in one at 37.9 degrees, 1.58 and 0.45. The test article is the baked H-boat's rig with her jib
// recut as a genoa of Fujin's overlap, not Fujin: the gates hold the coefficients, which are what carries over between
// boats, and not her forces.
// The trends are those of Viola, Bot and Riotte 2013 (Int. J. Heat Fluid Flow 39, 90-101, figure 14): from the trim of
// most drive, sheeting the headsail harder loses drive.

import { composeRig, type RigDefinition, type RigNode, type Sail } from '@luovi/core'
import { cos, PI, sin, sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { cutArea } from './rigs/area.ts'
import { run, setControl, startRig, tunnelConstants, type TunnelConstants } from './rigs/run.ts'

const DEGREE = PI / 180
const WIND = 8
const SETTLE = 20

// The genoa overlaps the mast by 30% of the foretriangle's base. No class has this sail: its clew is put where a 130%
// genoa's would be and its leads on the side deck abaft the mast.
const CLEW: [number, number, number] = [-0.35, 0, 0.754]
/** m: the genoa's foot, and its leech from head to clew. */
const FOOT = 3.81
const LEECH = 7.2
const LEADS: Readonly<Record<string, [number, number, number]>> = {
  jibTrackAftPort: [-0.9, 0.95, 0.5],
  jibTrackForePort: [-0.5, 0.95, 0.5],
  jibTrackAftStarboard: [-0.9, -0.95, 0.5],
  jibTrackForeStarboard: [-0.5, -0.95, 0.5],
}

const hboat = ships.hboat

/** The genoa's clew and leads where the jib's were. */
const moved = (node: RigNode): RigNode => {
  if (node.id === 'jibClew' && node.kind === 'free') return { ...node, position: CLEW }
  const lead = LEADS[node.id]
  return lead !== undefined && node.kind === 'hull' ? { ...node, position: lead } : node
}

/** The jib's cloth recut to the genoa's leech and foot, for 9% of depth at the foot as the jib is. */
const recut = (sail: Sail): Sail =>
  sail.id === 'jib' && sail.edgeB.attach === 'free'
    ? {
        ...sail,
        edgeB: { ...sail.edgeB, length: LEECH },
        girths: [
          { at: 0, length: FOOT * (1 + (8 / 3) * 0.09 * 0.09), roach: 0 },
          { at: 1, length: 0, roach: 0 },
        ],
      }
    : sail

const jibRig = composeRig(hboat.rig, ['jib'])
const genoaRig: RigDefinition = { ...jibRig, nodes: jibRig.nodes.map(moved), sails: jibRig.sails.map(recut) }
/**
 * m^2: the mainsail and the genoa as cut, the area the coefficients are taken on, as Fujin's measured ones are taken on
 * her sails' own area.
 */
const sailArea = cutArea(genoaRig, 'main') + cutArea(genoaRig, 'jib')

interface Coefficients {
  readonly lift: number
  readonly drag: number
  readonly drive: number
}

/** Coefficients with the wind `degrees` off the starboard bow, mainsheet and genoa sheet in m. */
const sail = (air: TunnelConstants, degrees: number, mainsheet: number, genoaSheet: number): Coefficients => {
  const bench = startRig(genoaRig, air, 8, hboat.hull.deckHeight)
  setControl(bench, 'mainsheet', mainsheet)
  setControl(bench, 'jibSheetPort', genoaSheet)
  const wind = [-WIND * cos(degrees * DEGREE), WIND * sin(degrees * DEGREE), 0] as const
  const load = run(bench, wind, SETTLE)
  const pressure = 0.5 * air.airDensity * WIND * WIND * sailArea
  const drag = (load.force[0] * wind[0] + load.force[1] * wind[1]) / WIND
  const size2 = load.force[0] * load.force[0] + load.force[1] * load.force[1]
  return { lift: sqrt(size2 - drag * drag) / pressure, drag: drag / pressure, drive: load.force[0] / pressure }
}

const gates: readonly Gate[] = [
  // Every coefficient here is on the main and the genoa as cut, as Fujin's are on her sails' own area.
  { id: 'lift-coefficient', unit: '1', kind: 'band', min: 1.22, max: 1.59 },
  { id: 'drag-coefficient', unit: '1', kind: 'band', min: 0.25, max: 0.38 },
  // Fujin's first tabulated case has a thrust coefficient of 0.50.
  { id: 'drive-coefficient', unit: '1', kind: 'band', min: 0.35, max: 0.55 },
  // Left sheeted for a closer wind: measured 1.58 and 0.45.
  { id: 'lift-coefficient-oversheeted', unit: '1', kind: 'relative', target: 1.58, tolerance: 0.15 },
  { id: 'drag-coefficient-oversheeted', unit: '1', kind: 'relative', target: 0.45, tolerance: 0.2 },
  // The genoa sheeted 0.3 m harder is stalled along its upper leech and gives less drive.
  { id: 'drive-genoa-hardened', unit: '1', kind: 'band', min: 0.3, max: 0.8 },
  // Mainsheet and genoa sheet both eased past the trim: the mainsail lifts in the genoa's backwind and the lift goes.
  { id: 'lift-both-eased', unit: '1', kind: 'band', min: 0.2, max: 0.6 },
]

const measure = (air: TunnelConstants): Measurement => {
  const trimmed = sail(air, 31, 0.93, 0.7)
  const closer = sail(air, 38, 1, 0.7)
  const hardened = sail(air, 31, 0.93, 0.4)
  const eased = sail(air, 31, 1.1, 0.8)
  return {
    values: {
      'lift-coefficient': trimmed.lift,
      'drag-coefficient': trimmed.drag,
      'drive-coefficient': trimmed.drive,
      'lift-coefficient-oversheeted': closer.lift,
      'drag-coefficient-oversheeted': closer.drag,
      'drive-genoa-hardened': hardened.drive / trimmed.drive,
      'lift-both-eased': eased.lift / trimmed.lift,
    },
    logs: { 'lift-genoa-hardened': hardened.lift, 'drag-genoa-hardened': hardened.drag },
  }
}

export const benchmark: Benchmark = {
  id: 'rig.genoa',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
