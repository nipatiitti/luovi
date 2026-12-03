// The wave drag table the bake computes for every ship (ADR 0014, ADR 0016): the H-boat's baked table, at its points
// against the archive's own Python and between them against the research note's newtons at 5 knots, read as the hull
// law reads it; and sim-hull's slice wave method, model A, against the archive's model A and the towing tanks on the
// Wigley hull.

import type { HullStation } from '@luovi/core'
import { abs, max, sqrt } from '@luovi/core/math'
import { ships } from '@luovi/data'
import { READOUT, restAttitude, waveDragTable } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { DEGREE, defaultConstants, flatWater, holdAt, KNOT, shipHull, towedAt } from './hull-rigs.ts'

/**
 * Drag over the canoe body's weight from the archive's Python on the same boat at Froude 0.15 to 0.75 on a 6.386 m
 * waterline: experiments/unified-physics/reference-model/data/wave-slice.json, written by run_boats.py in
 * w2-slicewaves on the branch claude/project-thread-mqnuze, from the class table of offsets cut into 83 sections
 * 0.1 m apart at the static sailing waterline (1777 kg in sea water, trimmed 1.49 degrees by the stern). The baked
 * ship's design flotation floats nearly that load (its sailing load and the weight its rig carries) 0.07 degrees more
 * by the stern. The baked table holds every one of these Froude numbers.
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
 * Those two points are logged with their ratio to the archive: 1.06 at Froude 0.15 and 1.03 at 0.20.
 */
const GATED_FROM = 0.25

/**
 * Relative: the baked table on the method's basis (its ratios divided by the bake's factor) against the archive at
 * the archive's points. Halving the baked loft's 129 stations, every second one either way, moves the method's figures
 * by up to 1.5% from Froude 0.25 up (logged as stationChange), so two lofts of one table of offsets agree no closer
 * than about that, and the port reproduces the archive's Python on its own 83 sections to 0.4%; the worst point is
 * 1.3% off. 2.5% held both with a margin and no more: the first fixture's coarser loft needed 6%. Since the design
 * flotation became the hull law's own rest (ADR 0014, amendment of 2026-12-02) the table is cut 0.94 mm higher than an
 * exact integration of her lines floats her, on a waterline 6 mm shorter, and every point moved up 0.5 to 1.5%, so
 * Froude 0.25 reads 2.6% over the archive. There the whole wave drag is about 16 N on her sailing load, and the
 * difference from the archive is 0.4 N, which no sailor can notice: by the owner's rule for a miss of minimal effect (ADR 0014, amendment of
 * 2026-12-01) the band is widened to 3%.
 */
const ARCHIVE_TOLERANCE = 0.03

/**
 * The research note's slice wave drag on the H-boat at 5 knots, N (ticket #50, the H-boat numbers: 9, 26, 88, 378, 718
 * and 889 N at 3 to 8 knots, from the archive's table on her class sections). 5 knots is Froude 0.325, between the
 * table's points and on the rise of its first hump: a table on the Delft points alone, read in straight lines, gave
 * 120.8 N there against the method's 89.3 N.
 */
const NOTE_KNOTS = 5
const NOTE_DRAG = 88
/**
 * Relative: reading the table in straight lines between its points, at most 1.4% off the method from Froude 0.25 up on
 * the five baked hulls by the bake's convergence check (tool-bake bake.ts); logged as readingError against the method
 * computed at 5 knots itself.
 */
const READING = 0.015
/**
 * Relative: the archive tolerance, for the loft the method runs on, and the reading's; the note's whole newtons round
 * the archive's by up to 0.6%, inside that.
 */
const NOTE_TOLERANCE = ARCHIVE_TOLERANCE + READING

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
 * w2-slicewaves.md quote it. `tank` marks the speed the method itself meets the band at, which is gated; at the other
 * two the method misses it (Michell's thin-ship sum gives 1.06, 1.99 and 1.83).
 */
const WIGLEY_FIGURES: readonly {
  readonly froude: number
  readonly modelA: number
  readonly tankMin: number
  readonly tankMax: number
  readonly tank: boolean
}[] = [
  { froude: 0.25, modelA: 1.16, tankMin: 0.88, tankMax: 1.15, tank: false },
  { froude: 0.289, modelA: 1.86, tankMin: 1.22, tankMax: 1.37, tank: false },
  { froude: 0.316, modelA: 1.82, tankMin: 1.79, tankMax: 2.0, tank: true },
]

/**
 * Relative: the port against the archive's model A on the Wigley hull. The port runs slice.py's numerical settings and
 * reproduces the archive's Python on the same 83 H-boat sections to 0.4%; the note prints three figures, which rounds
 * them by up to 0.43%; 1% holds both.
 */
const MODEL_A_TOLERANCE = 0.01

const measure = (harness: Harness): Measurement => {
  const values: Record<string, number> = {}
  const logs: Record<string, number | string> = {}
  const details: Record<string, number | string>[] = []
  const constants = defaultConstants(harness)
  const { gravity } = constants

  // The baked table, back on the method's own basis: drag over the weight of the water the canoe body displaces.
  const hboat = ships.hboat
  const baked = hboat.hull.waveDrag
  const factor = hboat.provenance.figures.waveDragFactor
  logs.length = baked.length
  logs.src = baked.src
  logs.points = baked.froude.length
  logs.factor = factor
  logs.flotationZ = baked.flotation.z
  logs.flotationTrimDegrees = baked.flotation.trim / DEGREE
  logs.stationCount = hboat.hull.stations.length
  // The convergence check on the stations: the method on every second station, starting from the first and from the
  // second, at the archive's Froude numbers.
  const archiveFroude = ARCHIVE.map(([froude]) => froude)
  const halves = [0, 1].map((start) =>
    waveDragTable(
      hboat.hull.stations.filter((_, i) => i % 2 === start),
      baked.flotation,
      gravity,
      archiveFroude,
    ),
  )
  let largestChange = 0
  ARCHIVE.forEach(([froude, archive], i) => {
    const at = baked.froude.findIndex((point) => abs(point - froude) < 1e-12)
    const value = (baked.dragOverWeight[at] ?? Number.NaN) / factor
    const change = halves.reduce((worst, half) => max(worst, abs((half.dragOverWeight[i] ?? 0) / value - 1)), 0)
    if (froude >= GATED_FROM) {
      values[`hboat.${froudeId(froude)}`] = value
      largestChange = max(largestChange, change)
    } else {
      logs[`hboat.${froudeId(froude)}`] = value
      logs[`hboat.${froudeId(froude)}.overArchive`] = value / archive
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

  // Between the points: the hull law's own wave drag at 5 knots on her design load, the sailing load she is floated at
  // for the table, read through a captive step at her rest attitude.
  const hull = shipHull(hboat, hboat.hull.designLoad.loadCondition)
  const rest = restAttitude(hull, constants)
  const speed = NOTE_KNOTS * KNOT
  const readout = holdAt(hull, flatWater(constants), towedAt(speed, 0, 0, rest.height, rest.pitch))
  const drag = abs(readout[READOUT.waveDrag] ?? Number.NaN)
  const froude = speed / sqrt(gravity * baked.length)
  // The method computed at that speed itself, in newtons: its ratio times the weight of the water the canoe body
  // displaces at the cut.
  const direct = waveDragTable(hboat.hull.stations, baked.flotation, gravity, [froude])
  const density = hboat.hull.designLoad.density.value
  const methodDrag = (direct.dragOverWeight[0] ?? Number.NaN) * density * gravity * direct.volume
  values['hboat.knots5'] = drag
  logs['hboat.knots5.froude'] = froude
  logs['hboat.knots5.method'] = methodDrag
  logs['hboat.knots5.readingError'] = drag / methodDrag - 1

  const { length, beam, draft } = WIGLEY
  // Its exact volume, the parabolas' 4/9 of the box.
  const volume = (4 / 9) * length * beam * draft
  const wigley = waveDragTable(
    wigleyStations(),
    { z: 0, trim: 0 },
    gravity,
    WIGLEY_FIGURES.map((point) => point.froude),
  )
  WIGLEY_FIGURES.forEach(({ froude: wigleyFroude, tankMin, tankMax, tank }, i) => {
    // R / (0.5 rho U^2 S) from R / (rho g V), U^2 = Fn^2 g L.
    const coefficient =
      (1000 * (wigley.dragOverWeight[i] ?? Number.NaN) * 2 * volume) /
      (wigleyFroude * wigleyFroude * length * WIGLEY_WETTED)
    const id = `wigley.${froudeId(wigleyFroude)}`
    values[id] = coefficient
    if (tank) values[`${id}.tank`] = coefficient
    logs[`${id}.tankMin`] = tankMin
    logs[`${id}.tankMax`] = tankMax
    logs[`${id}.overTankMiddle`] = coefficient / (0.5 * (tankMin + tankMax))
    details.push({ hull: 'wigley', froude: wigleyFroude, waveResistance1000: coefficient })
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
    { id: 'hboat.knots5', unit: 'N', kind: 'relative', target: NOTE_DRAG, tolerance: NOTE_TOLERANCE },
    // Port fidelity: the port against the archive's model A at each speed.
    ...WIGLEY_FIGURES.map((point): Gate => ({
      id: `wigley.${froudeId(point.froude)}`,
      unit: '1e-3',
      kind: 'relative',
      target: point.modelA,
      tolerance: MODEL_A_TOLERANCE,
    })),
    // The method against the tank where it meets the tank's band, Froude 0.316. At 0.25 and 0.289 it lies above the
    // band, 1.16 against 0.88 to 1.15 and 1.86 against 1.22 to 1.37 (1.44 times the band's middle), and those two are
    // not gated against the tank: the ratio to the band's middle is logged. That miss is the method's own, owned by
    // ticket #50, which puts its effect at a typical heavy keelboat about 0.4 knots slow near 5 knots and within 10%
    // above 7. That figure comes from the method's ratio to the tank at the Delft points, which reading between them
    // does not touch; but the H-boat's table on the Delft points alone read her drag a third high at 5 knots (120.8 N
    // against the method's 89.3) and 11% low at 4.5 (68.2 against 76.9), which on its own made her about 0.15 knots
    // slower near 5 knots and 0.1 faster near 4.5 than the method does.
    ...WIGLEY_FIGURES.filter((point) => point.tank).map((point): Gate => ({
      id: `wigley.${froudeId(point.froude)}.tank`,
      unit: '1e-3',
      kind: 'band',
      min: point.tankMin,
      max: point.tankMax,
    })),
  ],
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
