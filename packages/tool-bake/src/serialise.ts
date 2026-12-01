import type { ShipDefinition } from '@luovi/core'

// The one canonical text of a value (ADR 0009): what the authored source's hash is taken over and what a baked module
// holds, so baking the same authored source writes the same bytes on every engine and every machine. Keys are sorted,
// arrays keep their order, every character past ASCII is escaped and numbers are written exactly.

const INDENT = '  '

/**
 * A number as ECMAScript's Number::toString writes it: the shortest decimal that reads back as the same double, which
 * the language specifies digit for digit, so every engine writes the same text. Negative zero keeps its sign.
 */
const numberText = (value: number): string => {
  if (!Number.isFinite(value)) throw new RangeError(`Expected a finite number, got ${String(value)}`)
  return Object.is(value, -0) ? '-0' : String(value)
}

/** A JSON string literal with every character past ASCII escaped, so the text is the same bytes in any encoding. */
const stringText = (value: string): string =>
  JSON.stringify(value).replace(
    /[\u007f-￿]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** An array of numbers, or of such arrays: a row of a table, written on one line. */
const isRow = (items: readonly unknown[]): boolean =>
  items.every((item) => typeof item === 'number' || (Array.isArray(item) && isRow(item)))

const text = (value: unknown, indent: string): string => {
  if (typeof value === 'number') return numberText(value)
  if (typeof value === 'string') return stringText(value)
  if (typeof value === 'boolean') return String(value)
  if (value === null) return 'null'
  const inner = indent + INDENT
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value
    if (items.length === 0) return '[]'
    if (isRow(items)) return `[${items.map((item) => text(item, inner)).join(', ')}]`
    return `[\n${items.map((item) => `${inner}${text(item, inner)},`).join('\n')}\n${indent}]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .toSorted(([a], [b]) => byCodeUnit(a, b))
    if (entries.length === 0) return '{}'
    return `{\n${entries.map(([key, item]) => `${inner}${stringText(key)}: ${text(item, inner)},`).join('\n')}\n${indent}}`
  }
  throw new TypeError(`Expected data, got a ${typeof value}`)
}

/** The canonical text of a value made of objects, arrays, strings, finite numbers, booleans and null. */
export const canonical = (value: unknown): string => text(value, '')

const HEADER = '// Written by tool-bake (pnpm bake). Do not edit: pnpm bake:check fails on any change to this file.'

/** A baked module: one ship definition, typed against the contract by a type-only import, as data imports core. */
export const bakedModule = (definition: ShipDefinition): string =>
  `${HEADER}\n// The ship authored in ./authored/.\nimport type { ShipDefinition } from '@luovi/core'\n\nexport const ship = ${canonical(definition)} satisfies ShipDefinition\n`

/** The identifier a ship's definition is imported as in the index: its id in camel case. */
const identifier = (id: string): string =>
  id.replace(/[^A-Za-z0-9]+([A-Za-z0-9])/g, (_, next: string) => next.toUpperCase())

/** The ships index, every baked definition by its id, laid out as prettier would. Ids in the order given. */
export const shipsIndex = (ids: readonly string[]): string => {
  const imports = ids.map((id) => `import { ship as ${identifier(id)} } from './${id}/baked.ts'`)
  const entries = ids.map((id) => {
    const name = identifier(id)
    return name === id ? `  ${id},` : `  '${id}': ${name},`
  })
  return [
    HEADER,
    '// Every baked ship by its id, the name of the directory it is authored in.',
    "import type { ShipDefinition } from '@luovi/core'",
    ...imports,
    '',
    'export const ships = {',
    ...entries,
    '} satisfies Readonly<Record<string, ShipDefinition>>',
    '',
  ].join('\n')
}
