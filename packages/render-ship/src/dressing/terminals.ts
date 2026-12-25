import type { Dressing, DressingWire } from '@luovi/core'
import type { Mesh, Vec3 } from '../mesh.ts'
import { defaultFittingDetail, disc, type FittingDetail, loop, oblong, rod, slab } from './hardware.ts'
import { meshOf } from './painted.ts'
import type { Hand } from './solved.ts'
import { type Face, mirrorFaces } from './surface.ts'

// The terminals of a dressing's wires as meshes, each in its own frame, m: the origin at the wire's end, which is the
// middle of the pin or the seat the terminal bears on; +x along the wire toward its other end, so the terminal lies
// from 0 to its length and the wire comes out of it there; +y the pin's axis, which the solver lays level and square
// to the wire; +z square to both. No pose is in a vertex. A terminal is of its wire's finish throughout.

type Terminal = NonNullable<DressingWire['ends']['start']>

/**
 * A terminal's length and diameter in diameters of its wire, for where the dressing gives none. The diameter is the
 * sleeve's that is pressed on the wire, and of a turnbuckle its body's.
 */
const PROPORTIONS: Readonly<Record<Terminal['kind'], { readonly length: number; readonly diameter: number }>> = {
  // Estimate: a sleeve grips some ten diameters of wire and its neck to the head takes two more; sleeves in the
  // makers' tables stand near twice their wire, 6.35 mm on 3 mm and 7.5 mm on 4 mm.
  tee: { length: 12, diameter: 2 },
  // Estimate: the same sleeve behind an eye five diameters long.
  swagedEye: { length: 16, diameter: 2 },
  // A closed-body turnbuckle half open: the Sta-Lok ST28 the H-boat's designers read is 162 mm closed and 230 mm open
  // from pin to wire on 4 mm wire, 196 mm between them. Estimate for its body: theirs, 12 mm on that wire, by eye.
  turnbuckle: { length: 49, diameter: 3 },
}

/** A terminal's length along the wire and its diameter, m: as authored, or from the wire's diameter. */
export const terminalSize = (
  wire: number,
  terminal: Terminal,
): { readonly length: number; readonly diameter: number } => ({
  length: terminal.length ?? PROPORTIONS[terminal.kind].length * wire,
  diameter: terminal.diameter ?? PROPORTIONS[terminal.kind].diameter * wire,
})

/** Estimate: the corners of a turned part are broken to a quarter of its radius. */
const BREAK = 0.25
/**
 * A swaged eye's ring in diameters of its sleeve: the bore, and the thickness of the metal round it. Estimate: the
 * H-boat designers' backstay eye, a bore of 8 mm and 5 mm of metal on a 6.5 mm sleeve.
 */
const EYE = { bore: 1.2, rod: 0.75 }
/** The bar of a tee's head, in diameters of its sleeve from end to end. Estimate: by eye, 17 mm on a 7.5 mm sleeve. */
const TEE_HEAD = 2.25
/**
 * A turnbuckle's fork and studs in diameters of its wire. The thread, the pin and the gap between the tines are the
 * ST28's on 4 mm wire: a 5/16 inch thread, a 7.7 mm pin and a 7.9 mm gap. Estimate: tines three quarters of the wire
 * thick.
 */
const FORK = { stud: 2, pin: 2, gap: 2, tine: 0.75 }
/**
 * Where a turnbuckle's parts end, as shares of its length from the pin: the fork, then a stud into the body, the body,
 * and the stud that carries the sleeve on the wire. Estimate: by eye, from a closed-body turnbuckle half open.
 */
const TURNBUCKLE = { fork: 0.15, bodyFrom: 0.24, bodyTo: 0.7 }

const ORIGIN: Vec3 = [0, 0, 0]
const ALONG = { point: ORIGIN, direction: [1, 0, 0] } as const
const PIN = { point: ORIGIN, direction: [0, 1, 0] } as const

/** A sleeve on the wire and a ring on its end, the ring's plane square to the pin through it. */
const swagedEye = (length: number, diameter: number, detail: FittingDetail): Face[] => {
  const [inner, metal] = [(EYE.bore * diameter) / 2, (EYE.rod * diameter) / 2]
  // The sleeve starts in the middle of the ring's metal, so the two are one piece.
  const neck = Math.min(inner + metal, length)
  return [
    ...loop(ORIGIN, PIN.direction, inner + metal, metal, detail),
    ...disc(ALONG, diameter / 2, [neck, length], (BREAK * diameter) / 2, detail, false),
  ]
}

/** A sleeve on the wire with a bar across its end, which lies in the cup of a backing plate on a spar. */
const tee = (length: number, diameter: number, detail: FittingDetail): Face[] => {
  const reach = (TEE_HEAD * diameter) / 2
  const bar: Vec3[] = [
    [0, -reach, 0],
    [0, reach, 0],
  ]
  return [
    ...rod(bar, false, diameter / 2, [0, 0, 1], detail),
    ...disc(ALONG, diameter / 2, [0, length], (BREAK * diameter) / 2, detail, false),
  ]
}

/** A fork on its pin, a stud, the body, and the stud whose far end is pressed on the wire. */
const turnbuckle = (wire: number, length: number, diameter: number, detail: FittingDetail): Face[] => {
  const [stud, pin, tine] = [(FORK.stud * wire) / 2, (FORK.pin * wire) / 2, FORK.tine * wire]
  const inside = (FORK.gap * wire) / 2
  const outside = inside + tine
  const forkEnd = TURNBUCKLE.fork * length
  // A tine is as wide as two pins, so there is half a pin of metal round the pin; it runs that far past the pin too.
  const cheek = oblong([forkEnd / 2 - pin, 0], [1, 0], [forkEnd + 2 * pin, 4 * pin], 2 * pin)
  // The tines join where the lug between them has had room for its round end: two pins behind the pin.
  const crotch = Math.min(4 * pin, forkEnd)
  const [bodyFrom, bodyTo] = [TURNBUCKLE.bodyFrom * length, TURNBUCKLE.bodyTo * length]
  return [
    ...disc(PIN, pin, [-outside - pin / 2, outside + pin / 2], (BREAK * pin) / 2, detail),
    ...slab(cheek, 'port', [inside, outside], BREAK * tine, detail),
    ...slab(cheek, 'port', [-outside, -inside], BREAK * tine, detail),
    ...disc(ALONG, outside, [crotch, forkEnd], BREAK * outside, detail),
    ...disc(ALONG, stud, [forkEnd, bodyFrom], 0, detail, false),
    ...disc(ALONG, diameter / 2, [bodyFrom, bodyTo], (BREAK * diameter) / 2, detail),
    ...disc(ALONG, stud, [bodyTo, length], BREAK * stud, detail, false),
  ]
}

const drawn = (wire: number, terminal: Terminal, detail: FittingDetail): Face[] => {
  const { length, diameter } = terminalSize(wire, terminal)
  switch (terminal.kind) {
    case 'swagedEye':
      return swagedEye(length, diameter, detail)
    case 'tee':
      return tee(length, diameter, detail)
    case 'turnbuckle':
      return turnbuckle(wire, length, diameter, detail)
  }
}

export interface TerminalMesh {
  /** The wire's. */
  readonly id: string
  readonly end: 'start' | 'end'
  readonly kind: Terminal['kind']
  /** 1 as written; -1 the mirror image, whose mesh is the written one reflected in its own frame's y. */
  readonly hand: Hand
  /** The sail set its wire is rigged with, drawn when that set is bent on; undefined when it is always there. */
  readonly sailSet: string | undefined
  readonly mesh: Mesh
}

/**
 * One mesh for each terminal of each wire and hand, placed each frame by the pose `solveWires` gives it. `finishes` is
 * the expanded structure's list, so a terminal's material is the index its wire's finish has on the structure:
 * `materialBase` plus the finish's place in the dressing.
 */
export const expandWires = (
  dressing: Dressing,
  finishes: readonly { readonly name: string }[],
  options: { readonly detail?: FittingDetail; readonly materialBase?: number } = {},
): readonly TerminalMesh[] => {
  const detail = options.detail ?? defaultFittingDetail
  const materialBase = options.materialBase ?? 0
  return dressing.wires.flatMap((wire) => {
    const finish = finishes.findIndex(({ name }) => name === wire.finish)
    if (finish < 0) throw new Error(`Expected the finish ${wire.finish} of ${wire.id} among the dressing's finishes`)
    const { id, sailSet } = wire
    const hands: readonly Hand[] = wire.mirror ? [1, -1] : [1]
    return (['start', 'end'] as const).flatMap((end) => {
      const terminal = wire.ends[end]
      if (terminal === undefined) return []
      const faces = drawn(wire.diameter, terminal, detail)
      return hands.map((hand): TerminalMesh => {
        const painted = [{ faces: hand === 1 ? faces : mirrorFaces(faces), finish }]
        return { id, end, kind: terminal.kind, hand, sailSet, mesh: meshOf(painted, materialBase) }
      })
    })
  })
}
