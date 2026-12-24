import type { WhitecapTable } from '@luovi/core'
import type { SeaDescription } from '@luovi/sim-world'

// A breaking wave as the sea draws it: an event with a life, run on the water by the breaker field (foam.ts).
//
// The wave field is read at a handful of wave scales: the CPU band as one, and each tail cascade split into crest bands
// of under two octaves (tail.ts). A scale is an analytic signal: its steepness field s = sum a k cos(theta) and the
// slope g, s's Riesz transform, give the local wave's steepness a k = |(s, g)| and its phase atan2(|g|, s), zero at
// the crest. Longer waves steepen the short ones riding their crests by (1 + their steepness)^2 (Longuet-Higgins and
// Stewart 1960), so short waves break mostly on long crests.
//
// A crest starts to break where its local steepness passes the onset. From there the breaker is state, not a reading of
// the wave field: it rides its crest, spreads along it, and thickens through its active life of a fixed share of the
// wave's period (Reul and Chapron 2003). Under its front the water takes on foam and a bubble plume, which stay on that
// water and decay at a rate set by the size of the breaker (Callaghan et al. 2012), not by its period. Waves too slow
// to entrain air leave nothing (Leckler et al. 2013).

/** Crest bands per cascade, long band first (tail.ts). */
export const CREST_BANDS = 2

/** One wave scale as the breaker field reads it. */
export interface BreakerScale {
  /** The variance of the scale's steepness field, half the mean square of the local steepness a k. */
  readonly variance: number
  /** rad/m, the scale's steepness-weighted mean wavenumber. */
  readonly wavenumber: number
  /** rad/s, the frequency of that wave. */
  readonly frequency: number
  /** The share of a full whitecap's foam the scale's breakers make: 0 for waves too slow to entrain air. */
  readonly aeration: number
  /** 1/s, the rate the foam of the scale's breakers decays at. */
  readonly decayRate: number
  /** m, how far a fully grown front of the scale stands above the unbroken surface. */
  readonly relief: number
}

/** A statistic of one wave scale: its steepness variance and mean wavenumber. */
export interface ScaleStatistics {
  readonly variance: number
  readonly wavenumber: number
}

const smoothstep = (low: number, high: number, x: number): number => {
  const u = Math.min(1, Math.max(0, (x - low) / (high - low)))
  return u * u * (3 - 2 * u)
}

/** The CPU band's statistics as one wave scale. */
export const bandStatistics = (sea: SeaDescription): ScaleStatistics => {
  const { count, k, amplitude } = sea.components
  let variance = 0
  let weighted = 0
  for (let i = 0; i < count; i += 1) {
    const steepness = 0.5 * ((k[i] ?? 0) * (amplitude[i] ?? 0)) ** 2
    variance += steepness
    weighted += steepness * (k[i] ?? 0)
  }
  return { variance, wavenumber: variance > 0 ? weighted / variance : sea.peakWavenumber }
}

/**
 * How long foam lasts in water of `salinity` (psu) as a share of its life on the ocean: fresh water's share at 0,
 * rising to 1 at the plateau salinity.
 */
const salinityShare = (salinity: number, whitecaps: WhitecapTable): number => {
  const fresh = whitecaps.freshLifetimeShare.value
  return fresh + (1 - fresh) * Math.min(1, Math.max(0, salinity / whitecaps.plateauSalinity.value))
}

/**
 * What a breaker of each wave scale does, from the scale's wave alone. The breaker runs `activePeriods` of its period,
 * so it covers that share of its wavelength; its crest length is taken equal to that run, which makes the active
 * breaking area the run squared. Callaghan et al. 2012's two fits carry that area to the patch's largest foam area and
 * the area to the foam's decay time.
 */
export const breakerScales = (
  sea: SeaDescription,
  scales: readonly ScaleStatistics[],
  whitecaps: WhitecapTable,
  salinity: number,
): BreakerScale[] =>
  scales.map(({ variance, wavenumber }) => {
    const frequency = Math.sqrt(sea.gravity * wavenumber * Math.tanh(wavenumber * sea.depth))
    const speed = frequency / wavenumber
    const run = (whitecaps.activePeriods.value * 2 * Math.PI) / wavenumber
    const patch = whitecaps.patchAreaCoefficient.value * (run * run) ** whitecaps.patchAreaExponent.value
    const decay = Math.min(
      whitecaps.decayAreaCoefficient.value * patch ** whitecaps.decayAreaExponent.value,
      whitecaps.decayLimit.value,
    )
    return {
      variance,
      wavenumber,
      frequency,
      aeration:
        variance > 0 ? smoothstep(whitecaps.entrainOnsetSpeed.value, whitecaps.entrainFullSpeed.value, speed) : 0,
      decayRate: 1 / (decay * salinityShare(salinity, whitecaps)),
      relief: (whitecaps.reliefShare.value * whitecaps.layerSteepness.value) / wavenumber,
    }
  })
