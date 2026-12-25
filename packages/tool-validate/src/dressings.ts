// pnpm dressing:check
// The whole check a dressing gets before a renderer draws it, headless. First the contract: every figure sourced,
// every finish, surface, part, hull curve, rig node and control it names there to be found, every fitting's mount and
// every port on a rope's route too, each tackle's parts as the purchase quotes them. Then what only the expanded ship
// can tell: every pad lies on its surface, and no rope is shorter than its route anywhere in its control's range, laid
// by the same solver that draws it. Prints one row per dressing and exits 0 when all pass, 1 when one does not.

import { ContractError, type Dressing, parseDressing, type ShipDefinition } from '@luovi/core'
import { ships } from '@luovi/data'
import { dressings } from '@luovi/data/dressing'
import { expandDressing, resolvePads, ropeBudgets, solveFittings } from '@luovi/render-ship'

/**
 * m. A rope cut to exactly its route, as a strop of fixed length is, comes out short or long by the rounding of the
 * solver's sums, some 1e-16 m; a nanometre is far above that and far below anything authored.
 */
const ROUNDING = 1e-9

/** What the expanded ship refuses: a pad off its surface, and each rope too short for its route. */
const laidOut = (dressing: Dressing, ship: ShipDefinition): string[] => {
  const { surfaces, heightAt } = expandDressing(dressing, ship)
  try {
    resolvePads(dressing, ship, surfaces)
  } catch (error) {
    // The expander says which pad and which surface in an Error's message; anything else is a bug and is thrown on.
    if (error instanceof Error) return [error.message]
    throw error
  }
  // Every sail set bent on at once: any choice of sets composes, and a rope is only laid with its own set up.
  const budgets = ropeBudgets(
    dressing,
    ship,
    Object.keys(ship.rig.sailSets),
    solveFittings(dressing, ship, surfaces),
    // A rope that lies over a surface is measured lying on it, which takes more rope than the straight leg.
    heightAt,
  )
  // A rope the solver cannot lay yet is not measured, which a passing row must not hide.
  const unlaid = [...new Set(budgets.filter(({ laid }) => !laid).map(({ rope }) => rope))]
  if (unlaid.length > 0) console.log(`  not measured, the route solver does not lay them yet: ${unlaid.join(', ')}`)
  return budgets.flatMap(({ rope, hand, laid, control, at, spare }) => {
    if (!laid || spare >= -ROUNDING) return []
    const side = hand === 1 ? '' : ', mirrored'
    const where = control === undefined ? '' : ` with ${control} at ${at.toFixed(2)}`
    return [`Expected the rope ${rope}${side} to reach round its route${where}; it is ${(-spare).toFixed(2)} m short`]
  })
}

const check = (id: string, dressing: unknown): string | null => {
  const ship = Object.entries(ships).find(([shipId]) => shipId === id)?.[1]
  if (ship === undefined) return 'no baked ship of this id'
  try {
    const parsed = parseDressing(dressing, ship)
    const { structure, finishes, pads, fittings, wires, ropes } = parsed
    const counts = [
      `${String(structure.length)} parts`,
      `${String(Object.keys(finishes).length)} finishes`,
      `${String(pads.length)} pads`,
      `${String(fittings.length)} fittings`,
      `${String(wires.length)} wires`,
      `${String(ropes.length)} ropes`,
    ]
    console.log(`${id}: ${counts.join(', ')}`)
    const faults = laidOut(parsed, ship)
    return faults.length === 0 ? null : faults.join('; ')
  } catch (error) {
    if (error instanceof ContractError) return error.message
    throw error
  }
}

const failures = Object.entries(dressings).flatMap(([id, dressing]) => {
  const reason = check(id, dressing)
  return reason === null ? [] : [`${id}: ${reason}`]
})
for (const failure of failures) console.error(failure)
process.exitCode = failures.length > 0 ? 1 : 0
