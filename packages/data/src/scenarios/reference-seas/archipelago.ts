import type { ScenarioInput } from '@luovi/core'

// The archipelago (ADR 0005, 2026-11-15 amendment): 8 m/s over 15 km of fetch in 22 m of water, gamma 1 for the
// plateau spectra no JONSWAP fits (Bjorkqvist et al. 2019); Hs 0.48 m, Tp 3.0 s, the Suomenlinna buoy's 90th percentile
// summer day.
export const archipelago: ScenarioInput = {
  version: 2,
  seed: 1,
  environment: {
    wind: { vector10m: [8, 0] },
    depth: 22,
    sea: { generatingWind: [8, 0], fetch: 15000, gamma: 1 },
  },
  ships: [],
}
