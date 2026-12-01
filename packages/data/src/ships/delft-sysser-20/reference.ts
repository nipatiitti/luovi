import type { DelftReference } from '../delftReference.ts'

// The tank's side force runs on Sysser 20 (DSYHS, DOI 10.4121/21501402), at full scale (x6.25), and the lengths its
// coefficients are formed on.

export const delftSysser20Reference: DelftReference = {
  src: "DSYHS: side force over 500 U^2 Lref Tmax in the tank's fresh water, scaled x6.25 by the unified physics session (h1b-holdout)",
  waterlineLength: 10,
  maximumDraft: 2.21375,
  runs: [
    { speed: 3.4675, froude: 0.350092, leewayDegrees: 3.03955, sideForceCoefficient: 0.0312231 },
    { speed: 3.47, froude: 0.350344, leewayDegrees: 4.55114, sideForceCoefficient: 0.0460754 },
    { speed: 1.9825, froude: 0.200161, leewayDegrees: 10.1034, sideForceCoefficient: 0.10818 },
  ],
}
