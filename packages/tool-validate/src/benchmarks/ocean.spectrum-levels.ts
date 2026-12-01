// The spectrum's levels against measurements, the blind spot ocean.band-hs and ocean.tail-variance name: both take the
// spectrum as their target, so a wrong formula passes them. Here the targets are written out from the papers and the
// spectrum is read through waveSpectrum only.
//
// Gated: the rear face inside the range Donelan, Hamilton and Hui measured, the short waves' level along the wind
// against Banner's, and the mean square slope of the waves at least as long as Banner's shortest against Cox and
// Munk's total. Logged only: the slope of everything the renderer draws, down to 1 cm, where no paper in hand measures
// the spectrum and the two light-wind seas still exceed Cox and Munk (ADR 0005, 2026-12-01 amendment).

import { ceil, exp, log, pow, powInt, TWO_PI } from '@luovi/core/math'
import { defaultCascadeLayout, type SeaDescription, waveSpectrum, windProfile } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { measureEachSea, REFERENCE_SEA_NAMES, type ReferenceSea } from './reference-seas.ts'

// Donelan, Hamilton and Hui 1985 (eq. 8.2 and 12.4 of the 1983 manuscript): S = alpha g^2 omega^-4 omega_p^-1
// exp(-(omega_p / omega)^4), alpha = 0.006 (U / c_p)^0.55, measured for 1.5 < omega / omega_p < 3.5. Sampled at 2.5,
// the middle of that range, where every reference sea is deep water.
const REAR_FACE_COEFFICIENT = 0.006
const REAR_FACE_EXPONENT = 0.55
const REAR_FACE_RATIO = 2.5

// Cox and Munk 1954, clean surface: total mean square slope 0.003 + 5.12e-3 U, U in m/s at 12.5 m. Their slopes include
// the capillary waves, so the waves longer than MEASURED_WAVELENGTH alone must stay below it.
const COX_MUNK_INTERCEPT = 0.003
const COX_MUNK_SLOPE = 0.00512
const COX_MUNK_HEIGHT = 12.5

// Banner 1990, eq. 2.12, from the stereo photographs of Banner, Jones and Trinder 1989: along the dominant direction
// k^4 F = 0.5e-4 with k in cycles per metre, at wavelengths of 0.2 to 1.6 m and independent of the wind. In rad/m the
// level is (2 pi)^2 times that.
const BANNER_LEVEL = 0.5e-4 * TWO_PI * TWO_PI
const BANNER_WAVELENGTH = 0.5
// The shortest wave of Banner's photographs, m: the spectrum is measured down to here and extrapolated below.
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
  const spectrum = waveSpectrum(sea)
  const { peakFrequency, windSpeed, meanDirection } = sea.spectrum
  const g = sea.gravity

  // The frequency density from the wavenumber one: S = psi / (d omega / d k), and in deep water d omega / d k is
  // omega / 2k with k = omega^2 / g.
  const omega = REAR_FACE_RATIO * peakFrequency
  const k = (omega * omega) / g
  const density = (spectrum.omnidirectional(k) * 2 * k) / spectrum.frequency(k)
  const forcing = (windSpeed * sea.peakWavenumber) / peakFrequency
  const measured =
    (REAR_FACE_COEFFICIENT *
      pow(forcing, REAR_FACE_EXPONENT) *
      g *
      g *
      powInt(omega, -4) *
      exp(-powInt(REAR_FACE_RATIO, -4))) /
    peakFrequency

  const layout = defaultCascadeLayout(sea)
  const shortest = layout?.kOuter[layout.count - 1] ?? sea.cutWavenumber
  const drawn = slopeVariance(sea, shortest)
  const measuredWaves = slopeVariance(sea, TWO_PI / MEASURED_WAVELENGTH)
  const z0 = harness.effectiveScenario.environment.wind.z0.value
  const coxMunk = COX_MUNK_INTERCEPT + COX_MUNK_SLOPE * windSpeed * windProfile(z0)(COX_MUNK_HEIGHT)

  const short = TWO_PI / BANNER_WAVELENGTH
  const alongWind = powInt(short, 4) * spectrum.directional(short, meanDirection)

  return {
    values: {
      [`${name}.rearFace`]: density / measured,
      [`${name}.alongWindLevel`]: alongWind / BANNER_LEVEL,
      [`${name}.slopeOfMeasuredWaves`]: measuredWaves / coxMunk,
    },
    logs: {
      [`${name}.windOverPeakSpeed`]: forcing,
      [`${name}.slopeVarianceDrawn`]: drawn,
      [`${name}.slopeVarianceCoxMunk`]: coxMunk,
      [`${name}.slopeVarianceOverCoxMunk`]: drawn / coxMunk,
      [`${name}.shortestWaveDrawn`]: TWO_PI / shortest,
    },
  }
}

const rearFaceGate = (name: ReferenceSea): Gate => ({
  id: `${name}.rearFace`,
  unit: '1',
  kind: 'relative',
  target: 1,
  // The law itself is a fit through scattered spectra; 2% only says the sea carries it and not JONSWAP's lower tail.
  tolerance: 0.02,
})

const alongWindGate = (name: ReferenceSea): Gate => ({
  id: `${name}.alongWindLevel`,
  unit: '1',
  kind: 'relative',
  target: 1,
  // Banner gives the level as about 0.5e-4; 2% says the sea carries it, not that the sea is known that well.
  tolerance: 0.02,
})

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
  gates: REFERENCE_SEA_NAMES.flatMap((name) => [rearFaceGate(name), alongWindGate(name), slopeGate(name)]),
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) =>
    measureEachSea({ rearFaceRatio: REAR_FACE_RATIO, bannerWavelength: BANNER_WAVELENGTH }, (name, scenario) =>
      measureSea(harness, name, scenario),
    ),
}
