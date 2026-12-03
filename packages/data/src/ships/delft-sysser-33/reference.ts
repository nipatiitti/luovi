import type { DelftReference } from '../delftReference.ts'

// The tank's side force runs on Sysser 33 (DSYHS, DOI 10.4121/21501402), at full scale (x5.001), and the lengths its
// coefficients are formed on.

export const delftSysser33Reference: DelftReference = {
  src: "DSYHS: side force over 500 U^2 Lref Tmax in the tank's fresh water, scaled x5.001 by the unified physics session (h1b-holdout)",
  waterlineLength: 9.99936,
  maximumDraft: 1.33027,
  runs: [
    { speed: 2.97203, froude: 0.300077, leewayDegrees: 3.12769, sideForceCoefficient: 0.0206751 },
    { speed: 2.97203, froude: 0.300077, leewayDegrees: 5.58087, sideForceCoefficient: 0.0417185 },
    { speed: 2.97203, froude: 0.300077, leewayDegrees: 7.84897, sideForceCoefficient: 0.0632984 },
  ],
}
