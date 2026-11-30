import type { RigDefinitionInput } from '@luovi/sim-world'
import { cos, sin } from '@luovi/core/math'

// A rectangle of cloth between two rigid posts, for the rig benchmarks: the plainest thing the rig contract can
// describe, and the one aerodynamic theory and the wind tunnel have answers for. Edge A stands at the origin and edge B
// a chord away, so the wind along -x meets edge A first at the incidence the chord is turned to.

const cited = (value: number): { value: number; src: string } => ({ value, src: 'Test piece, no source' })

/** `girth` over `chord` sets the camber the cloth can take; equal, the cloth is a flat plate. */
export const wingRig = (incidence: number, span: number, chord: number, girth: number): RigDefinitionInput => {
  const bx = -chord * cos(incidence)
  const by = chord * sin(incidence)
  return {
    nodes: [
      { id: 'a0', kind: 'hull', position: [0, 0, 0] },
      { id: 'a1', kind: 'hull', position: [0, 0, span] },
      { id: 'b0', kind: 'hull', position: [bx, by, 0] },
      { id: 'b1', kind: 'hull', position: [bx, by, span] },
    ],
    spars: [
      { id: 'postA', heel: 'a0', tip: 'a1', mass: 1, diameter: 0.001 },
      { id: 'postB', heel: 'b0', tip: 'b1', mass: 1, diameter: 0.001 },
    ],
    lines: [],
    sails: [
      {
        id: 'wing',
        corners: { a0: 'a0', b0: 'b0', a1: 'a1', b1: 'b1' },
        edgeA: { attach: 'spar', spar: 'postA', from: 0, to: 1 },
        edgeB: { attach: 'spar', spar: 'postB', from: 0, to: 1 },
        girths: [
          { at: 0, length: girth },
          { at: 1, length: girth },
        ],
        cloth: { arealMass: cited(0.3), stiffness: cited(2e5) },
      },
    ],
    controls: [],
  }
}
