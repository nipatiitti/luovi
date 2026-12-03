// The shape of a Delft hull's reference: the tank's side force runs and the lengths its coefficients are formed on.

/** One captive run: speed and leeway at full scale and the side force the tank measured, as a coefficient. */
export interface TankRun {
  /** m/s. */
  readonly speed: number
  /** Speed over sqrt(g Lref). */
  readonly froude: number
  /** Degrees, as the tank sets it. */
  readonly leewayDegrees: number
  /** Side force over (1/2) rho U^2 Lref Tmax in the tank's fresh water. */
  readonly sideForceCoefficient: number
}

export interface DelftReference {
  readonly src: string
  /** m, Lref: the waterline length the Froude numbers and coefficients are formed on. */
  readonly waterlineLength: number
  /** m, Tmax: the deepest point, keel included. */
  readonly maximumDraft: number
  readonly runs: readonly TankRun[]
}
