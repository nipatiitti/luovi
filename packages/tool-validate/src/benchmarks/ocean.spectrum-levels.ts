// The spectrum's slope against a measurement, the blind spot ocean.band-hs and ocean.tail-variance name: both take the
// spectrum as their target, so a wrong formula passes them. Here the target is written out from the paper and the
// spectrum is read through waveSpectrum only.
//
// Gated: the mean square slope of the waves at least as long as Banner's shortest against Cox and Munk's total. The
// rear face and the short waves' level are not gated: the spectrum is built from Donelan's and Banner's laws with the
// cited constants in `data`, so a gate that writes the same law out again holds nothing the citation does not. Logged
// only: the slope of everything the renderer draws, down to 1 cm, where no paper in hand measures the spectrum and the
// two light-wind seas still exceed Cox and Munk (ADR 0005, 2026-12-01 amendment).

import { ceil, exp, log, TWO_PI } from '@luovi/core/math'
import { defaultCascadeLayout, type SeaDescription, waveSpectrum, windProfile } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { measureEachSea, REFERENCE_SEA_NAMES, type ReferenceSea } from './reference-seas.ts'

// Cox and Munk 1954, clean surface: total mean square slope 0.003 + 5.12e-3 U, U in m/s at 12.5 m. Their slopes include
// the capillary waves, so the waves longer than MEASURED_WAVELENGTH alone must stay below it.
const COX_MUNK_INTERCEPT = 0.003
const COX_MUNK_SLOPE = 0.00512
const COX_MUNK_HEIGHT = 12.5

// The shortest wave of the stereo photographs of Banner, Jones and Trinder 1989, m: the spectrum is measured down to
// here and extrapolated below.
const MEASURED_WAVELENGTH = 0.2

// The slope integral runs in ln k, where the spectrum's power laws are smooth; 256 intervals per e-fold leave the
// trapezoid's error far below a percent.
const INTERVALS_PER_E_FOLD = 256
// Below a tenth of the peak wavenumber the spectrum's exponential has left nothing.
const LOWEST_PEAK_FRACTION = 0.1

/** The integral of k^2 times the omnidirectional density from far below the peak to `outer`, the mean square slope. */
const slopeVariance = (sea: SeaDescription, outer: number): number => {
  const spectrum = waveSpectrum(sea)
  const inner = LOWEST_PEAK_FRACTION * sea.peakWavenumber
  const span = log(outer / inner)
  const intervals = ceil(span * INTERVALS_PER_E_FOLD)
  const step = span / intervals
  let sum = 0
  for (let i = 0; i <= intervals; i += 1) {
    const k = inner * exp(i * step)
    // k^2 psi dk = k^3 psi d(ln k).
    sum += (i === 0 || i === intervals ? 0.5 : 1) * k * k * k * spectrum.omnidirectional(k)
  }
  return sum * step
}

const measureSea = (harness: Harness, name: string, scenario: unknown): Measurement => {
  harness.load(scenario)
  const sea = harness.sea
  if (sea === null) throw new Error(`${name}: the reference sea loaded as flat water`)
  const { peakFrequency, windSpeed } = sea.spectrum
  const forcing = (windSpeed * sea.peakWavenumber) / peakFrequency

  const layout = defaultCascadeLayout(sea)
  const shortest = layout?.kOuter[layout.count - 1] ?? sea.cutWavenumber
  const drawn = slopeVariance(sea, shortest)
  const measuredWaves = slopeVariance(sea, TWO_PI / MEASURED_WAVELENGTH)
  const z0 = harness.effectiveScenario.environment.wind.z0.value
  const coxMunk = COX_MUNK_INTERCEPT + COX_MUNK_SLOPE * windSpeed * windProfile(z0)(COX_MUNK_HEIGHT)

  return {
    values: { [`${name}.slopeOfMeasuredWaves`]: measuredWaves / coxMunk },
    logs: {
      [`${name}.windOverPeakSpeed`]: forcing,
      [`${name}.slopeVarianceDrawn`]: drawn,
      [`${name}.slopeVarianceCoxMunk`]: coxMunk,
      [`${name}.slopeVarianceOverCoxMunk`]: drawn / coxMunk,
      [`${name}.shortestWaveDrawn`]: TWO_PI / shortest,
    },
  }
}

const slopeGate = (name: ReferenceSea): Gate => ({
  id: `${name}.slopeOfMeasuredWaves`,
  unit: '1',
  kind: 'band',
  min: 0,
  max: 1,
})

export const benchmark: Benchmark = {
  id: 'ocean.spectrum-levels',
  step: 1,
  tier: 'quick',
  // Each sea is loaded in turn by measure.
  scenario: null,
  gates: REFERENCE_SEA_NAMES.map(slopeGate),
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) =>
    measureEachSea({ measuredWavelength: MEASURED_WAVELENGTH }, (name, scenario) =>
      measureSea(harness, name, scenario),
    ),
}
