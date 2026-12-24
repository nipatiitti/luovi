import type { RigDefinition, Sail } from '@luovi/core'
import { sqrt } from '@luovi/core/math'

// A sail's area as cut, the one basis the rig benchmarks form their coefficients on: measured full-scale coefficients
// are taken on the sails' own area, and the cut is what the definition says that is.

type Point = readonly [number, number, number]

const lerp = (a: Point, b: Point, at: number): Point => [
  a[0] + at * (b[0] - a[0]),
  a[1] + at * (b[1] - a[1]),
  a[2] + at * (b[2] - a[2]),
]

/** Where a node stands as the definition places it, every slide at its control's rest, body frame, m. */
const place = (rig: RigDefinition, id: string): Point => {
  const node = rig.nodes.find((candidate) => candidate.id === id)
  if (node === undefined) throw new Error(`The rig has no node ${id}`)
  if (node.kind === 'hull' || node.kind === 'free') return node.position
  if (node.kind === 'spar') {
    const spar = rig.spars.find((candidate) => candidate.id === node.spar)
    if (spar === undefined) throw new Error(`The rig has no spar ${node.spar}`)
    const onAxis = lerp(place(rig, spar.heel), place(rig, spar.tip), node.at)
    const { offset } = node
    return offset === undefined ? onAxis : [onAxis[0] + offset[0], onAxis[1] + offset[1], onAxis[2] + offset[2]]
  }
  const rest = rig.controls.find((control) => control.id === node.control)?.rest ?? 0
  return lerp(place(rig, node.from), place(rig, node.to), rest)
}

/** m: the cloth from edge to edge plus the roach beyond it, joined by straight lines between stations and averaged over the height. */
const meanGirth = (sail: Sail): number => {
  const cut = [...sail.girths].sort((p, q) => p.at - q.at)
  let mean = 0
  for (let i = 1; i < cut.length; i += 1) {
    const low = cut[i - 1]
    const high = cut[i]
    if (low !== undefined && high !== undefined) {
      mean += (high.at - low.at) * 0.5 * (low.length + low.roach + high.length + high.roach)
    }
  }
  return mean
}

/** m: edge A from foot to head, its own length when it hangs free and its share of the spar when it slides on one. */
const luff = (rig: RigDefinition, sail: Sail): number => {
  const edge = sail.edgeA
  if (edge.attach === 'free') return edge.length
  const spar = rig.spars.find((candidate) => candidate.id === edge.spar)
  if (spar === undefined) throw new Error(`The rig has no spar ${edge.spar}`)
  const heel = place(rig, spar.heel)
  const tip = place(rig, spar.tip)
  const dx = tip[0] - heel[0]
  const dy = tip[1] - heel[1]
  const dz = tip[2] - heel[2]
  return (edge.to - edge.from) * sqrt(dx * dx + dy * dy + dz * dz)
}

/** m^2: a sail's area as cut, its mean girth with roach times its luff; the girth is cloth, so a deep cut counts its belly. */
export const cutArea = (rig: RigDefinition, sailId: string): number => {
  const sail = rig.sails.find((candidate) => candidate.id === sailId)
  if (sail === undefined) throw new Error(`The rig has no sail ${sailId}`)
  return meanGirth(sail) * luff(rig, sail)
}
