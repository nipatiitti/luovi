// How fast a hand puts a tiller over, for a ship whose sources give her helm no rate of its own. A helm control's rate
// is how fast the blade can turn, not how fast a helmsman usually does: a scenario or a driver asks for slower turns
// by its own targets, so the rate is the hand's limit, a tiller slammed across.
import type { CitedValue } from '@luovi/core'

/** rad/s, 120 degrees a second. */
export const handHelmRate: CitedValue = {
  value: 2.0944,
  src: 'Estimate: 120 degrees a second, a hand slamming the tiller across: the tillerRate of the reference model.js ("a hand is that fast") on the archive branch claude/project-thread-mqnuze, the slammed helm of the result note h4-tack.md there',
}
