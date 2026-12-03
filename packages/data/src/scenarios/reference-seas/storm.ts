import type { ScenarioInput } from '@luovi/core'

// The storm (ADR 0005, 2026-11-15 amendment): 27 m/s over 194 km in 120 m of water, gamma left to JONSWAP's mean 3.3
// that sim-world applies; Hs 7.2 m, Tp 10.5 s, the Bothnian Sea storm Aapeli, which measured 8.1 m.
export const storm: ScenarioInput = {
  version: 2,
  seed: 4,
  environment: {
    wind: { vector10m: [27, 0] },
    depth: 120,
    sea: { generatingWind: [27, 0], fetch: 194000 },
  },
  ships: [],
}
