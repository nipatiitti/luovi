/** Linear RGB reflectance, 0 to 1 per channel. */
export type Albedo = readonly [number, number, number]

/**
 * Render settings of a ship's picture: the paint, cloth and metal she is drawn in and how finely her round parts are
 * drawn. They change the picture and nothing the simulation computes, so the host owns them and may override any field;
 * none of them is physics, so none lives in `data`.
 */
export interface RenderShipSettings {
  /** The hull above the design waterline and the end of its sides. */
  readonly topsides: Albedo
  /** The hull below the design waterline, and the blades. */
  readonly bottom: Albedo
  /** The flat deck between the sheers. */
  readonly deck: Albedo
  readonly sails: Albedo
  readonly spars: Albedo
  readonly lines: Albedo
  /**
   * The share of the sunlight on one face of a sail that its other face gives off, so a sail seen from the shaded side
   * still glows as cloth does against the light.
   */
  readonly sailTranslucency: number
  /** m: lines carry no diameter in the rig contract, so the picture gives them one. */
  readonly lineDiameter: number
  /** Facets round a spar or a line. */
  readonly roundSides: number
  /** Pieces each strip of a sail is drawn in across its chord, along the arc its section has. */
  readonly sailSegments: number
  /** Samples along a blade's chord besides the corners of its lower edge, which its thickness form is drawn with. */
  readonly bladeSamples: number
}

/** White topsides, a dark blue bottom, a light grey deck, off-white sails, anodised aluminium spars and pale rope. */
export const defaultRenderShipSettings: RenderShipSettings = {
  topsides: [0.8, 0.8, 0.78],
  bottom: [0.03, 0.05, 0.1],
  deck: [0.5, 0.5, 0.46],
  sails: [0.78, 0.76, 0.7],
  spars: [0.45, 0.46, 0.48],
  lines: [0.55, 0.5, 0.4],
  sailTranslucency: 0.35,
  lineDiameter: 0.01,
  roundSides: 12,
  sailSegments: 8,
  bladeSamples: 24,
}
