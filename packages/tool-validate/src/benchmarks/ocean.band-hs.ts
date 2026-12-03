// The band's realised significant height against the spectrum it encodes (spec #26, Testing Decisions): the water query
// sampled over space and time on each reference sea, compared with 4 sqrt(m0_band) integrated here from waveSpectrum,
// which is the target rather than an internal (public-surfaces 5.3). The blind spot is stated there: a wrong spectrum
// formula passes this gate, so the formula is checked by review against the data citations.

import { abs, PI, sqrt, TWO_PI } from '@luovi/core/math'
import { type SeaDescription, waveSpectrum } from '@luovi/sim-world'
import type { Benchmark, Gate, Harness, Measurement } from '../harness/types.ts'
import { gridPoints, measureEachSea, REFERENCE_SEA_NAMES, type ReferenceSea } from './reference-seas.ts'

// One minute of sea, sampled every 100 ticks. A wave whose period is seconds has barely moved in a sixtieth of one, so
// neighbouring ticks repeat the same sample; the 4096 grid points of each snapshot carry the average, and the snapshots
// spread it over the minute.
const SAMPLED_TICKS = 3600
const TICKS_BETWEEN_SAMPLES = 100

// The polar trapezoid for m0_band: the k step resolves the JONSWAP peak (width about 0.14 k_p for sigma 0.07, since
// omega goes as sqrt k) with a hundred points at a cut ratio of 3, and the spreading is smooth and periodic in theta,
// where the trapezoid converges geometrically. The benchmark checks the claim by halving both steps.
const K_INTERVALS = 2048
const THETA_INTERVALS = 256
const CONVERGENCE_LIMIT = 0.001

// The surface-only cost the #4 spectrum research measured: 200 points, N = 32, three passes, Node 26 on an M1 Pro.
const RESEARCH_MICROSECONDS = 147
const RESEARCH_POINTS = 200

/** m0 below k_s: the trapezoid in k over [0, k_s] times the periodic trapezoid in theta over the full circle. */
export const bandIntegral = (sea: SeaDescription, kIntervals: number, thetaIntervals: number): number => {
  const spectrum = waveSpectrum(sea)
  const dk = sea.cutWavenumber / kIntervals
  const dTheta = TWO_PI / thetaIntervals
  let sum = 0
  for (let i = 1; i <= kIntervals; i += 1) {
    const k = i * dk
    let ring = 0
    for (let j = 0; j < thetaIntervals; j += 1) ring += spectrum.directional(k, -PI + j * dTheta)
    // F k dk dtheta; k = 0 contributes nothing and the cut itself is the trapezoid's half-weight end.
    sum += (i === kIntervals ? 0.5 : 1) * ring * k
  }
  return sum * dk * dTheta
}

const measureSea = (harness: Harness, name: string, scenario: unknown, points: Float64Array): Measurement => {
  harness.load(scenario)
  const before = harness.timing
  const sea = harness.sea
  if (sea === null) throw new Error(`${name}: the reference sea loaded as flat water`)

  const fine = bandIntegral(sea, K_INTERVALS, THETA_INTERVALS)
  const coarse = bandIntegral(sea, K_INTERVALS / 2, THETA_INTERVALS / 2)
  const convergence = abs(fine - coarse) / fine
  if (!(convergence < CONVERGENCE_LIMIT)) {
    throw new Error(`${name}: m0_band moved by ${String(convergence)} when its steps were halved, so it is no target`)
  }

  const count = points.length / 3
  const out = new Float64Array(count * 4)
  // Summed per tick, then across ticks, so no partial sum mixes magnitudes far apart.
  let sum = 0
  let sumSquares = 0
  const snapshots = SAMPLED_TICKS / TICKS_BETWEEN_SAMPLES
  for (let t = 0; t < snapshots; t += 1) {
    harness.step(TICKS_BETWEEN_SAMPLES)
    harness.environment.water(harness.tick, points, out)
    let tickSum = 0
    let tickSquares = 0
    for (let p = 0; p < count; p += 1) {
      const eta = out[4 * p] ?? 0
      tickSum += eta
      tickSquares += eta * eta
    }
    sum += tickSum
    sumSquares += tickSquares
  }
  const samples = count * snapshots
  const mean = sum / samples
  // About the sample mean: the choppy surface at fixed world points sits below the mean level by about lambda sum k A^2 / 2.
  const variance = sumSquares / samples - mean * mean

  // The harness's timing runs across all three seas, so this sea's share is the difference since its load.
  const after = harness.timing
  const ticks = after.ticks - before.ticks
  const stepMs = after.stepMs - before.stepMs
  const waterCalls = after.waterCalls - before.waterCalls
  const waterMs = after.waterMs - before.waterMs
  const microsecondsPerCall = (1000 * waterMs) / waterCalls
  return {
    values: { [`${name}.hs`]: sqrt(variance / fine) },
    logs: {
      [`${name}.hsRealised`]: 4 * sqrt(variance),
      [`${name}.hsSpectrum`]: 4 * sqrt(fine),
      [`${name}.m0Band`]: fine,
      [`${name}.m0BandHalvedChange`]: convergence,
      [`${name}.seaBandVariance`]: sea.bandVariance,
      [`${name}.meanHeight`]: mean,
      [`${name}.seed`]: sea.seed,
      [`${name}.cutRatio`]: sea.block.cutRatio,
      [`${name}.cutWavenumber`]: sea.cutWavenumber,
      [`${name}.cutWavelength`]: TWO_PI / sea.cutWavenumber,
      [`${name}.peakWavenumber`]: sea.peakWavenumber,
      [`${name}.components`]: sea.components.count,
      [`${name}.choppiness`]: sea.choppiness,
      [`${name}.choppinessAuthored`]: sea.block.choppiness,
      [`${name}.contraction`]: sea.contraction,
      // The foam's solved breaking threshold and the coverage it aims at, logged so a sea-state build reports both.
      [`${name}.breakingThreshold`]: sea.breakingThreshold,
      [`${name}.targetCoverage`]: sea.targetCoverage,
      [`${name}.msPerTick`]: (stepMs + waterMs) / ticks,
      [`${name}.microsecondsPerWaterCall`]: microsecondsPerCall,
      [`${name}.microsecondsPer200Points`]: (microsecondsPerCall * RESEARCH_POINTS) / count,
    },
  }
}

const measure = (harness: Harness): Measurement => {
  // At the mean level.
  const points = gridPoints(0)
  return measureEachSea(
    {
      researchMicrosecondsPer200Points: RESEARCH_MICROSECONDS,
      gridPoints: points.length / 3,
      ticks: SAMPLED_TICKS,
      ticksBetweenSamples: TICKS_BETWEEN_SAMPLES,
    },
    (name, scenario) => measureSea(harness, name, scenario, points),
  )
}

const hsGate = (name: ReferenceSea): Gate => ({
  id: `${name}.hs`,
  unit: '1',
  kind: 'relative',
  target: 1,
  tolerance: 0.05,
})

export const benchmark: Benchmark = {
  id: 'ocean.band-hs',
  step: 1,
  tier: 'full',
  // Each sea is loaded in turn by measure.
  scenario: null,
  gates: REFERENCE_SEA_NAMES.map(hsGate),
  // eslint-disable-next-line @typescript-eslint/require-await -- measure is async for modules that read files; this one only computes
  measure: async (harness) => measure(harness),
}
