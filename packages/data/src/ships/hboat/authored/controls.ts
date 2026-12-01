import type { AuthoredShip } from '@luovi/core'

// The controls of the H-boat's hull and load; the rig's line and slide controls are declared in the rig block.

export const controls: AuthoredShip['controls'] = [
  {
    id: 'helm',
    kind: 'pivot',
    blade: 'rudder',
    // rad, 60 degrees either way (Estimate: the class does not limit the tiller, CR2022 3.4.6; an H-boat's tiller goes
    // to 50 or 60 degrees, as the owner sails her).
    min: -1.0472,
    max: 1.0472,
    rest: 0,
    rate: {
      value: 2.0944,
      src: 'Estimate: 120 degrees a second, a hand slamming the tiller across: the tillerRate of the reference model.js ("a hand is that fast") on the archive branch claude/project-thread-mqnuze, the slammed helm of the result note h4-tack.md there',
    },
  },
  {
    id: 'crew',
    kind: 'mass',
    item: 'crew',
    // From the port rail to the starboard rail: the mean of the class model's hiking positions, 1.217 m out from the
    // centreplane and 0.78 m up (Estimate: torso outboard of the sheer, legs inside the rail, CR2022 3.8.4). The rest is
    // the middle, which puts the crew at its item's centre.
    from: [-1.2167, 1.2173, 0.78],
    to: [-1.2167, -1.2173, 0.78],
    min: 0,
    max: 1,
    rest: 0.5,
    rate: {
      value: 0.5,
      src: 'Estimate: the crew crosses from rail to rail in about two seconds in a tack',
    },
  },
]
