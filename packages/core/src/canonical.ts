import { fnv1a32 } from './hash.ts'

// The one canonical text of a value (ADR 0009): what the authored source's hash and the definition hash are taken over
// and what a baked module holds, so the same value writes the same bytes on every engine and every machine. Keys are
// sorted, arrays keep their order, every character past ASCII is escaped and numbers are written exactly.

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

/** FNV-1a 32 over a value's canonical text: a ship definition's hash, which a load report and a state header carry. */
export const canonicalHash = (value: unknown): number => fnv1a32(canonical(value))
