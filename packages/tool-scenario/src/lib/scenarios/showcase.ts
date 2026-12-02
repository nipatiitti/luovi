import type { ScenarioInput } from '@luovi/core'
import { referenceSeas } from '@luovi/data'
import { toRadians } from '../angles.ts'

/** One entry of the bundled list; the document is loaded as any imported file is, through the Worker's validation. */
export interface Showcase {
  readonly name: string
  readonly document: unknown
}

/**
 * The H-boat beating to windward on the sailing day. Its 7 m/s blows toward the east, so heading 135 degrees
 * counter-clockwise from east (north-west) she has the wind 45 degrees on her port bow: close-hauled on port tack. Her
 * crew sits on the port rail, the windward one; the leeward jib sheet and the mainsheet are hard in, as the world's
 * engine benchmark sails her, and the traveller stays in the middle of its track. She starts at 2.5 m/s, since a boat
 * started at rest that close to the wind falls off it before her keel can bite.
 */
const beat: ScenarioInput = {
  ...referenceSeas.sailingDay,
  ships: [
    {
      definition: 'hboat',
      loadCondition: 'sailing',
      tuning: 'northMedium',
      sailSets: ['jib'],
      pose: { x: 0, y: 0, yaw: toRadians(135) },
      velocity: { linear: [2.5, 0, 0], angular: [0, 0, 0] },
      controls: { crew: 0, jibSheetStarboard: 0.2, mainsheet: 0.93, traveller: 0.5 },
    },
  ],
}

/** The scenario the tool opens on: a Baltic racing keelboat sailing to windward on an ordinary summer day. */
export const BEAT: Showcase = { name: 'H-boat beating, sailing day', document: beat }

/**
 * The same beat with the backstay hauled hard on, at the shortest its control allows (0.24 m inside the span with the
 * mast straight), so the masthead bends aft over the hounds and the mast bows forward below them.
 */
const beatBent: ScenarioInput = {
  ...beat,
  ships: beat.ships.map((ship) => ({ ...ship, controls: { ...ship.controls, backstay: 10.25 } })),
}

export const BEAT_BACKSTAY: Showcase = { name: 'H-boat beating, backstay hard on, sailing day', document: beatBent }

/**
 * The H-boat running under her spinnaker on the sailing day, jib down. The spinnaker is set from starboard, pole to
 * starboard, so she heads 15 degrees clockwise of the wind's east with it on her starboard quarter; the mainsheet is
 * eased to 3.2 m and the spinnaker's guy, downhaul and sheet stand at their rests. She starts at 2.5 m/s and rolls as
 * she runs.
 */
const run: ScenarioInput = {
  ...referenceSeas.sailingDay,
  ships: [
    {
      definition: 'hboat',
      loadCondition: 'sailing',
      tuning: 'northMedium',
      sailSets: ['spinnaker'],
      pose: { x: 0, y: 0, yaw: toRadians(-15) },
      velocity: { linear: [2.5, 0, 0], angular: [0, 0, 0] },
      controls: { mainsheet: 3.2 },
    },
  ],
}

export const RUN: Showcase = { name: 'H-boat running under spinnaker, sailing day', document: run }

/**
 * The H-boat's beat, the beat with her backstay hard on and her run, then the four measured reference seas from `data`
 * without a ship, shortest waves first.
 */
export const SHOWCASE: readonly Showcase[] = [
  BEAT,
  BEAT_BACKSTAY,
  RUN,
  { name: 'Archipelago', document: referenceSeas.archipelago },
  { name: 'Sailing day', document: referenceSeas.sailingDay },
  { name: 'Gulf', document: referenceSeas.gulf },
  { name: 'Storm', document: referenceSeas.storm },
]
