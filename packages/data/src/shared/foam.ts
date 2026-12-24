// Whitecap foam: how bright it is, how fast it fades and how much of the sea it covers. Dierssen 2019's values were
// read from its full text (Front. Earth Sci. 7:14, section on field spectra, Figure 2A). The Callaghan et al. 2012 decay
// time is its Table 5, read from the full text: the area-weighted mean over all 552 breaking waves. The paper's 1.4 to
// 4.8 s is the spread of that mean between its four observation periods, not a range of single whitecaps (those ran
// from 0.2 to 10.4 s), and the decay time grew with the foam patch's area, not with the breaking wave's speed. Brumer et al. 2017's law is their fit to the combined SO GasEx and HiWinGS data
// against the 10 m neutral wind; the sea's generating wind stands in for it, which ignores atmospheric stability.
import type { CitedValue, WhitecapTable } from '@luovi/core'

/** Visible-band Lambertian reflectances of foam, dimensionless. */
export interface FoamReflectanceTable {
  /** A freshly broken whitecap, many layers of foam. */
  readonly fresh: CitedValue
  /** The thin foam a whitecap leaves as it decays. */
  readonly thin: CitedValue
  /** Averaged over a whitecap's lifetime, for coverage that is filtered rather than tracked. */
  readonly lifetime: CitedValue
}

const dierssen2019 =
  'Dierssen 2019, Front. Earth Sci. 7:14, doi:10.3389/feart.2019.00014, field spectra of whitecaps, Figure 2A'

export const foamReflectance: FoamReflectanceTable = {
  fresh: { value: 0.5, src: `${dierssen2019}: reflectance about 0.50 for Stage A whitecaps with many layers of foam` },
  thin: {
    value: 0.18,
    src: `${dierssen2019}: thin foam produced by whitecaps had about 18% reflectance in the visible wavelengths`,
  },
  lifetime: {
    value: 0.22,
    src: `${dierssen2019}, reporting Koepke 1984 (Appl. Opt. 23(11), 1816-1824): reflectance from 20 to 55% at breaking to 3 to 10% after 10 s, a time-averaged effective reflectance of whitecaps of 22%`,
  },
}

/** s, the e-folding time of a whitecap's foam area. */
export const foamDecayTime: CitedValue = {
  value: 4.2,
  src: 'Callaghan, Deane, Stokes and Ward 2012, J. Geophys. Res. 117, C09015, doi:10.1029/2012JC008147, Table 5: the effective (area-weighted mean) whitecap foam decay time over the entire data set, 4.2 s, and 1.4 to 4.8 s in the four observation periods; measured on ocean water, and section 4.3.1 expects shorter lifetimes at Baltic salinity',
}

/** W = coefficient (U10 - offset)^exponent percent of the sea surface, U10 in m/s, fitted for lowerLimit <= U10 <= upperLimit. */
export interface WhitecapCoverageTable {
  /** Percent. */
  readonly coefficient: CitedValue
  /** m/s. */
  readonly offset: CitedValue
  readonly exponent: CitedValue
  /** m/s, the lowest wind of the fitted data. */
  readonly lowerLimit: CitedValue
  /** m/s, the highest wind of the fitted data. */
  readonly upperLimit: CitedValue
}

const brumer2017 =
  'Brumer, Zappa, Brooks, Tamura, Brown, Blomquist, Fairall and Cifuentes-Lorenzen 2017, J. Phys. Oceanogr. 47(9), 2211-2235, doi:10.1175/JPO-D-17-0005.1, combined SO GasEx and HiWinGS fit W = 7.38e-2 (U10N - 4.23)^1.42 percent'

export const whitecapCoverage: WhitecapCoverageTable = {
  coefficient: { value: 0.0738, src: brumer2017 },
  offset: { value: 4.23, src: brumer2017 },
  exponent: { value: 1.42, src: brumer2017 },
  lowerLimit: { value: 4.56, src: `${brumer2017}, valid for U10N from 4.56 to 25.1 m/s` },
  upperLimit: { value: 25.1, src: `${brumer2017}, valid for U10N from 4.56 to 25.1 m/s` },
}

const leckler2013 =
  'Leckler, Ardhuin, Filipot and Mironov 2013, Ocean Modelling 70, 62-74, doi:10.1016/j.ocemod.2013.03.007'
const reulChapron = `Reul and Chapron 2003 as ${leckler2013}, section 4, states them`
const callaghan2012 = 'Callaghan, Deane, Stokes and Ward 2012, J. Geophys. Res. 117, C09015, doi:10.1029/2012JC008147'
const callaghan2024 =
  'Callaghan, Deane and Stokes 2024, J. Geophys. Res. Oceans 129, e2023JC020193, doi:10.1029/2023JC020193'

/**
 * The constants of a breaking wave's life (render-ocean whitecaps.ts). What a paper measured is cited; what no paper
 * at hand measures is flagged as an estimate and says what it was set against.
 */
export const whitecaps: WhitecapTable = {
  entrainOnsetSpeed: {
    value: 1.5,
    src: `${leckler2013}, section 3: no bubbles are generated in the breaking of short waves, C below 1.5 to 2 m/s; the lower end`,
  },
  entrainFullSpeed: {
    value: 2,
    src: `${leckler2013}, section 3: no bubbles are generated in the breaking of short waves, C below 1.5 to 2 m/s; the upper end`,
  },
  onsetSteepness: {
    value: 0.33,
    src: `Estimate: the steepness a k of the linear wave field at which the real crest reaches its limit. The limits measured on real crests are higher (a crest acceleration of 0.39 g, Chen, Jin and Yin 2017 as Donatini 2024 quotes them, and Miche 1944's a k of 0.44), since a real crest is sharper than its linear wave. Set by eye in the scenario tool against the cover of ${brumer2017}`,
  },
  crestPhaseLimit: {
    value: 1.047,
    src: `Phillips, Posner and Hansen 2001 as ${callaghan2012}, section 2.4, reports them: breaking can occur within 60 degrees of the long wave's crest`,
  },
  sustainShare: {
    value: 0.6,
    src: 'Estimate: a crest that has started to break goes on breaking well below the steepness it started at, and the breaker spreads along the crest as far as the crest stays this steep. No paper at hand measures where breaking ceases',
  },
  activePeriods: {
    value: 0.8,
    src: `${reulChapron}: the persistence time of active breaking is 0.8 T, T the period of the breaking wave`,
  },
  spreadShare: {
    value: 0.5,
    src: `Estimate: ${callaghan2024}, section 4, has breaking start on a confined part of the crest and spread along it, and Mironov 2009 as ${leckler2013} quotes him found active whitecaps to be ellipses of nearly constant eccentricity, so the spread scales with the phase speed. Neither gives the ratio`,
  },
  frontPhase: {
    value: 1.2,
    src: `Estimate: with backPhase the grown front spans 0.24 wavelengths, inside the 0.18 to 0.3 wavelengths of whitecap width ${leckler2013} fit (eq. 14, Table 1)`,
  },
  backPhase: { value: 0.3, src: 'Estimate: the front starts just behind the crest; see frontPhase' },
  layerSteepness: {
    value: 0.32,
    src: `${reulChapron}: the foam layer grows through active breaking to 0.4 c tau / 2 pi with tau = 0.8 T, which is 0.32 / k`,
  },
  reliefShare: {
    value: 0.3,
    src: 'Estimate: the air a breaking front holds swells it above the unbroken surface by about its void fraction, a third of the layer',
  },
  decayAreaCoefficient: {
    value: 2.45,
    src: `${callaghan2012}, Table 3, period II (r = 0.81, the best of the four fits): decay time = 2.45 Ao^0.39 s, Ao the patch's largest area in m^2`,
  },
  decayAreaExponent: { value: 0.39, src: `${callaghan2012}, Table 3, period II` },
  patchAreaCoefficient: {
    value: 0.23,
    src: `${callaghan2012}, Table 4, all periods (r = 0.88): Ao = 0.23 y^1.15, y the active breaking area in m^2, the distance the breaker ran times its crest length`,
  },
  patchAreaExponent: { value: 1.15, src: `${callaghan2012}, Table 4, all periods` },
  decayLimit: {
    value: 10.4,
    src: `${callaghan2012}, section 5: the decay times of the 552 whitecaps ran from 0.2 to 10.4 s; the fit is not carried past the longest one measured`,
  },
  freshLifetimeShare: {
    value: 0.667,
    src: `Monahan and Zietlow 1969 as ${callaghan2012}, section 4.3.1, reports them: salt-water whitecaps persist 50% longer than fresh-water ones of the same size`,
  },
  plateauSalinity: {
    value: 16,
    src: `Peltzer and Griffin 1988 as ${callaghan2012}, section 4.3.1, reports them: foam life grows from 0 to 16 psu and changes insignificantly above. The growth between is taken as linear, which is an estimate`,
  },
  meanWidth: {
    value: 0.18,
    src: `${leckler2013}, eq. 14 and Table 1: whitecap cover is the breaking crest length times 0.18 of the breaker's wavelength in the wave-scale parameterization (0.3 in the saturation one)`,
  },
  layerOpticalDepth: {
    value: 12,
    src: 'Estimate, by eye: a front a quarter grown is already opaque white, and foam a twentieth as thick as a grown front is a veil the water shows through',
  },
  thinSheen: { value: 0.7, src: 'Estimate, by eye: thin foam is wet bubbles that still mirror the sky and glint' },
  thickSheen: {
    value: 0.25,
    src: "Estimate, by eye: a front's many layers of foam hide most of the water's reflection",
  },
  plumePersistence: {
    value: 3,
    src: 'Estimate, by eye: the small bubbles under a whitecap keep the water pale after the surface foam has thinned',
  },
  plumeBackscattering: {
    value: 0.05,
    src: "Estimate, by eye: several times the Baltic water's own particulate backscattering, so a plume reads pale green",
  },
  laceCell: {
    value: 0.42,
    src: 'Estimate, from close photographs of decaying whitecap foam: holes a few decimetres across',
  },
}
