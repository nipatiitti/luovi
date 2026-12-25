import type { Albedo } from './colour.ts'
import type { RopeStyle } from './ropes.ts'

/** How a surface reflects light off its face, besides the colour it scatters back from within. */
export interface Finish {
  /** How rough the face is, from 0, a mirror, to 1, matt: the square root of the GGX distribution's width. */
  readonly roughness: number
  /** The share of light the face reflects seen square on: about 0.04 for paint, gelcoat, cloth and rope. */
  readonly reflectance: number
  /** A metal reflects in its own colour, the albedo, and scatters nothing back from within. */
  readonly metal: boolean
}

/** The parts a ship is painted in, each with a colour in the settings and a finish. */
export type Part = 'topsides' | 'bottom' | 'deck' | 'sails' | 'spars'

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
  /** Each part's finish. Estimates by eye, as the colours are. */
  readonly finishes: Readonly<Record<Part, Finish>>
  /**
   * The table of half-breadths a hull is given to the sea as, to keep the water out of her. `columns` along her length
   * give a few samples to each station spacing and `rows` over her depth a few centimetres each, so the straight runs
   * between samples stay within millimetres of her sections. `margin` (m) draws the volume in from her skin by more
   * than those runs can miss by and by less than anything of her dressing stands inside it, so that the sea still
   * closes on her skin from outside and never shows on what is inside.
   */
  readonly volume: { readonly columns: number; readonly rows: number; readonly margin: number }
  /**
   * The share of light a finish of her dressing reflects seen square on, which a dressing does not author: that of
   * paint, gelcoat, varnish, wood and cloth alike.
   */
  readonly dressingReflectance: number
  /**
   * The sea as a ship's side mirrors it, until the ocean's shading can hand the ship its own colour: the share of
   * light the water's face reflects seen square on, and the share of the light falling on the sea that comes back up
   * out of the water. The first is Fresnel's for a refractive index of 1.34; the second is an estimate by eye.
   */
  readonly sea: { readonly reflectance: number; readonly upwelling: number }
  /**
   * The share of the sunlight on one face of a sail that its other face gives off, so a sail seen from the shaded side
   * still glows as cloth does against the light.
   */
  readonly sailTranslucency: number
  /** The rope every rig line is drawn as: lines carry no diameter or make in the rig contract, so the picture gives them one. */
  readonly lineStyle: RopeStyle
  /** Facets round a spar. */
  readonly roundSides: number
  /** Pieces each strip of a sail is drawn in across its chord, along the arc its section has. */
  readonly sailSegments: number
  /** Samples along a blade's chord besides the corners of its lower edge, which its thickness form is drawn with. */
  readonly bladeSamples: number
  /** Texels along the side of a ship's shadow map, which spans the sphere she lies in. */
  readonly shadowMapSize: number
  /**
   * Texels along the side of the close shadow map, which the ship nearest the eye has besides: it spans what of her the
   * eye is near, some 4 m across for an eye aboard, and takes over from the other there.
   */
  readonly closeShadowMapSize: number
  /** How many ships have a shadow map of their own, the nearest to the eye first; a ship past them is lit unshaded. */
  readonly shadowedShips: number
  /**
   * Texels off the surface, toward its lit side, at which the shadow map is read: the map's depth at the surface is the
   * surface's own to within a texel, so a lookup on it would shade the surface with itself.
   */
  readonly shadowOffsetTexels: number
  /**
   * Places on a ring in the shadow map at which what stands far between a point and the Sun is looked for, four texels
   * at each and besides the sixteen round the point itself, and places at which the map is then tested over the width
   * of the shadow's edge. The second is also how many places tell how much of the Sun reaches the surfaces that block
   * a point. More of the first finds a wire's faint shadow at more pixels, more of the second makes a wide edge's grain
   * finer; the first are paid at every pixel of her, the second on such an edge and at every vertex.
   */
  readonly shadowSearchTaps: number
  readonly shadowFilterTaps: number
  /**
   * How the sky each point of her fixed surfaces sees past them is found when she is loaded: she is looked at from
   * `directions` evenly over the sphere, each in a depth map `mapSize` texels along its side, and what is found at a
   * corner of her mesh is drawn evenly to the next, so no edge of it is left longer than `spacing`, m. A cockpit's
   * walls and a coaming change what a point sees over a few decimetres, and a decimetre between corners follows that.
   * A surface's depth in those maps is pushed back by `slopeBias` times its slope across one texel, so that it does
   * not hide itself.
   */
  readonly skylight: {
    readonly directions: number
    readonly mapSize: number
    readonly spacing: number
    readonly slopeBias: number
  }
}

/** White topsides, a dark blue bottom, a light grey deck, off-white sails, anodised aluminium spars and white rope. */
export const defaultRenderShipSettings: RenderShipSettings = {
  topsides: [0.8, 0.8, 0.78],
  bottom: [0.03, 0.05, 0.1],
  deck: [0.5, 0.5, 0.46],
  sails: [0.78, 0.76, 0.7],
  spars: [0.45, 0.46, 0.48],
  // Polished gelcoat, matt antifouling, a non-skid deck, calendered sailcloth and anodised aluminium.
  finishes: {
    topsides: { roughness: 0.15, reflectance: 0.04, metal: false },
    bottom: { roughness: 0.6, reflectance: 0.04, metal: false },
    deck: { roughness: 0.7, reflectance: 0.04, metal: false },
    sails: { roughness: 0.55, reflectance: 0.04, metal: false },
    spars: { roughness: 0.4, reflectance: 0.04, metal: true },
  },
  volume: { columns: 96, rows: 48, margin: 0.03 },
  dressingReflectance: 0.04,
  sea: { reflectance: 0.021, upwelling: 0.03 },
  sailTranslucency: 0.35,
  // A centimetre of white double braid with a blue tracer.
  lineStyle: {
    diameter: 0.01,
    construction: 'braided',
    base: [0.75, 0.73, 0.68],
    tracer: [0.05, 0.12, 0.45],
    strands: 16,
    lay: 3,
    relief: 0.08,
    yarns: 3,
  },
  roundSides: 12,
  sailSegments: 8,
  bladeSamples: 24,
  shadowMapSize: 4096,
  closeShadowMapSize: 4096,
  shadowedShips: 4,
  shadowOffsetTexels: 1.5,
  shadowSearchTaps: 8,
  shadowFilterTaps: 12,
  skylight: { directions: 128, mapSize: 1024, spacing: 0.1, slopeBias: 2 },
}
