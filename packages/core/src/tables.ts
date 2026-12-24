import type { CitedValue } from './cited.ts'

// The shapes of the data tables the renderers read as well. Renderers may not import data, so the tool hands them data's
// tables, and the one shape lives here where both can name it.

/** One value per rendering channel, in the order of `wavelengths`: red, green, blue. */
export type Rgb = readonly [number, number, number]

export interface AtmosphereTable {
  /** nm, the wavelength each RGB channel is evaluated at. */
  readonly wavelengths: CitedValue<Rgb>
  /** W m^-2 nm^-1 at the top of the atmosphere. */
  readonly solarIrradiance: CitedValue<Rgb>
  /** rad, the Sun's apparent angular radius. */
  readonly sunAngularRadius: CitedValue
  /** m, the planet's radius: the bottom of the atmosphere. */
  readonly bottomRadius: CitedValue
  /** m, the radius of the top of the atmosphere. */
  readonly topRadius: CitedValue
  /** m^-1 at sea level; Rayleigh extinction equals scattering (no absorption by air molecules). */
  readonly rayleighScattering: CitedValue<Rgb>
  /** m, the exponential density profile's scale height for air molecules. */
  readonly rayleighScaleHeight: CitedValue
  /** m^-1 at sea level, wavelength independent (Angstrom exponent 0). */
  readonly mieScattering: CitedValue
  /** m^-1 at sea level, wavelength independent. */
  readonly mieExtinction: CitedValue
  /** m, the exponential density profile's scale height for aerosols. */
  readonly mieScaleHeight: CitedValue
  /** Asymmetry parameter of the Cornette-Shanks phase function, dimensionless. */
  readonly mieAsymmetry: CitedValue
  /** m^2 per molecule, the ozone absorption cross-section at each wavelength. */
  readonly ozoneCrossSection: CitedValue<Rgb>
  /** Dobson units, the total ozone column. */
  readonly ozoneColumn: CitedValue
  /** molecules m^-2 per Dobson unit. */
  readonly dobsonUnit: CitedValue
  /** m, the altitude of the tent profile's peak ozone density. */
  readonly ozonePeakAltitude: CitedValue
  /** m, the tent profile's half width: density falls linearly to zero this far above and below the peak. */
  readonly ozoneHalfWidth: CitedValue
  /** Lambertian albedo of the ground below the atmosphere, dimensionless, used for its multiple-scattering bounce. */
  readonly groundAlbedo: CitedValue<Rgb>
}

export interface WaterOpticsTable {
  /** Real refractive index of the water relative to air, dimensionless, at 550 nm. */
  readonly refractiveIndex: CitedValue
  /** nm, the wavelength of each RGB channel: the atmosphere table's, red, green, blue. */
  readonly wavelengths: CitedValue<Rgb>
  /** m^-1, absorption by pure water at `wavelengths`. */
  readonly pureWaterAbsorption: CitedValue<Rgb>
  /** nm, where the CDOM absorption below is stated. */
  readonly cdomReferenceWavelength: CitedValue
  /** m^-1, CDOM absorption at the reference wavelength: a_cdom(lambda) = a_ref exp(-S (lambda - lambda_ref)). */
  readonly cdomAbsorption: CitedValue
  /** nm^-1, the exponential spectral slope S of the CDOM absorption. */
  readonly cdomSlope: CitedValue
  /** m^-1, backscattering by water and particles, wavelength independent. */
  readonly backscattering: CitedValue
}

/** Total mean square slope = intercept + slope U, U in m/s at windHeight. */
export interface CoxMunkTable {
  readonly intercept: CitedValue
  readonly slope: CitedValue
  /** m above the mean sea level */
  readonly windHeight: CitedValue
}

/**
 * The constants of a breaking wave's life (render-ocean whitecaps.ts): which waves entrain air, how steep a crest must
 * be to break, how its front travels and grows, and how the foam and the bubble plume it leaves decay. Phases are
 * radians of the breaking wave, zero at its crest and positive down its forward face.
 */
export interface WhitecapTable {
  /** m/s, the phase speed below which a breaker entrains no air and leaves no foam. */
  readonly entrainOnsetSpeed: CitedValue
  /** m/s, the phase speed from which a breaker makes a full whitecap. */
  readonly entrainFullSpeed: CitedValue
  /** The local steepness a k of the linear field at which a crest starts to break. */
  readonly onsetSteepness: CitedValue
  /** rad, how far in phase from the dominant wave's crest a crest may still start to break. */
  readonly crestPhaseLimit: CitedValue
  /** The share of the onset steepness a crest must keep for its breaker to run on and to spread along it. */
  readonly sustainShare: CitedValue
  /** Periods of the breaking wave its active breaking lasts. */
  readonly activePeriods: CitedValue
  /** The speed a breaker spreads along its crest at, as a share of the wave's phase speed. */
  readonly spreadShare: CitedValue
  /** rad the fully grown front covers ahead of the crest. */
  readonly frontPhase: CitedValue
  /** rad the front covers behind the crest. */
  readonly backPhase: CitedValue
  /** The thickness of a fully grown front's foam layer times the wavenumber of its wave. */
  readonly layerSteepness: CitedValue
  /** The share of the foam layer's thickness that stands above the unbroken surface. */
  readonly reliefShare: CitedValue
  /** s, the foam decay time of a patch of 1 m^2. */
  readonly decayAreaCoefficient: CitedValue
  /** The power of the patch's largest area (m^2) its decay time grows with. */
  readonly decayAreaExponent: CitedValue
  /** m^2, the largest foam area of a breaker whose active breaking area is 1 m^2. */
  readonly patchAreaCoefficient: CitedValue
  /** The power of the active breaking area (m^2) the largest foam area grows with. */
  readonly patchAreaExponent: CitedValue
  /** s, the longest foam decay time. */
  readonly decayLimit: CitedValue
  /** How long fresh-water foam lasts, as a share of sea-water foam's life. */
  readonly freshLifetimeShare: CitedValue
  /** psu, the salinity from which foam lasts as long as on the ocean. */
  readonly plateauSalinity: CitedValue
  /** The mean whitecap width, active and decaying foam together, as a share of the breaking wave's length. */
  readonly meanWidth: CitedValue
  /** The optical depth of a fully grown front's foam layer: how many times over it hides the water under it. */
  readonly layerOpticalDepth: CitedValue
  /** The share of the water's own reflection that still shows on thin foam. */
  readonly thinSheen: CitedValue
  /** The share of the water's own reflection that still shows on a front's thick foam. */
  readonly thickSheen: CitedValue
  /** How many times longer than the foam above it a bubble plume shows. */
  readonly plumePersistence: CitedValue
  /** 1/m, the backscattering a fresh bubble plume adds to the water. */
  readonly plumeBackscattering: CitedValue
  /** m, the cell of the foam's lace, the holes a decaying patch opens into. */
  readonly laceCell: CitedValue
}
