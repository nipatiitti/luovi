import type { MassProperties } from '@luovi/core'
import type { StateLayout } from './layout.ts'
import type { RadiationFit } from './radiation.ts'
import type { HullModel, SectionGeometry, SectionTables, Weight } from './types.ts'
import type { Workspace } from './workspace.ts'

/**
 * What the law's buoyancy and a rest attitude read: the sections' geometry, the rigid body's mass and the centre the
 * law turns about, the stations' weights in sums and scratch space. A prepared hull is one; the bake prepares one
 * without the added masses and the wave drag table, which a flotation does not read (floatingHull).
 */
export interface Floating {
  readonly sections: SectionGeometry
  readonly load: Weight
  /** m, each station's length in sums over the hull: the trapezoid rule's weights. */
  readonly strip: Float64Array
  readonly workspace: Workspace
}

/** What createHull prepares beside the section tables. Immutable but for the workspace, which holds nothing between steps. */
export interface PreparedHull extends HullModel, Floating {
  readonly sections: SectionTables
  readonly load: MassProperties
  readonly layout: StateLayout
  readonly radiation: RadiationFit
  /** m, the hull's length from the first station to the last, along which the water slices run. */
  readonly length: number
  /**
   * m, running integrals from the bow of the sharpness, the canoe body's own and the turning share, for slice cell averages. The second is
   * also a turning section's share times its mean distance aft of the hinge line.
   */
  readonly sharpnessIntegral: Float64Array
  readonly canoeSharpnessIntegral: Float64Array
  readonly turningIntegral: Float64Array
}
