import { type DressingFitting, type DressingPort, dressingPorts } from '@luovi/core'
import type { P2 } from './curve.ts'
import { type Drawn, type FittingDetail, quarterOf } from './hardware.ts'
import { sizeable } from './surface.ts'
import { revolve } from './sweep.ts'

// A winch, turned about +z from its figures: a base as broad as written, a hollow skirt up to the drum where the rope
// lands, the drum straight as far as the rope may climb, a hollow flange out to a flat top, and the socket its handle
// stands in.

type Winch = Extract<DressingFitting, { kind: 'winch' }>

/** A turned profile being drawn, [radius, height] with the way each point faces. */
interface Profile {
  readonly points: P2[]
  readonly normals: P2[]
}

/** A straight run of the profile, facing one way. */
const run = (profile: Profile, from: P2, to: P2, normal: P2): void => {
  profile.points.push(from, to)
  profile.normals.push(normal, normal)
}

/** A hollow quarter round about `centre`, from the angle `from` to `to`, facing its centre. */
const hollow = (
  profile: Profile,
  centre: P2,
  radius: number,
  from: number,
  to: number,
  detail: FittingDetail,
): void => {
  const pieces = quarterOf(radius, detail)
  for (let k = 0; k <= pieces; k += 1) {
    const angle = from + ((to - from) * k) / pieces
    profile.points.push([centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle)])
    profile.normals.push([-Math.cos(angle), -Math.sin(angle)])
  }
}

/**
 * m, across a winch handle's lock-in end, the one size every maker's handle and socket share. The socket is drawn
 * round and as deep as it is broad: its eight points do not show at a hand's distance.
 */
const HANDLE_SOCKET = 0.0175

/** The winch's one port, its drum. */
const drumOf = (winch: Winch): Extract<DressingPort, { kind: 'drum' }> => {
  const drum = Object.values(dressingPorts(winch)).find((port) => port.kind === 'drum')
  if (drum?.kind !== 'drum') throw new Error(`Expected the winch ${winch.id} to have a drum`)
  return drum
}

export const winchOf = (winch: Winch, detail: FittingDetail): Drawn => {
  const { drumRadius, height, entryHeight, drumTop } = winch
  // The skirt is a quarter round from the base's rim up to the drum at the height the rope lands. The rim is the
  // drum port's own, so that a rope led over it by the route solver lies on the edge that is drawn.
  const { rim } = drumOf(winch)
  const base = rim.radius
  const spread = base - drumRadius
  const skirt = entryHeight - rim.height
  // The contract gives the top no breadth, so the flange stands out of the drum as the skirt does, in the measure of
  // the height each has: what the base spreads over the landing height, the top spreads over what is above the drum.
  const over = Math.max(0, height - drumTop)
  const flange = Math.min((spread * over) / entryHeight, over)
  const top = drumRadius + flange
  const profile: Profile = { points: [], normals: [] }
  // From the axis out over the top and down the side, so that the outside lies to the left of the profile.
  const socket = HANDLE_SOCKET / 2
  if (socket < top && HANDLE_SOCKET < height) {
    run(profile, [0, height - HANDLE_SOCKET], [socket, height - HANDLE_SOCKET], [0, 1])
    run(profile, [socket, height - HANDLE_SOCKET], [socket, height], [-1, 0])
    run(profile, [socket, height], [top, height], [0, 1])
  } else {
    run(profile, [0, height], [top, height], [0, 1])
  }
  run(profile, [top, height], [top, drumTop + flange], [1, 0])
  if (flange > 0) hollow(profile, [top, drumTop], flange, Math.PI / 2, Math.PI, detail)
  run(profile, [drumRadius, drumTop], [drumRadius, entryHeight], [1, 0])
  if (skirt > 0) {
    hollow(profile, [drumRadius + skirt, entryHeight], skirt, Math.PI, (3 * Math.PI) / 2, detail)
    run(profile, [drumRadius + skirt, entryHeight - skirt], [base, entryHeight - skirt], [0, 1])
  }
  run(profile, [base, entryHeight - skirt], [base, 0], [1, 0])
  const body = revolve(profile, { point: [0, 0, 0], direction: [0, 0, 1] }, quarterOf(base, detail))
  return { body: body.filter(sizeable), metal: [] }
}
