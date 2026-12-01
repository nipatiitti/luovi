// The hull benchmarks' boats as HullLines. The JSON files beside this one are temporary benchmark input until the ship
// definition contract of ADR 0004 is settled (it waits for the sail model); this loader reads them through a guard so a
// malformed file fails with its path instead of reaching the hull law as a wrong type.

import type { Blade, HullLines, HullStation, SectionPoint, WaveDragCurve } from '@luovi/sim-world'
import delftSys6 from './delft-sys6.json' with { type: 'json' }
import delftSys20 from './delft-sys20.json' with { type: 'json' }
import delftSys33 from './delft-sys33.json' with { type: 'json' }
import folkboatFile from './folkboat.json' with { type: 'json' }
import hboatFile from './hboat.json' with { type: 'json' }

type Path = string

const fail = (path: Path, what: string): never => {
  throw new TypeError(`hull lines: ${path} is not ${what}`)
}

const record = (value: unknown, path: Path): object =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value : fail(path, 'an object')

const has = <K extends string>(object: object, key: K): object is Record<K, unknown> => key in object

const field = (value: unknown, key: string, path: Path): unknown => {
  const object = record(value, path)
  return has(object, key) ? object[key] : fail(`${path}.${key}`, 'present')
}

const number = (value: unknown, path: Path): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fail(path, 'a finite number')

const text = (value: unknown, path: Path): string => (typeof value === 'string' ? value : fail(path, 'a string'))

const list = <T>(value: unknown, path: Path, item: (entry: unknown, path: Path) => T): T[] =>
  Array.isArray(value) ? value.map((entry: unknown, i) => item(entry, `${path}[${String(i)}]`)) : fail(path, 'a list')

const pair = (value: unknown, path: Path): readonly [number, number] => {
  const [a, b] = list(value, path, number)
  return a !== undefined && b !== undefined ? [a, b] : fail(path, 'a pair of numbers')
}

const num = (value: unknown, key: string, path: Path): number => number(field(value, key, path), `${path}.${key}`)

const station = (value: unknown, path: Path): HullStation => ({
  x: num(value, 'x', path),
  outline: list(field(value, 'outline', path), `${path}.outline`, (p, at): SectionPoint => pair(p, at)),
})

const blade = (value: unknown, path: Path): Blade => {
  const object = record(value, path)
  const base = {
    name: text(field(object, 'name', path), `${path}.name`),
    lowerEdge: list(field(object, 'lowerEdge', path), `${path}.lowerEdge`, pair),
    halfThickness: num(object, 'halfThickness', path),
  }
  const radius = 'edgeRadius' in object ? { edgeRadius: num(object, 'edgeRadius', path) } : {}
  const hinge =
    'hinge' in object
      ? {
          hinge: {
            from: num(field(object, 'hinge', path), 'from', `${path}.hinge`),
            whole: num(field(object, 'hinge', path), 'whole', `${path}.hinge`),
          },
        }
      : {}
  return { ...base, ...radius, ...hinge }
}

const waveDrag = (value: unknown, path: Path): WaveDragCurve => ({
  length: num(value, 'length', path),
  froude: list(field(value, 'froude', path), `${path}.froude`, number),
  dragOverWeight: list(field(value, 'dragOverWeight', path), `${path}.dragOverWeight`, number),
  source: text(field(value, 'source', path), `${path}.source`),
})

interface MassItems {
  readonly mass: number
  readonly centreOfGravity: readonly [x: number, z: number]
  readonly radiiOfGyration: { readonly roll: number; readonly pitch: number; readonly yaw: number }
}

const massItems = (value: unknown, path: Path): MassItems => {
  const radii = field(value, 'radiiOfGyration', path)
  const at = `${path}.radiiOfGyration`
  return {
    mass: num(value, 'mass', path),
    centreOfGravity: pair(field(value, 'centreOfGravity', path), `${path}.centreOfGravity`),
    radiiOfGyration: { roll: num(radii, 'roll', at), pitch: num(radii, 'pitch', at), yaw: num(radii, 'yaw', at) },
  }
}

const hullLines = (value: unknown, path: Path): HullLines => ({
  stations: list(field(value, 'stations', path), `${path}.stations`, station),
  blades: list(field(value, 'blades', path), `${path}.blades`, blade),
  ...massItems(value, path),
  waveDrag: waveDrag(field(value, 'waveDrag', path), `${path}.waveDrag`),
})

/** The H-boat from her class table of offsets, with her class model's own hydrostatics to compare against. */
export interface HBoat {
  /** Lines and mass at the sailing condition; z from its sea-water waterline. */
  readonly sailing: HullLines
  /** The weighed boat's mass items. */
  readonly weighed: MassItems
  readonly reference: {
    readonly waterlineLength: number
    /** m, below the sailing waterline. */
    readonly draft: number
    /** m^3 at the sailing waterline, appendages included. */
    readonly displacementVolume: number
    /** kg/m^3, the class model's sea water. */
    readonly seaWaterDensity: number
    /** Righting arms of the weighed boat at free trim in sea water, the cabin trunk watertight. */
    readonly weighedGz: readonly { readonly heelDegrees: number; readonly gz: number }[]
  }
}

const loadHBoat = (value: unknown): HBoat => {
  const reference = field(value, 'reference', 'hboat')
  const at = 'hboat.reference'
  const weighedBoat = field(reference, 'weighedBoat', at)
  return {
    sailing: hullLines(field(value, 'sailing', 'hboat'), 'hboat.sailing'),
    weighed: massItems(field(value, 'weighed', 'hboat'), 'hboat.weighed'),
    reference: {
      waterlineLength: num(reference, 'waterlineLength', at),
      draft: num(reference, 'draft', at),
      displacementVolume: num(reference, 'displacementVolume', at),
      seaWaterDensity: num(reference, 'seaWaterDensity', at),
      weighedGz: list(field(weighedBoat, 'gz', `${at}.weighedBoat`), `${at}.weighedBoat.gz`, (entry, p) => ({
        heelDegrees: num(entry, 'heelDeg', p),
        gz: num(entry, 'gz', p),
      })),
    },
  }
}

/** A boat known by its lines and its waterline length. */
export interface Boat {
  readonly name: string
  readonly lines: HullLines
  readonly waterlineLength: number
}

/** One tank run of a Delft hull: speed and leeway at full scale and the measured side force coefficient. */
export interface TankRun {
  /** m/s. */
  readonly speed: number
  readonly froude: number
  readonly leewayDegrees: number
  /** Side force over (1/2) rho U^2 Lref Tmax in the tank's fresh water. */
  readonly sideForceCoefficient: number
}

export interface DelftHull extends Boat {
  /** m, the deepest point, keel included: the coefficient's draft. */
  readonly maximumDraft: number
  readonly runs: readonly TankRun[]
}

const loadDelft = (value: unknown, name: string): DelftHull => ({
  name,
  lines: hullLines(field(value, 'lines', name), `${name}.lines`),
  waterlineLength: num(value, 'waterlineLength', name),
  maximumDraft: num(value, 'maximumDraft', name),
  runs: list(field(value, 'runs', name), `${name}.runs`, (entry, p) => ({
    speed: num(entry, 'speed', p),
    froude: num(entry, 'froude', p),
    leewayDegrees: num(entry, 'leewayDegrees', p),
    sideForceCoefficient: num(entry, 'sideForceCoefficient', p),
  })),
})

export const hboat = (): HBoat => loadHBoat(hboatFile)

/** The H-boat's lines with the weighed boat's mass items in place of the sailing condition's. */
export const weighedHBoat = (boat: HBoat): HullLines => ({ ...boat.sailing, ...boat.weighed })

export const folkboat = (): Boat => ({
  name: 'folkboat',
  lines: hullLines(field(folkboatFile, 'lines', 'folkboat'), 'folkboat.lines'),
  waterlineLength: num(folkboatFile, 'waterlineLength', 'folkboat'),
})

/** Three hold-out hulls of the Delft series: narrow (Sysser 6), typical (20) and wide and shallow (33). */
export const delftHulls = (): readonly DelftHull[] => [
  loadDelft(delftSys6, 'sys6'),
  loadDelft(delftSys20, 'sys20'),
  loadDelft(delftSys33, 'sys33'),
]
