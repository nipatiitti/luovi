import { BODY_LENGTH } from './types.ts'

// The state buffer after BODY. Every word is physical state the law must remember from one step to the next:
//
// Water impulse (2 words): the vertical momentum, and its moment about the centre of gravity, that the water moving
// with the hull held at the end of the last step. The heave and pitch update conserves boat plus water momentum, so the
// water's share must be last step's, taken with last step's added mass: its change with immersion is the slam force.
//
// Water travel (1 word): how far the water has moved aft along the hull since the start, m. The water slices are
// water-fixed and evenly spaced, so this one offset places every slice and names the slot it lives in.
//
// Water slices (slots of SLICE_STRIDE words): each slice of water under the hull carries the sideways momentum it has
// taken up, the share of it still held by the section, the wake it was left with and how far the hull has drifted from
// it since it was shed. Momentum stays in the water when the hull moves on; this is that memory.
//
// Station flow (2 words per station): each station's attachment number and the share of its blade's span that has
// drawn air. Both follow their targets over chord transits of water travel, so they lag; that lag is state.
//
// Radiated waves (2 words per block per station): the states of each section's spring, damper and mass blocks, the
// memory of the waves the section has radiated while moving vertically.

/** The fields of one water slice. */
export const SLICE = {
  /** m, the blade-weighted run of water since the slice met a turning blade's hinge. */
  hingeRun: 0,
  /** m^3/s (momentum over density per unit length), the loading the slice carried when it reached the hinge. */
  hingeLoading: 1,
  /** m^3/s, the sideways momentum the slice has taken up, as if the section held all of it. */
  linear: 2,
  /** m^3/s, the share of it the section still holds while attached. */
  held: 3,
  /** m^3/s, the momentum the section has let go into the slice's wake. */
  wake: 4,
  /** m^2, the entrained area of the section that shed the wake: the wake's size. */
  wakeArea: 5,
  /** m, the hull's sideways travel through the water since the wake was shed: the wake stays where the water is. */
  wakeOffset: 6,
  /** m of cross-flow travel through the water, which grows the separated wake of a round section. */
  crossTravel: 7,
  /** m, the length of water over which the slice's loading has built up. */
  loadingLength: 8,
  /** m^2, the largest entrained area of the sections the slice has passed: the size of the water it has been moving. */
  peakArea: 9,
} as const
export const SLICE_STRIDE = 10

/** Words per station of the flow region: attachment number, then airing. */
export const STATION_FLOW_STRIDE = 2

export interface StateLayout {
  readonly waterImpulse: number
  readonly waterTravel: number
  readonly slices: number
  readonly sliceSlots: number
  readonly stationFlow: number
  readonly memory: number
  readonly memoryBlocks: number
  readonly length: number
}

/**
 * The layout for a hull of stationCount stations. The slices are as far apart as the stations, so at most stationCount
 * of them are under the hull at once; one spare slot lets a slice enter before the one it replaces is cleared.
 */
export const stateLayout = (stationCount: number, memoryBlocks: number): StateLayout => {
  const waterImpulse = BODY_LENGTH
  const waterTravel = waterImpulse + 2
  const slices = waterTravel + 1
  const sliceSlots = stationCount + 1
  const stationFlow = slices + sliceSlots * SLICE_STRIDE
  const memory = stationFlow + stationCount * STATION_FLOW_STRIDE
  const length = memory + stationCount * memoryBlocks * 2
  return { waterImpulse, waterTravel, slices, sliceSlots, stationFlow, memory, memoryBlocks, length }
}
