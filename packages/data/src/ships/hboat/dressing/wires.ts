import type { DressingInput } from '@luovi/core'
import { aftEyeBolt, forwardEyeBolt } from '../authored/mass.ts'
import { MAST_ATHWARTSHIPS, MAST_FORE_AND_AFT, MAST_LENGTH } from '../authored/rig.ts'

// The H-boat's standing rigging: backstay, shrouds and forestay. Their places are those of the wires' rods in
// authored/mass.ts; only the deck ends stand higher, on the eyes and the pin the wires are drawn to.

type Wire = NonNullable<DressingInput['wires']>[number]

/** m, the inside of an eye bolt's ring. */
export const EYE_HEIGHT = 0.02
/** m, the pin's place in the ring: pulled up against its top, with half of an 8 mm pin between. */
const PIN_HEIGHT = EYE_HEIGHT - 0.004
/** m, from the bolts' places in authored/mass.ts to the top of the plinth over them. */
const PLINTH = 0.03
/** The forestay's pin, above the deck at the place authored/mass.ts gives it. */
export const STEM_PIN: [number, number, number] = [3.47, 0, 0.835]

const SIDE = MAST_ATHWARTSHIPS / 2
const inEye = ([x, y, z]: [number, number, number]): [number, number, number] => [x, y, z + PLINTH + PIN_HEIGHT]
const turnbuckle = { kind: 'turnbuckle', length: 0.196, diameter: 0.012 } as const
const wire4mm = {
  diameter: 0.004,
  finish: 'stainless',
} satisfies Partial<Wire>
const source = {
  diameter: 'CR2022 3.5.2.9',
  ends: 'Blue Wave ST28 for the turnbuckle, half open; its body and the terminal at the other end Estimate: by eye',
  path: "authored/mass.ts, the wire's rod, its lower end raised to the pin above the deck",
  finish: '1x19 stainless, CR2022 3.5.2.9',
}

export const wires: Wire[] = [
  {
    id: 'backstayWire',
    diameter: 0.003,
    finish: 'stainless',
    path: [{ node: 'crane' }, { node: 'transom' }],
    // It ends above the deck, where the strop with the marks goes on.
    length: 9.5,
    ends: {
      start: { kind: 'swagedEye', length: 0.045, diameter: 0.0065 },
      end: { kind: 'swagedEye', length: 0.045, diameter: 0.0065 },
    },
    src: {
      diameter: 'CR2022 3.5.2.9, the least it allows',
      length: 'CR2022 3.5.2.9, the least it allows',
      path: 'The rig',
      finish: '1x19 stainless, CR2022 3.5.2.9',
      ends: 'Estimate: by eye',
    },
  },
  {
    id: 'upperShroud',
    mirror: true,
    ...wire4mm,
    path: [
      { node: 'hounds', offset: [0, SIDE + 0.004, 0] },
      // Over the spreader's tip, 0.83 m out and 0.19 m abaft the mast.
      { spar: 'mast', at: 4.22 / MAST_LENGTH, offset: [-(MAST_FORE_AND_AFT / 2 + 0.19), 0.83, 0] },
      inEye(aftEyeBolt(1)),
    ],
    ends: { start: { kind: 'tee', length: 0.04, diameter: 0.0075 }, end: turnbuckle },
    src: source,
  },
  {
    id: 'lowerShroud',
    mirror: true,
    ...wire4mm,
    path: [{ spar: 'mast', at: 4.07 / MAST_LENGTH, offset: [0, SIDE + 0.004, 0] }, inEye(forwardEyeBolt(1))],
    ends: { start: { kind: 'tee', length: 0.04, diameter: 0.0075 }, end: turnbuckle },
    src: source,
  },
  {
    id: 'forestay',
    ...wire4mm,
    // The rig's own line for the stay above the jib's head.
    lines: ['forestayTop'],
    // Up the jib's luff while the jib is set, and straight when it is not.
    path: [STEM_PIN, { sail: 'jib', edge: 'a' }, { node: 'hounds', offset: [MAST_FORE_AND_AFT / 2 + 0.004, 0, 0] }],
    ends: { start: turnbuckle, end: { kind: 'tee', length: 0.04, diameter: 0.0075 } },
    src: source,
  },
]
