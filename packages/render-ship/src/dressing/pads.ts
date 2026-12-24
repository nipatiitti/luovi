import { type Dressing, type DressingPad, nodeAtRest, type ShipDefinition } from '@luovi/core'
import { cross, normalize, sub, type Vec3 } from '../mesh.ts'
import type { P2 } from './curve.ts'
import { laid, poseOf } from './pose.ts'
import { frameOf } from './resolve.ts'
import type { Pose } from './solved.ts'
import { type Face, layerOf } from './surface.ts'
import { planeOf } from './view.ts'

// A dressing's pads against the surfaces the structure was expanded into: each pad's place, the surface's normal
// there and the frame a fitting stands in. A pad that is not on its surface is refused here, since only the expanded
// surface can tell.

/** m, how far round a pad its surface is read, so that a face whose edge runs through the pad's very point is found. */
const AROUND = 0.01

/**
 * m, how far to either side a pad still finds its surface. A part and its mirror image meet on the centreplane by the
 * rounding of the hull's own figures, which can leave them a fraction of a millimetre apart, and a pad on the
 * centreline stands on that seam.
 */
const SEAM = 0.001
const BESIDE: readonly P2[] = [
  [0, 0],
  [SEAM, 0],
  [-SEAM, 0],
  [0, SEAM],
  [0, -SEAM],
]

type Written = NonNullable<DressingPad['at']>

/** Every pad's frame as written, to port where it is mirrored, by the pad's id. */
export const resolvePads = (
  dressing: Dressing,
  ship: ShipDefinition,
  surfaces: ReadonlyMap<string, readonly Face[]>,
): ReadonlyMap<string, Pose> => {
  const frame = frameOf(dressing, ship)
  return new Map(
    dressing.pads.map((pad): [string, Pose] => {
      const plane = planeOf(pad.from)
      const faces = surfaces.get(pad.on)
      if (faces === undefined) throw new Error(`Expected the surface ${pad.on} to be built, for the pad ${pad.id}`)
      const flatOf = (written: Written): P2 => {
        if (!('node' in written)) return [frame.coordinate(written[0]), frame.coordinate(written[1])]
        const node = nodeAtRest(ship, written.node)
        if (node === undefined) throw new Error(`Expected a rig node for the pad ${pad.id}, got ${written.node}`)
        return plane.flat(node)
      }
      const points = pad.along?.map(flatOf) ?? (pad.at === undefined ? [] : [flatOf(pad.at)])
      const [first, second] = points
      if (first === undefined) throw new Error(`Expected the pad ${pad.id} to have a place, at or along`)
      // A mirrored pad is written to port, and only the port half of its surface is the one it is on.
      const field = layerOf(faces, points, plane, pad.mirror, AROUND).first
      const on = (at: P2): { readonly point: Vec3; readonly normal: Vec3 } => {
        const found = BESIDE.map(([a, b]) => field.at([at[0] + a, at[1] + b])).find((read) => read !== undefined)
        if (found === undefined) {
          const place = `${at[0].toFixed(3)}, ${at[1].toFixed(3)}`
          throw new Error(
            `Expected the pad ${pad.id} to lie on ${pad.on}, which has no surface at ${place} from ${pad.from}`,
          )
        }
        return { point: plane.body(at, found.height), normal: found.normal }
      }
      if (second === undefined) {
        const { point, normal } = on(first)
        return [pad.id, poseOf(point, [1, 0, 0], normal)]
      }
      const [from, to] = [on(first), on(second)]
      const middle = on([(first[0] + second[0]) / 2, (first[1] + second[1]) / 2])
      // A line's +y runs along it, so its +x is what lies square to that in the surface.
      const z = middle.normal
      const y = normalize(laid(sub(to.point, from.point), z), [0, 1, 0])
      return [pad.id, poseOf(middle.point, cross(y, z), z)]
    }),
  )
}
