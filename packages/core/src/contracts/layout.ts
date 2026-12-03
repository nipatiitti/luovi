// The state and derived buffers as described regions (ADR 0003, ADR 0016). core describes them; sim-world computes a
// layout at load from each model's own lengths (the hull law's state, the rig's state and readouts) and never stores
// it with a buffer. Renderers and benchmarks read every ship through it.

/** Bumped whenever the state layout changes; a bump invalidates recorded buffers and needs no migration (ADR 0003). */
export const STATE_VERSION = 2

/** Word indices into the state region that every layout shares; the ships' regions follow them. */
export const STATE_HEADER = { version: 0, tick: 1, shipCount: 2 } as const
export const STATE_HEADER_LENGTH = 3

/** A run of words: in the state region for state, in the derived region for derived values. */
export interface Region {
  readonly offset: number
  readonly length: number
}

/** One ship's place in both buffers, in the scenario's ship order. */
export interface ShipRegions {
  /** The scenario's instance id. */
  readonly instance: string
  /** Every control, the definition's first and then the composed rig's, in declaration order. */
  readonly controlIds: readonly string[]
  /** State: one word per control, in controlIds order. */
  readonly controlTarget: Region
  readonly controlCurrent: Region
  /** State: the hull law's own, the rigid body first, as the hull model lays it out. */
  readonly hull: Region
  /**
   * State: the rig's own, as the rig model lays it out: its particles' positions and then their velocities, world frame,
   * then each strip's lagged numbers.
   */
  readonly rig: Region
  /** Derived: what the tick computed and never feeds back, as the models lay it out. */
  readonly derived: {
    /** The hull law's readout of the water's forces. */
    readonly hull: Region
    /** N and N m, the rig's mean force and moment on the hull. */
    readonly rigLoads: Region
    /** N, one per line of the composed rig, in its order. */
    readonly lineTensions: Region
    /** m, xyz per rig node in the composed rig's order, in the body frame of the hull's pose at the end of the tick. */
    readonly rigNodes: Region
    /**
     * m, the same frame: per strip, sail by sail from foot to head, its four corners xyz, edge A at the lower rung, edge
     * B there, edge A at the upper rung and edge B there.
     */
    readonly strips: Region
    /**
     * m, the same frame: each spar's line, spar by spar in the composed rig's order, the same number of points xyz for
     * every spar at equal fractions of its length from heel to tip. A spar that bends is bent as the rig bends it, out to
     * its bending tip, which no rig node marks: a bending spar's tip node stays where the definition puts it, as the
     * place its tip is sprung to.
     */
    readonly spars: Region
    /**
     * Per strip in the order of `strips`, three numbers that shape its cloth between its corners. First its camber: the
     * depth, over the chord, of a circular arc from edge A along each rung, signed toward the side that (B - A) x
     * (upper - lower) faces, those two being the strip's corners across and along its edges, each averaged over the
     * pair. Then the share of the lower and of the upper rung, from edge A toward the corner on edge B, that the arc
     * spans; past it the roach stands flat along the rung, as the rig model holds it. Ratios, frame free.
     */
    readonly sections: Region
  }
}

export interface StateLayout {
  /** Complete integrator state, hashed and recorded. */
  readonly state: {
    readonly length: number
    readonly header: typeof STATE_HEADER
  }
  /** Computed from state each tick and never fed back, so never hashed. */
  readonly derived: { readonly length: number }
  /** One handoff slot (ADR 0003): the state region at offset 0, then the derived region. */
  readonly slot: { readonly length: number; readonly derivedOffset: number }
  readonly ships: readonly ShipRegions[]
}
