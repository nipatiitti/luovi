import type { ScenarioInput } from '@luovi/core'

// The sailing day (ADR 0005, 2026-11-15 amendment): 7 m/s over 30 km in 60 m of water, gamma 1; Hs 0.63 m, Tp 3.6 s,
// where the Gulf of Finland buoy measures 3.9 s at that height from May to September.
export const sailingDay: ScenarioInput = {
  version: 2,
  seed: 2,
  environment: {
    wind: { vector10m: [7, 0] },
    depth: 60,
    sea: { generatingWind: [7, 0], fetch: 30000, gamma: 1 },
  },
  ships: [],
}
