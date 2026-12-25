import { composeRig, type Dressing, nodeAtRest, nodeBody, type ShipDefinition } from '@luovi/core'
import type { Hand, RigState, SolvedFittings } from './dressing/solved.ts'
import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'
import { solveWires } from './dressing/wires.ts'
import { distance } from './rope-paths.ts'
import type { SurfaceHeight } from './rope-tails.ts'
import { createRouteSolver } from './routes.ts'

// Whether every rope of a dressing is long enough for its route, over the whole range of what moves it. The
// contract's rigging check can only bound a route from below: it lays no rope, so the true arcs, the legs between
// fittings on one body and a run on a slide's geometry escape it. This lays every rope with the route solver, with the
// rig posed at each value of the rope's control, and reports the least rope left over. It needs no simulation and no
// GPU, only something that places the fittings for a rig.

/** A rope of one hand, and the least rope its route leaves over anywhere in its control's range. */
export interface RopeBudget {
  readonly rope: string
  readonly hand: Hand
  /** False for a rope the solver does not lay yet, which is therefore not measured. */
  readonly laid: boolean
  /** The rig control that moves it, undefined where nothing does. */
  readonly control: string | undefined
  /** The control's value at which the least is left over. */
  readonly at: number
  /** m left over there: the least tail of a rope that is belayed. Negative where the rope is that much too short. */
  readonly spare: number
}

/** Rodrigues' rotation of `v` about the unit `axis` by the angle whose cosine and sine are given. */
const turned = (v: Vec3, axis: Vec3, c: number, s: number): Vec3 =>
  add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)))

/**
 * The rig with every control at rest but `moved`, which stands at `value`, posed by geometry alone.
 *
 * A slide's node stands at its control's share of the way between its ends. A line's control sets the span of its
 * line: the spar that carries one end of the line swings about its heel, by the smallest turn from rest, until the
 * line's ends are that far apart, and everything on the spar turns with it; an end that flies free is moved along the
 * line instead. A span the rig cannot reach is left at the nearest it can, as a line too long hangs slack and one too
 * short stretches. This is not where the simulation would put the rig, which also heels, bends and fills its sails,
 * but a tackle's length depends on its span and on little else.
 */
const posedRig = (
  ship: ShipDefinition,
  sailSets: readonly string[],
  moved?: { id: string; value: number },
): RigState => {
  const rig = composeRig(ship.rig, sailSets)
  const rest = (id: string): Vec3 => nodeAtRest(ship, id) ?? [0, 0, 0]
  const control = (id: string): number =>
    id === moved?.id ? moved.value : (rig.controls.find((candidate) => candidate.id === id)?.rest ?? 0)

  const line = rig.lines.find(({ length }) => 'control' in length && length.control === moved?.id)
  const [first, last] = line?.path.length === 2 ? line.path : []
  /** How the rig is moved to give the line its span: a turn of everything on one body, or one node put elsewhere. */
  const pose = ((): { readonly body: string; readonly move: (at: Vec3) => Vec3 } | undefined => {
    if (moved === undefined || first === undefined || last === undefined) return undefined
    const ends = [
      { own: first, other: last },
      { own: last, other: first },
    ]
    for (const { own, other } of ends) {
      const body = nodeBody([rig], own)
      const spar = rig.spars.find((candidate) => `spar:${candidate.id}` === body)
      if (spar === undefined || nodeBody([rig], other) === body) continue
      const [heel, from, to] = [rest(spar.heel), rest(own), rest(other)]
      const [arm, reach] = [distance(heel, from), distance(heel, to)]
      if (arm === 0 || reach === 0) continue
      // The triangle of the heel and the line's two ends: the angle at the heel that gives the third side its length.
      const wanted = Math.acos(
        Math.max(-1, Math.min(1, (arm * arm + reach * reach - moved.value * moved.value) / (2 * arm * reach))),
      )
      const now = Math.acos(Math.max(-1, Math.min(1, dot(sub(from, heel), sub(to, heel)) / (arm * reach))))
      // About this axis a positive turn carries the spar's end away from the line's other end.
      const axis = normalize(cross(sub(to, heel), sub(from, heel)), [0, 1, 0])
      const [c, s] = [Math.cos(wanted - now), Math.sin(wanted - now)]
      return { body, move: (at) => add(heel, turned(sub(at, heel), axis, c, s)) }
    }
    for (const { own, other } of ends) {
      const body = nodeBody([rig], own)
      if (body !== `node:${own}` || rig.nodes.find((node) => node.id === own)?.kind !== 'free') continue
      const [from, to] = [rest(own), rest(other)]
      const along = normalize(sub(from, to), [0, 0, 1])
      return { body, move: () => add(to, scale(along, moved.value)) }
    }
    return undefined
  })()

  const node = (id: string): Vec3 => {
    const found = rig.nodes.find((candidate) => candidate.id === id)
    if (found?.kind === 'slide') {
      const [from, to] = [node(found.from), node(found.to)]
      return add(from, scale(sub(to, from), control(found.control)))
    }
    return pose?.body === nodeBody([rig], id) ? pose.move(rest(id)) : rest(id)
  }
  return {
    node,
    spar: (id) => {
      const spar = rig.spars.find((candidate) => candidate.id === id)
      return spar === undefined ? [] : [node(spar.heel), node(spar.tip)]
    },
    control,
    down: [0, 0, -1],
  }
}

/**
 * The least rope each rope of a dressing has left over, with the sail sets `sailSets` bent on. A rope a control moves
 * is laid at `steps` + 1 values of it from its least to its greatest, a line's control from the shortest line to the
 * longest and a slide's from one end of its travel to the other; a rope nothing moves is laid once. `place` places the
 * dressing's fittings for a rig, as the picture does each frame, and `surface` reads the dressing's surfaces as the
 * picture does, so that a leg which lies over one is measured lying there and not straight through it.
 */
export const ropeBudgets = (
  dressing: Dressing,
  ship: ShipDefinition,
  sailSets: readonly string[],
  place: (rig: RigState) => SolvedFittings,
  surface: SurfaceHeight,
  steps = 16,
): RopeBudget[] => {
  const rig = composeRig(ship.rig, sailSets)
  const solver = createRouteSolver(dressing, rig, sailSets, surface)
  const wires = solveWires(dressing, ship, sailSets)
  return solver.ropes.map(({ id, hand, laid, control }, index): RopeBudget => {
    const range = rig.controls.find((candidate) => candidate.id === control)
    const values =
      range === undefined
        ? [undefined]
        : Array.from({ length: steps + 1 }, (_, i) => range.min + ((range.max - range.min) * i) / steps)
    const found = values.map((value) => {
      const state = posedRig(
        ship,
        sailSets,
        range === undefined || value === undefined ? undefined : { id: range.id, value },
      )
      return { at: value ?? 0, spare: solver.spare(state, place(state), wires(state))[index] ?? 0 }
    })
    const least = found.reduce((worst, here) => (here.spare < worst.spare ? here : worst))
    return { rope: id, hand, laid, control, ...least }
  })
}
