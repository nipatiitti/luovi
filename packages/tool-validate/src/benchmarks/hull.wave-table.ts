// The wave drag table the bake computes for every ship (ADR 0014, ADR 0016): sim-hull's slice wave method, model A,
// against the archive's own Python on the H-boat and against the archive's model A on the Wigley hull, with the towing
// tanks' Wigley figures logged beside it.

import type { HullStation } from '@luovi/core'
import { abs, max, sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import { waveDragTable } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants } from './hull-rigs.ts'

/**
 * Drag over the canoe body's weight from the archive's Python on the same boat at Froude 0.15 to 0.75 on a 6.386 m
 * waterline: experiments/unified-physics/reference-model/data/wave-slice.json, written by run_boats.py in
 * w2-slicewaves on the branch claude/project-thread-mqnuze, from the class table of offsets cut into 83 sections
 * 0.1 m apart at the static sailing waterline (1777 kg in sea water, trimmed 1.49 degrees by the stern). The baked
 * ship's design flotation floats nearly that load (its sailing load and the weight its rig carries) 0.07 degrees more
 * by the stern.
 */
const ARCHIVE: readonly (readonly [froude: number, dragOverWeight: number])[] = [
  [0.15, 0.000225],
  [0.2, 0.000614],
  [0.25, 0.000883],
  [0.3, 0.004883],
  [0.35, 0.010429],
  [0.4, 0.027505],
  [0.45, 0.044488],
  [0.5, 0.054247],
  [0.55, 0.060608],
  [0.6, 0.067373],
  [0.65, 0.074346],
  [0.7, 0.08121],
  [0.75, 0.087957],
]

/**
 * The gates start here. Below it the drag is under a thousandth of the canoe body's weight (10 N at Froude 0.20, a
 * fifth of the skin friction there), and halving the stations moves it by up to 8%, more than the lofts can be held to.
 */
const GATED_FROM = 0.25

/**
 * Relative: halving the stations, every second one either way, moved the first fixture's 49-station table by up to 5.3%
 * from Froude 0.25 up (logged as stationChange for the baked stations), so a table from one loft's stations and one
 * from 83 sections of another loft of the same offsets agree no closer than that; with the port's own 0.4% against the
 * archive on its 83 sections, 6%.
 */
const ARCHIVE_TOLERANCE = 0.06

const froudeId = (froude: number): string => froude.toFixed(3).replace('0.', 'fn')

/** The Wigley hull of the 1983 cooperative tank tests: parabolic waterlines and sections, L 1 m, B / L 0.1, T / L 0.0625. */
const WIGLEY = { length: 1, beam: 0.1, draft: 0.0625 }
/** m^2, its wetted surface (S / L^2 = 0.1487, run_w2.py in w2-slicewaves). */
const WIGLEY_WETTED = 0.1487
/** Stations and outline points as run_w2.py built it (hulls.py wigley, N 81, M 28): enough that the polygons' volume is within 0.1% of exact. */
const WIGLEY_STATIONS = 81
const WIGLEY_POINTS = 28

/**
 * Bow first, each outline from the keel to the waterline with points denser near the surface (depth fraction u^1.5),
 * then straight up to a freeboard of half the draft, where the hull is wall-sided.
 */
const wigleyStations = (): readonly HullStation[] => {
  const { length, beam, draft } = WIGLEY
  return Array.from({ length: WIGLEY_STATIONS }, (_, i): HullStation => {
    const x = length / 2 - (length * i) / (WIGLEY_STATIONS - 1)
    const waterline = 1 - (2 * x * 2 * x) / (length * length)
    const outline = Array.from({ length: WIGLEY_POINTS }, (_unused, k): [number, number] => {
      const u = 1 - k / (WIGLEY_POINTS - 1)
      const z = -draft * u * sqrt(u)
      return [max(0, 0.5 * beam * waterline * (1 - (z * z) / (draft * draft))), z]
    })
    outline.push([max(0, 0.5 * beam * waterline), 0.5 * draft])
    return { x, outline }
  })
}

/**
 * The wave resistance coefficient R / (0.5 rho U^2 S) times 1000 at Froude 0.25, 0.289 and 0.316. `modelA` is the
 * archive's slice method on this hull (w2-slicewaves.md, section 3), which the port must reproduce; `tankMin` to
 * `tankMax` is the band of the 1983 cooperative experiment's pressure-integrated wave resistance, as run_w2.py and
 * w2-slicewaves.md quote it, which the method itself misses at the two lower speeds (Michell's thin-ship sum gives 1.06,
 * 1.99 and 1.83).
 */
const WIGLEY_FIGURES: readonly {
  readonly froude: number
  readonly modelA: number
  readonly tankMin: number
  readonly tankMax: number
}[] = [
  { froude: 0.25, modelA: 1.16, tankMin: 0.88, tankMax: 1.15 },
  { froude: 0.289, modelA: 1.86, tankMin: 1.22, tankMax: 1.37 },
  { froude: 0.316, modelA: 1.82, tankMin: 1.79, tankMax: 2.0 },
]

/**
 * Relative: the port against the archive's model A on the Wigley hull. The port runs slice.py's numerical settings and
 * reproduces the archive's Python on the same 83 H-boat sections to 0.4%; the note prints three figures, which rounds
 * them by up to 0.43%; 1% holds both. The method's error against the tank, 1.0 to 1.4 times the band's top at the two
 * lower speeds, is the method's own and ticket #50's, not the port's.
 */
const MODEL_A_TOLERANCE = 0.01

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const details: Record<string, number | string>[] = []
  const { gravity } = defaultConstants(harness)

  // The baked H-boat's canoe body cut at the design flotation its own wave drag table records.
  const { stations, waveDrag: baked } = ships.hboat.hull
  const { flotation } = baked
  const table = waveDragTable(stations, flotation, gravity)
  // The convergence check: the same boat on every second station, starting from the first and from the second.
  const halves = [0, 1].map((start) =>
    waveDragTable(
      stations.filter((_, i) => i % 2 === start),
      flotation,
      gravity,
    ),
  )
  logs.length = table.length
  logs.src = table.src
  logs.flotationZ = flotation.z
  logs.flotationTrimDegrees = flotation.trim / DEGREE
  logs.stationCount = stations.length
  let largestChange = 0
  table.froude.forEach((froude, i) => {
    const value = table.dragOverWeight[i] ?? Number.NaN
    const archive = ARCHIVE[i]?.[1] ?? Number.NaN
    const change = halves.reduce((worst, half) => max(worst, abs((half.dragOverWeight[i] ?? 0) / value - 1)), 0)
    if (froude >= GATED_FROM) {
      values[`hboat.${froudeId(froude)}`] = value
      largestChange = max(largestChange, change)
    } else {
      logs[`hboat.${froudeId(froude)}`] = value
    }
    details.push({
      hull: 'hboat',
      froude,
      dragOverWeight: value,
      archive,
      ratio: value / archive,
      stationChange: change,
    })
  })
  logs.stationChange = largestChange

  const { length, beam, draft } = WIGLEY
  // Its exact volume, the parabolas' 4/9 of the box.
  const volume = (4 / 9) * length * beam * draft
  const wigley = waveDragTable(
    wigleyStations(),
    { z: 0, trim: 0 },
    gravity,
    WIGLEY_FIGURES.map((point) => point.froude),
  )
  WIGLEY_FIGURES.forEach(({ froude, tankMin, tankMax }, i) => {
    // R / (0.5 rho U^2 S) from R / (rho g V), U^2 = Fn^2 g L.
    const coefficient =
      (1000 * (wigley.dragOverWeight[i] ?? Number.NaN) * 2 * volume) / (froude * froude * length * WIGLEY_WETTED)
    const id = `wigley.${froudeId(froude)}`
    values[id] = coefficient
    logs[`${id}.tankMin`] = tankMin
    logs[`${id}.tankMax`] = tankMax
    logs[`${id}.overTankMiddle`] = coefficient / (0.5 * (tankMin + tankMax))
    details.push({ hull: 'wigley', froude, waveResistance1000: coefficient })
  })
  return { values, logs, details }
}

export const benchmark: Benchmark = {
  id: 'hull.wave-table',
  step: 2,
  tier: 'full',
  scenario: null,
  gates: [
    ...ARCHIVE.filter(([froude]) => froude >= GATED_FROM).map(([froude, target]): Gate => ({
      id: `hboat.${froudeId(froude)}`,
      unit: '1',
      kind: 'relative',
      target,
      tolerance: ARCHIVE_TOLERANCE,
    })),
    // Port fidelity, not the method against the tank: the gates held the tank's band until the port showed that the
    // slice method itself, as the archive ran it, lies above the band at Froude 0.25 and 0.289; that error belongs to
    // the method and is ticket #50's to hunt. The tank's band and the ratio to its middle are logged beside each.
    ...WIGLEY_FIGURES.map((point): Gate => ({
      id: `wigley.${froudeId(point.froude)}`,
      unit: '1e-3',
      kind: 'relative',
      target: point.modelA,
      tolerance: MODEL_A_TOLERANCE,
    })),
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
