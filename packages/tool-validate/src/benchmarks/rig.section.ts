// The sail flow against what theory and the wind tunnel give for the plainest sail there is (ADR 0015): a rectangle
// of cloth between two posts. The targets are not the model's own numbers: thin-aerofoil theory and Helmbold's formula
// for the lift slope, less what a measured flat plate has let go by 4 degrees, Marchaj's measured maximum lift for a
// 10% cambered section, Hoerner's plate and Theodorsen's lift of a plunging plate. The blind spot: the section constants are fitted to Milgram's sections of
// 12% to 18% camber, and no gate here holds the law to a section it was not fitted to but Marchaj's.

import { parseRig, TICKS_PER_SECOND } from '@luovi/core'
import { PI, cos, sin, sqrt } from '@luovi/core/math'
import type { Benchmark, Gate, Measurement } from '../harness/types.ts'
import { run, startRig, tunnelConstants, type TunnelConstants } from './rigs/run.ts'
import { wingRig } from './rigs/wing.ts'

const DEGREE = PI / 180
const WIND = 10
const CHORD = 2
/** A span this long leaves the middle of the wing in two-dimensional flow. */
const LONG = 200
/** Cloth 2.63% longer than the chord bellies to 10% of it: an arc's length is 1 + 8/3 of the camber squared. */
const CAMBERED = CHORD * (1 + (8 / 3) * 0.1 * 0.1)
const SECONDS = 10

/** Lift and drag coefficients of the wing with its chord turned `degrees` to the wind. */
const polar = (air: TunnelConstants, degrees: number, span: number, girth: number): { lift: number; drag: number } => {
  const bench = startRig(parseRig(wingRig(degrees * DEGREE, span, CHORD, girth)), air, 8, 0)
  const load = run(bench, [-WIND, 0, 0], SECONDS)
  const scale = 0.5 * air.airDensity * WIND * WIND * span * CHORD
  // The cloth trails toward +y, so its lift is toward -y.
  return { lift: -load.force[1] / scale, drag: -load.force[0] / scale }
}

const TICK = 1 / TICKS_PER_SECOND
/** omega c / (2 V), where yachts pitching in waves sit (Gerhardt, Flay and Richards 2011; Persson et al. 2024). */
const REDUCED_FREQUENCY = 0.5
const PLUNGE_SPEED = 0.3

/**
 * The swing of the long flat wing's lift as its hull is moved from side to side, over what the same change of
 * incidence would give held still.
 */
const plungeResponse = (air: TunnelConstants): number => {
  const degrees = 4
  const bench = startRig(parseRig(wingRig(degrees * DEGREE, LONG, CHORD, CHORD)), air, 8, 0)
  const wind = (_points: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < out.length; i += 3) {
      out[i] = -WIND
      out[i + 1] = 0
      out[i + 2] = 0
    }
  }
  const rate = (2 * WIND * REDUCED_FREQUENCY) / CHORD
  const period = (2 * PI) / rate
  const settle = Math.round(SECONDS / TICK)
  const ticks = settle + Math.round((6 * period) / TICK)
  let inPhase = 0
  let outOfPhase = 0
  for (let tick = 0; tick < ticks; tick += 1) {
    const time = tick * TICK
    const speed = PLUNGE_SPEED * cos(rate * time)
    bench.motion.velocity[1] = speed
    bench.stepper.step(bench.state, bench.controls, bench.motion, wind, TICK, 16, bench.loads)
    bench.motion.position[1] = (bench.motion.position[1] ?? 0) + speed * TICK
    if (tick < settle) continue
    inPhase += (bench.loads.force[1] ?? 0) * cos(rate * time)
    outOfPhase += (bench.loads.force[1] ?? 0) * sin(rate * time)
  }
  const swing = (2 * sqrt(inPhase * inPhase + outOfPhase * outOfPhase)) / (ticks - settle)
  const scale = 0.5 * air.airDensity * WIND * WIND * LONG * CHORD
  const held = polar(air, degrees + 0.5, LONG, CHORD).lift - polar(air, degrees - 0.5, LONG, CHORD).lift
  return swing / scale / ((held / DEGREE) * (PLUNGE_SPEED / WIND))
}

const gates: readonly Gate[] = [
  // Against thin-aerofoil theory, C_L = 2 pi sin(alpha): a thin plate with a sharp edge has begun to let go at 4
  // degrees and carries 0.91 of it (Boutet, Dimitriadis and Amandolese 2020, J. Fluids Struct. 93, 102852, table 7).
  { id: 'lift-slope-2d', unit: '1', kind: 'relative', target: 0.92, tolerance: 0.05 },
  // Against Helmbold 1942, dC_L/dalpha = 2 pi AR / (2 + sqrt(AR^2 + 4)): the downwash leaves the plate at a smaller
  // angle to its own flow, so it has let go a little less than in two dimensions.
  { id: 'lift-slope-ar6', unit: '1', kind: 'relative', target: 0.94, tolerance: 0.05 },
  // Marchaj, Aero-Hydrodynamics of Sailing: 1.75 for a 10% cambered sail section; the fit sits about a tenth under,
  // as it does under Milgram's deeper sections past 12 degrees (see sailAero.ts).
  { id: 'max-lift-10-percent', unit: '1', kind: 'band', min: 1.5, max: 1.9 },
  // Theodorsen 1935, NACA Report 496: at a reduced frequency of 0.5 the wake a plunging plate sheds leaves it 0.60 of
  // the lift swing a slow change of incidence would give, the air it carries along counted in. Persson, Larsson and
  // Finnsgard 2024, Ocean Eng. 299, 117311, figure 26, found about a half for a whole sail plan pitching.
  { id: 'plunge-lift-swing', unit: '1', kind: 'relative', target: 0.6, tolerance: 0.1 },
  // Hoerner 1965, Fluid-Dynamic Drag, chapter 3: 1.17 to 1.2 for a plate square to the flow.
  { id: 'drag-square-on', unit: '1', kind: 'relative', target: 1.2, tolerance: 0.05 },
  // Cloth has no front: the wind on the other face gives the mirrored force.
  { id: 'other-face', unit: '1', kind: 'band', min: -1e-9, max: 1e-9 },
]

const measure = (air: TunnelConstants): Measurement => {
  const small = 4
  const flat2d = polar(air, small, LONG, CHORD)
  // The wing stands on the plane no air crosses, half of a wing twice as long: 3 chords high is aspect ratio 6.
  const flat6 = polar(air, small, 3 * CHORD, CHORD)
  const helmbold = (2 * PI * 6) / (2 + sqrt(6 * 6 + 4))
  let best = 0
  let bestAt = 0
  const details: Record<string, number | string>[] = []
  for (const degrees of [8, 10, 12, 14, 16, 20, 30]) {
    const point = polar(air, degrees, LONG, CAMBERED)
    details.push({ incidence: degrees, lift: point.lift, drag: point.drag })
    if (point.lift > best) {
      best = point.lift
      bestAt = degrees
    }
  }
  const square = polar(air, 90, LONG, CHORD)
  const front = polar(air, 10, LONG, CAMBERED)
  const back = polar(air, -10, LONG, CAMBERED)
  return {
    values: {
      'lift-slope-2d': flat2d.lift / (2 * PI * sin(small * DEGREE)),
      'lift-slope-ar6': flat6.lift / (helmbold * small * DEGREE),
      'plunge-lift-swing': plungeResponse(air),
      'max-lift-10-percent': best,
      'drag-square-on': square.drag,
      'other-face': front.lift + back.lift,
    },
    logs: { 'max-lift-at-degrees': bestAt, 'flat-ar6-drag': flat6.drag },
    details,
  }
}

export const benchmark: Benchmark = {
  id: 'rig.section',
  step: 3,
  tier: 'quick',
  scenario: null,
  gates,
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(tunnelConstants(harness)),
}
