import type { ScenarioInput } from '@luovi/core'

// The gulf (ADR 0005, 2026-11-15 amendment): 12 m/s over 115 km in 60 m of water, gamma 1; Hs 2.13 m, Tp 6.7 s, a sea
// exceeded 1.5% of summer time in the Gulf of Finland.
export const gulf: ScenarioInput = {
  version: 2,
  seed: 3,
  environment: {
    wind: { vector10m: [12, 0] },
    depth: 60,
    sea: { generatingWind: [12, 0], fetch: 115000, gamma: 1 },
  },
  ships: [],
}
