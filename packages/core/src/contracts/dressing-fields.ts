import * as v from 'valibot'
import { ContractError } from './error.ts'

// What the files of the dressing contract share: the scalars and points every record is written in, the sources map
// with its check, and the error every rule throws. dressing.ts is the contract's one entry and says what a dressing is.

/** Part, face, finish, pad, fitting, wire and rope names are plain words, so a name never reads as a reference of another kind. */
export const name = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z][A-Za-z0-9]*$/, 'Expected a name of letters and digits, a letter first'),
)
/** A fitting and one of its ports, as a rope or a hanging block names it: `mainsheetBlock.jaw`. */
export const port = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9]*$/, 'Expected a port as fitting.port'),
)
export const text = v.pipe(v.string(), v.nonEmpty())
export const finite = v.pipe(v.number(), v.finite())
export const positive = v.pipe(v.number(), v.finite(), v.gtValue(0))
export const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
/** m, the rounding of a corner between two faces or two sides; 0 is a hard edge. */
export const radius = v.pipe(v.number(), v.finite(), v.minValue(0))
export const unit = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
/** Linear albedo: red, green, blue. */
export const ColourSchema = v.strictTuple([unit, unit, unit])

/**
 * Where a record's numbers come from, by dotted field path: 'sections.0' covers that whole section,
 * 'sections.0.outline.4.radius' one number, '*' everything no nearer key covers. Every number must be covered and
 * every key but '*' must name a field that is there.
 */
export const SourcesSchema = v.record(text, text)

/**
 * One coordinate of a point, m: a number, or a rig node's own coordinate along one body axis with the rig at rest (a
 * slide at its control's rest, a spar straight) and `plus` added to it. A part does not follow the node as it moves.
 * The node is one of the base rig, or a hull node of a sail set, which stands where it is whether the set is bent on or
 * not.
 */
export const CoordinateSchema = v.union([
  finite,
  v.strictObject({ node: text, axis: v.picklist(['x', 'y', 'z']), plus: v.optional(finite, 0) }),
])
export const Point2Schema = v.strictTuple([CoordinateSchema, CoordinateSchema])
export const Point3Schema = v.strictTuple([CoordinateSchema, CoordinateSchema, CoordinateSchema])

/** A corner of an outline: the two sides meet at `at` and the corner is rounded to `radius`. */
const CornerSchema = v.strictObject({ at: Point2Schema, radius })

/**
 * A point of an outline drawn in a plane. A bare pair is a point the outline passes through smoothly; a corner turns
 * there. Between two corners with no point between them the outline is straight. A square whose corner radius is half
 * its side is a circle, so round shapes need no form of their own.
 */
export const OutlinePointSchema = v.union(
  [Point2Schema, CornerSchema],
  'Expected a point [a, b] or a corner { at, radius }',
)

/**
 * The side a flat outline is seen from, which fixes the axis it is projected along and the two coordinates of its
 * points: [x, y] from above or below, [x, z] from port or starboard, [y, z] from ahead or astern. Projected onto a
 * surface, the outline lies on the first face of that surface it meets going away from the eye.
 */
export const ViewSchema = v.picklist(['above', 'below', 'port', 'starboard', 'ahead', 'astern'])

export const fail = (path: string, reason: string): never => {
  throw new ContractError('dressing', path, reason)
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
export const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value)

/** The fields under a value, by the key each has in a dotted path. */
export const children = (value: unknown): readonly (readonly [string, unknown])[] => {
  if (isList(value)) return value.map((child, i) => [String(i), child])
  return isRecord(value) ? Object.entries(value) : []
}

export const under = (path: string, key: string): string => (path === '' ? key : `${path}.${key}`)

/** The dotted path of every number under `value`. */
const figures = (value: unknown, path: string): readonly string[] =>
  typeof value === 'number' ? [path] : children(value).flatMap(([key, child]) => figures(child, under(path, key)))

const hasField = (value: unknown, path: readonly string[]): boolean => {
  const [key, ...rest] = path
  if (key === undefined) return true
  const child = children(value).find(([candidate]) => candidate === key)
  return child !== undefined && hasField(child[1], rest)
}

/**
 * Every number of an authored record has a source. Read from the document as written, since a default the contract
 * fills in is the contract's figure and not the ship's.
 */
export const checkSources = (written: unknown, at: string): void => {
  if (!isRecord(written) || !isRecord(written.src)) return
  const keys = Object.keys(written.src)
  for (const key of keys) {
    if (key !== '*' && !hasField(written, key.split('.'))) {
      fail(`${at}.src.${key}`, `Expected the path of a field of this record, got ${key}`)
    }
  }
  const covered = (path: string): boolean =>
    keys.some((key) => key === '*' || key === path || path.startsWith(`${key}.`))
  const fields = Object.entries(written).filter(([key]) => key !== 'src')
  const bare = fields.flatMap(([key, value]) => figures(value, key)).find((path) => !covered(path))
  if (bare !== undefined) fail(`${at}.${bare}`, "Expected a source for this figure in src, under its path or '*'")
}

/** What a record names: the name, with the path of the field that names it. */
export interface Named {
  readonly path: string
  readonly name: string
}
