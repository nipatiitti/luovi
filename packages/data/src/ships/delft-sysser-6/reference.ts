import type { DelftReference } from '../delftReference.ts'

// The tank's side force runs on Sysser 6 (DSYHS, DOI 10.4121/21501402), at full scale (x6.25), and the lengths its
// coefficients are formed on.

export const delftSysser6Reference: DelftReference = {
  src: "DSYHS: side force over 500 U^2 Lref Tmax in the tank's fresh water, scaled x6.25 by the unified physics session (h1b-holdout)",
  waterlineLength: 10,
  maximumDraft: 2.43275,
  runs: [
    { speed: 3.4675, froude: 0.350092, leewayDegrees: 3.43363, sideForceCoefficient: 0.0372063 },
    { speed: 1.9825, froude: 0.200161, leewayDegrees: 5.25639, sideForceCoefficient: 0.0549568 },
    { speed: 1.9825, froude: 0.200161, leewayDegrees: 11.6388, sideForceCoefficient: 0.133309 },
  ],
}
