import type { RigDefinitionInput } from '@luovi/core'
import { hboatRig } from './hboat.ts'

// The H-boat with her jib down and a spinnaker set on a pole, for the rig benchmarks: the sail that has neither edge
// on a spar or a stay. Its head hangs at the hounds, its tack is the end of a pole the guy swings about the mast, and
// its clew is held by the sheet alone. The wind is taken from starboard: pole to starboard, sheet to port. The class
// rules' spinnaker measurements were not to hand, so the sail's size is an estimate of about 34 m^2.

const cited = (value: number, src: string): { value: number; src: string } => ({ value, src })

const HOUNDS: [number, number, number] = [0.346, 0, 8.564]
/** Fraction of the mast where the pole's heel rides, about 0.9 m above the cabin top. */
const AT_POLE = 0.1
const POLE_HEEL: [number, number, number] = [0.911, 0, 1.986]
const POLE_LENGTH = 2.9
// The pole starts 45 degrees off the bow to starboard and level.
const POLE_END: [number, number, number] = [
  POLE_HEEL[0] + POLE_LENGTH * Math.sqrt(0.5),
  -POLE_LENGTH * Math.sqrt(0.5),
  POLE_HEEL[2],
]
const between = (a: readonly number[], b: readonly number[]): number =>
  Math.sqrt(
    ((a[0] ?? 0) - (b[0] ?? 0)) * ((a[0] ?? 0) - (b[0] ?? 0)) +
      ((a[1] ?? 0) - (b[1] ?? 0)) * ((a[1] ?? 0) - (b[1] ?? 0)) +
      ((a[2] ?? 0) - (b[2] ?? 0)) * ((a[2] ?? 0) - (b[2] ?? 0)),
  )

const rope6mm = cited(1.2e5, 'Estimate: 6 mm polyester braid, about 1% stretch at 1.2 kN')
const wire4mm = cited(1.25e6, 'H-boat class data hboat.json: 4 mm 1x19 wire, 9.6e-6 m^2 at an effective 130 GPa')
const nylon = {
  arealMass: cited(0.045, 'Estimate: 0.75 oz spinnaker nylon with its coating, about 45 g/m^2'),
  stiffness: cited(3.0e4, 'Estimate: spinnaker nylon, about 3% stretch at 1 kN/m'),
}
const tape = cited(5.0e4, 'Estimate: the leech tape of a small spinnaker, about 2% stretch at 1 kN')
const hand = cited(1, 'Estimate: a hand hauling a sheet')

const jibParts = new Set([
  'jibHead',
  'jibClew',
  'jibTrackAftPort',
  'jibTrackForePort',
  'jibCarPort',
  'jibTrackAftStarboard',
  'jibTrackForeStarboard',
  'jibCarStarboard',
  'forestayTop',
  'jibSheetPort',
  'jibSheetStarboard',
  'jib',
])
const kept = <T extends { id: string }>(parts: readonly T[]): T[] => parts.filter((part) => !jibParts.has(part.id))

export const hboatSpinnakerRig: RigDefinitionInput = {
  nodes: [
    ...kept(hboatRig.nodes),
    { id: 'poleHeel', kind: 'spar', spar: 'mast', at: AT_POLE },
    { id: 'poleEnd', kind: 'free', position: POLE_END, mass: 0 },
    { id: 'spinnakerClew', kind: 'free', position: [0.5, 2.6, 2.2], mass: 0.1 },
    { id: 'guyLead', kind: 'hull', position: [-2.6, -1.05, 0.7] },
    { id: 'spinnakerSheetLead', kind: 'hull', position: [-3.3, 1.0, 0.7] },
  ],
  spars: [...hboatRig.spars, { id: 'pole', heel: 'poleHeel', tip: 'poleEnd', mass: 2.5, diameter: 0.05 }],
  lines: [
    ...kept(hboatRig.lines),
    // The forestay, bare: the jib is down.
    { id: 'forestay', path: ['jibTack', 'hounds'], stiffness: wire4mm, length: { fixed: 8.305 } },
    // The lift ends on the mast, so the pole swings about it at a fixed height; the guy holds it aft against the sail
    // and the foreguy forward against the guy.
    { id: 'poleLift', path: ['poleEnd', 'hounds'], stiffness: rope6mm, length: { fixed: between(POLE_END, HOUNDS) } },
    { id: 'foreguy', path: ['poleEnd', 'jibTack'], stiffness: rope6mm, length: { control: 'foreguy' } },
    { id: 'guy', path: ['poleEnd', 'guyLead'], stiffness: rope6mm, length: { control: 'guy' } },
    {
      id: 'spinnakerSheet',
      path: ['spinnakerClew', 'spinnakerSheetLead'],
      stiffness: rope6mm,
      length: { control: 'spinnakerSheet' },
    },
  ],
  sails: [
    ...kept(hboatRig.sails),
    {
      id: 'spinnaker',
      corners: { a0: 'poleEnd', b0: 'spinnakerClew', a1: 'hounds', b1: 'hounds' },
      edgeA: { attach: 'free', length: 8, stiffness: tape, linearMass: 0.02 },
      edgeB: { attach: 'free', length: 8, stiffness: tape, linearMass: 0.02 },
      // Wide shoulders: the cloth at half height is wider than the foot.
      girths: [
        { at: 0, length: 5 },
        { at: 0.5, length: 5.4 },
        { at: 0.8, length: 3.6 },
        { at: 1, length: 0 },
      ],
      cloth: nylon,
    },
  ],
  controls: [
    ...kept(hboatRig.controls),
    { id: 'guy', kind: 'line', min: 3.4, max: 7, rest: 5.6, rate: hand },
    { id: 'foreguy', kind: 'line', min: 1, max: 5, rest: 2.5, rate: hand },
    { id: 'spinnakerSheet', kind: 'line', min: 0.5, max: 9, rest: 4, rate: hand },
  ],
}
