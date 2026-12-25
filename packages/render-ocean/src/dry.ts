// The sea is not drawn inside a hull. A ship's deck may be open, a cockpit well below her sheer, and heeled its sole
// lies under the water's level: the simulation keeps her hull closed, so the water the surface would show there is not
// aboard. A fragment of the surface is dropped where it lies inside a hull's volume: within her half-breadth at that
// length and height, as a table of her sections gives it. The sea knows nothing else of a ship; the host hands it the
// tables once and each ship's pose every frame.

/** Hulls the surface tests a fragment against, the nearest to the eye first: as many as cast a shadow of their own. */
const MAX_DRY_HULLS = 4

/** One hull's volume as a table of half-breadths, plain numbers so that it crosses from whatever draws the ship. */
export interface DryVolume {
  /** Samples along her length and over her depth. */
  readonly columns: number
  readonly rows: number
  /** m, body x of the first and last column. */
  readonly x: readonly [number, number]
  /** m, body z of the first and last row. */
  readonly z: readonly [number, number]
  /** m, row by row from the lowest: her half-breadth at each sample, 0 where she has no section there. */
  readonly halfBreadths: Float32Array
}

/** Where one hull is this frame: her body origin in the world (m, f64) and her body-to-world rotation, row by row. */
export interface DryPose {
  readonly origin: readonly [number, number, number]
  readonly rotation: ArrayLike<number>
}

/** Floats of the WGSL `DryHull`. */
const HULL_FLOATS = 20
const DRY_BYTES = 16 + 4 * HULL_FLOATS * MAX_DRY_HULLS

/** Declares `inside_a_hull(relative)` for a point from the sea's origin (its z the world's), with its group's bindings. */
export const dryWgsl = (group: number): string => /* wgsl */ `
struct DryHull {
  // Her body axes in world axes, and with each the same component of her origin from the sea's origin.
  axis_x: vec4f,
  axis_y: vec4f,
  axis_z: vec4f,
  // Her table's first column and row in the body frame (m) and one over its extent along each.
  extent: vec4f,
  // The radius of a sphere about her origin that holds her (m), her table's layer and its greatest half-breadth (m).
  bound: vec4f,
}

struct Dry {
  count: u32,
  hulls: array<DryHull, ${String(MAX_DRY_HULLS)}>,
}

@group(${String(group)}) @binding(0) var<uniform> dry: Dry;
@group(${String(group)}) @binding(1) var dry_tables: texture_2d_array<f32>;
@group(${String(group)}) @binding(2) var dry_sampler: sampler;

fn inside_a_hull(relative: vec3f) -> bool {
  for (var i = 0u; i < dry.count; i += 1u) {
    let hull = dry.hulls[i];
    let from_origin = relative - vec3f(hull.axis_x.w, hull.axis_y.w, hull.axis_z.w);
    // Sea far from her pays only this.
    if (dot(from_origin, from_origin) > hull.bound.x * hull.bound.x) { continue; }
    let body = vec3f(dot(from_origin, hull.axis_x.xyz), dot(from_origin, hull.axis_y.xyz), dot(from_origin, hull.axis_z.xyz));
    let at = (body.xz - hull.extent.xy) * hull.extent.zw;
    if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { continue; }
    let half_breadth = textureSampleLevel(dry_tables, dry_sampler, at, u32(hull.bound.y), 0.0).r * hull.bound.z;
    if (abs(body.y) < half_breadth) { return true; }
  }
  return false;
}
`

export interface DryHulls {
  readonly layout: GPUBindGroupLayout
  readonly group: GPUBindGroup
  /** The volumes of a newly loaded world's ships, in the order their poses will come; all of one table size. */
  setVolumes(volumes: readonly DryVolume[]): void
  /** The frame's upload: every ship's pose in the volumes' order, measured from the sea's `origin` (world m, f64). */
  prepare(poses: readonly DryPose[], origin: readonly [number, number], eye: readonly [number, number, number]): void
  destroy(): void
}

export const createDryHulls = (device: GPUDevice): DryHulls => {
  const layout = device.createBindGroupLayout({
    label: 'dry hulls',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  })
  const uniform = device.createBuffer({
    label: 'dry hulls',
    size: DRY_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const data = new ArrayBuffer(DRY_BYTES)
  const floats = new Float32Array(data)
  const words = new Uint32Array(data)
  // Between samples the half-breadth is taken as running straight, along her length and over her depth.
  const sampler = device.createSampler({ label: 'dry hulls', magFilter: 'linear', minFilter: 'linear' })
  const tableOf = (columns: number, rows: number, layers: number): GPUTexture =>
    device.createTexture({
      label: 'dry hulls',
      size: [columns, rows, layers],
      format: 'r8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
  const groupOf = (texture: GPUTexture): GPUBindGroup =>
    device.createBindGroup({
      label: 'dry hulls',
      layout,
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: texture.createView({ dimension: '2d-array' }) },
        { binding: 2, resource: sampler },
      ],
    })
  let tables = tableOf(1, 1, 1)
  let group = groupOf(tables)
  let held: readonly (DryVolume & { readonly greatest: number; readonly radius: number })[] = []
  device.queue.writeBuffer(uniform, 0, data)

  return {
    layout,
    get group() {
      return group
    },
    setVolumes: (volumes) => {
      const first = volumes[0]
      tables.destroy()
      if (first === undefined) {
        tables = tableOf(1, 1, 1)
        group = groupOf(tables)
        held = []
        return
      }
      const { columns, rows } = first
      tables = tableOf(columns, rows, volumes.length)
      group = groupOf(tables)
      held = volumes.map((volume, layer) => {
        if (volume.columns !== columns || volume.rows !== rows) {
          throw new RangeError('The dry volumes of one world must share a table size')
        }
        // The table holds shares of her greatest half-breadth, eight bits each: a few millimetres a step.
        const greatest = volume.halfBreadths.reduce((most, value) => Math.max(most, value), 0)
        const shares = Uint8Array.from(volume.halfBreadths, (value) =>
          greatest === 0 ? 0 : Math.floor((255 * value) / greatest),
        )
        device.queue.writeTexture(
          { texture: tables, origin: [0, 0, layer] },
          shares,
          { bytesPerRow: columns, rowsPerImage: rows },
          [columns, rows, 1],
        )
        const reach = Math.max(Math.abs(volume.x[0]), Math.abs(volume.x[1]))
        const height = Math.max(Math.abs(volume.z[0]), Math.abs(volume.z[1]))
        return { ...volume, greatest, radius: Math.hypot(reach, greatest, height) }
      })
    },
    prepare: (poses, origin, eye) => {
      const fromEye = (pose: DryPose): number =>
        Math.hypot(pose.origin[0] - eye[0], pose.origin[1] - eye[1], pose.origin[2] - eye[2])
      const nearest = poses
        .map((pose, layer) => ({ pose, layer, volume: held[layer] }))
        .sort((a, b) => fromEye(a.pose) - fromEye(b.pose))
        .slice(0, MAX_DRY_HULLS)
      let count = 0
      for (const { pose, layer, volume } of nearest) {
        if (volume === undefined) continue
        const { rotation } = pose
        const at = 4 + HULL_FLOATS * count
        const offset = [pose.origin[0] - origin[0], pose.origin[1] - origin[1], pose.origin[2]]
        // A body axis in world axes is a column of the body-to-world rotation.
        for (let axis = 0; axis < 3; axis += 1) {
          floats.set(
            [rotation[axis] ?? 0, rotation[3 + axis] ?? 0, rotation[6 + axis] ?? 0, offset[axis] ?? 0],
            at + 4 * axis,
          )
        }
        floats.set(
          [volume.x[0], volume.z[0], 1 / (volume.x[1] - volume.x[0]), 1 / (volume.z[1] - volume.z[0])],
          at + 12,
        )
        floats.set([volume.radius, layer, volume.greatest, 0], at + 16)
        count += 1
      }
      words[0] = count
      device.queue.writeBuffer(uniform, 0, data)
    },
    destroy: () => {
      uniform.destroy()
      tables.destroy()
    },
  }
}
