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
  /** State: the rig's own, particles and then each strip's lagged numbers, as the rig model lays it out. */
  readonly rig: Region
  /** Derived: what the tick computed and never feeds back, as the models lay it out. */
  readonly derived: {
    /** The hull law's readout of the water's forces. */
    readonly hull: Region
    /** N and N m, the rig's mean force and moment on the hull. */
    readonly rigLoads: Region
    /** N, one per line of the composed rig, in its order. */
    readonly lineTensions: Region
    /** m, body frame, xyz per rig node, in the composed rig's order. */
    readonly rigNodes: Region
    /** m, body frame, four corners xyz per strip, sail by sail from foot to head. */
    readonly strips: Region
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
