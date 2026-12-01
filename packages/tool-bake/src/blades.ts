import { type Blade, ContractError, type ParsedAuthoredShip } from '@luovi/core'
import { across, type Point } from './curves.ts'

// A blade of the hull block from the planform its plan draws (ADR 0016). The hull law holds a blade as one lower edge
// with the blade solid from it up to the canoe body at every x, so the planform's outline is read from below: from the
// forward end of its root down its forward edge and along its tip to its aft-most point. An after edge that leans
// forward as it rises (a keel's or rudder's raked trailing edge) cannot be held that way, since the water behind it
// would be blade; it is stood upright at the mean x of its two ends, which keeps the blade's area for a straight edge.

type AuthoredBlade = ParsedAuthoredShip['hull']['blades'][number]

const fail = (blade: AuthoredBlade, i: number, reason: string): never => {
  throw new ContractError('authored', `hull.blades.${blade.id}.planform.${String(i)}`, reason)
}

/** The lower edge, forward end to after end with x falling, from a planform outline round the tip. */
const lowerEdge = (blade: AuthoredBlade): Point[] => {
  const outline = blade.planform
  let aftmost = 0
  outline.forEach((point, i) => {
    const current = outline[aftmost]
    if (current !== undefined && point[0] < current[0]) aftmost = i
  })
  const tip = outline[aftmost]
  const rootEnd = outline[outline.length - 1]
  if (tip === undefined || rootEnd === undefined) return fail(blade, 0, 'Expected a planform')
  const upright = (tip[0] + rootEnd[0]) / 2

  // Forward of the aft-most point the outline must run aft: a vertical step keeps its lower point, as the blade is
  // solid above it.
  const edge: Point[] = []
  outline.slice(0, aftmost + 1).forEach((point, i) => {
    const before = edge[edge.length - 1]
    if (before === undefined || point[0] < before[0]) edge.push(point)
    else if (point[0] === before[0]) edge[edge.length - 1] = point[1] < before[1] ? point : before
    else fail(blade, i, 'Expected the planform to run aft from the forward end of its root to its aft-most point')
  })
  return [...edge.filter((point) => point[0] > upright), [upright, across(edge, 0, upright)]]
}

/** The hull block's blade from its authored planform: the lower edge read from below, thickness and hinge as printed. */
export const bladeFromPlanform = (blade: AuthoredBlade): Blade => ({
  id: blade.id,
  lowerEdge: lowerEdge(blade).map(([x, z]): [number, number] => [x, z]),
  halfThickness: blade.halfThickness.value,
  ...(blade.edgeRadius === undefined ? {} : { edgeRadius: blade.edgeRadius.value }),
  ...(blade.hinge === undefined ? {} : { hinge: { from: blade.hinge.from, whole: blade.hinge.whole } }),
})
