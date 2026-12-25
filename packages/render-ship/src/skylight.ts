import { cross, normalize, type Vec3 } from './mesh.ts'
import type { Bound } from './shadow.ts'

// How much of her surroundings each point of a ship's fixed surfaces sees past those surfaces themselves, found once
// when she is loaded and never again: her hull, deck and cabin do not move against each other. The sky lights a point
// by the share of it the point sees, and where her own surfaces stand in the way it is their light that falls on the
// point instead, which is what keeps a white cockpit in shade from being lit by the blue of the sky alone.
//
// The GPU finds it by looking at her from many directions, evenly spread over the whole sphere: from each it draws her
// depth, and every vertex that faces that way is then either the nearest thing along it, and sees out, or is not, and
// sees her, and how far off. Only what stands still in the body frame is looked at and takes part: her rig, her sails
// and her fittings neither block a point's view nor are given one, and the frame is the body's, so the sky is taken to
// stand over her deck however she heels.
//
// The points need not be her own vertices: a grid of points through the air over her deck is asked the same, which is
// how a rope lying in her cockpit comes by the light of the place it lies in.

/** Floats a point has in the buffer a bake returns, one WGSL `Seen`. */
export const SEEN_FLOATS = 8

export interface SkylightSettings {
  /** Directions she is looked at from, evenly over the sphere. */
  readonly directions: number
  /** Texels along the side of the depth map of one direction, which spans the sphere she lies in. */
  readonly mapSize: number
  /** Texels off the surface, along its normal, at which a vertex is looked for in the map: see the Sun's shadow map. */
  readonly offsetTexels: number
  /** How far a surface's depth in the map is pushed back, in units of its slope across one texel. */
  readonly slopeBias: number
}

/**
 * WGSL declaring `Seen`, what a bake gathered at a point, and `outlook_of`, which turns it into the point's
 * `Outlook`. A point no bake has looked at holds zeros and stands in the open.
 */
export const seenWgsl = (settings: SkylightSettings): string => /* wgsl */ `
// What is gathered at a point, over the directions and each weighted by its cosine to the point's normal.
struct Seen {
  // In x, of the directions above the body's horizon, those the point sees out along; in y, all of those above the
  // horizon; in z, of every direction, those her fixed surfaces block.
  sky: vec4f,
  // Body frame, m: of the blocked directions, the sum of the vectors from the point to what blocks each.
  blockers: vec4f,
}

struct Outlook {
  // The share of the sky over the body the point sees past her fixed surfaces.
  sky: f32,
  // The irradiance those surfaces give the point for each unit of radiosity they have.
  blocked: f32,
  // Body frame, m: from the point to the middle of what blocks it.
  toward: vec3f,
}

// Each direction stands for an equal share of the sphere's 4 pi steradians, and a surface that fills a solid angle
// with radiosity B lights a point by B / pi for each steradian of it, weighted by the cosine.
const BLOCKED_SHARE: f32 = ${(4 / settings.directions).toFixed(6)};

fn outlook_of(seen: Seen) -> Outlook {
  return Outlook(
    select(1.0, seen.sky.x / seen.sky.y, seen.sky.y > 0.0),
    BLOCKED_SHARE * seen.sky.z,
    select(vec3f(0.0), seen.blockers.xyz / seen.sky.z, seen.sky.z > 0.0),
  );
}
`

const bakeWgsl = (settings: SkylightSettings): string => /* wgsl */ `
struct Vertex {
  position: vec3f,
  material: f32,
  normal: vec3f,
  lay: f32,
}

struct View {
  // The body frame to this direction's clip space: across the view from -1 to 1, and from 0 at the side of her
  // sphere the view looks from to 1 at its far side.
  clip: mat4x4f,
  // The unit vector toward where the view looks from, then 1 where that is above the body's horizon and 0 below it.
  toward: vec4f,
  // Points that take part, the first of the buffer, then a texel's width and the map's whole depth, m.
  count: u32,
  texel: f32,
  span: f32,
}

struct Seen {
  sky: vec4f,
  blockers: vec4f,
}

@group(0) @binding(0) var<uniform> view: View;
// Her mesh where a direction's depth is drawn, and the points asked where it is gathered.
@group(0) @binding(1) var<storage, read> vertices: array<Vertex>;

@vertex
fn depth_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return view.clip * vec4f(vertices[index].position, 1.0);
}

@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var<storage, read_write> seen: array<Seen>;

const OFFSET_TEXELS: f32 = ${settings.offsetTexels.toFixed(3)};

@compute @workgroup_size(64)
fn gather_main(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  if (index >= view.count) { return; }
  let vertex = vertices[index];
  let cosine = dot(vertex.normal, view.toward.xyz);
  // A direction behind the surface neither lights it nor is blocked for it.
  if (cosine <= 0.0) { return; }
  // The map's depth at the surface itself is the surface's own to within a texel, so the vertex is looked for a
  // little way off it.
  let clip = view.clip * vec4f(vertex.position + vertex.normal * (OFFSET_TEXELS * view.texel), 1.0);
  let size = vec2f(textureDimensions(depth));
  let at = clamp(vec2f(0.5 + 0.5 * clip.x, 0.5 - 0.5 * clip.y) * size, vec2f(0.0), size - 1.0);
  let nearest = textureLoad(depth, vec2i(at), 0);
  let open = select(0.0, 1.0, clip.z <= nearest);
  seen[index].sky += cosine * vec4f(view.toward.w * open, view.toward.w, 1.0 - open, 0.0);
  seen[index].blockers += vec4f(cosine * (1.0 - open) * (clip.z - nearest) * view.span * view.toward.xyz, 0.0);
}
`

const DEPTH_FORMAT: GPUTextureFormat = 'depth32float'
/** Bytes of the WGSL `View`, and the stride its copies are laid at: the least a dynamic offset may step by. */
const VIEW_BYTES = 96
const VIEW_STRIDE = 256
const WORKGROUP = 64

/**
 * The directions, unit vectors evenly spread over the sphere: the Fibonacci lattice, whose points step evenly in
 * height and turn by the golden angle from each to the next.
 */
const directionsOf = (count: number): Vec3[] => {
  const golden = Math.PI * (3 - Math.sqrt(5))
  return Array.from({ length: count }, (_, k): Vec3 => {
    const z = 1 - (2 * k + 1) / count
    const level = Math.sqrt(1 - z * z)
    return [level * Math.cos(golden * k), level * Math.sin(golden * k), z]
  })
}

export interface SkylightBaker {
  /**
   * Looks at the triangles the first `indexCount` of `indices` make of `vertices` (the WGSL `Vertex`, in the body
   * frame) and returns a new buffer of one WGSL `Seen` for each of `total` points, gathered for the first `count` of
   * `points`, each a WGSL `Vertex` whose position and normal are read, and zero for the rest. `bound` holds the mesh
   * and every point asked. The caller owns the buffer.
   */
  bake(
    label: string,
    mesh: { readonly vertices: GPUBuffer; readonly indices: GPUBuffer; readonly indexCount: number },
    points: { readonly buffer: GPUBuffer; readonly count: number },
    total: number,
    bound: Bound,
  ): GPUBuffer
  destroy(): void
}

export const createSkylightBaker = (device: GPUDevice, settings: SkylightSettings): SkylightBaker => {
  const module = device.createShaderModule({ label: 'skylight', code: bakeWgsl(settings) })
  const view: GPUBindGroupLayoutEntry = {
    binding: 0,
    visibility: GPUShaderStage.VERTEX | GPUShaderStage.COMPUTE,
    buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: VIEW_BYTES },
  }
  const vertices: GPUBindGroupLayoutEntry = {
    binding: 1,
    visibility: GPUShaderStage.VERTEX | GPUShaderStage.COMPUTE,
    buffer: { type: 'read-only-storage' },
  }
  // The pass that draws a direction's depth cannot hold the map it draws into, so it has a group without it.
  const depthLayout = device.createBindGroupLayout({ label: 'skylight depth', entries: [view, vertices] })
  const gatherLayout = device.createBindGroupLayout({
    label: 'skylight gather',
    entries: [
      view,
      vertices,
      { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'depth' } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  })
  const depthPipeline = device.createRenderPipeline({
    label: 'skylight depth',
    layout: device.createPipelineLayout({ label: 'skylight depth', bindGroupLayouts: [depthLayout] }),
    vertex: { module, entryPoint: 'depth_main' },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      format: DEPTH_FORMAT,
      depthWriteEnabled: true,
      depthCompare: 'less',
      depthBiasSlopeScale: settings.slopeBias,
    },
  })
  const gatherPipeline = device.createComputePipeline({
    label: 'skylight gather',
    layout: device.createPipelineLayout({ label: 'skylight gather', bindGroupLayouts: [gatherLayout] }),
    compute: { module, entryPoint: 'gather_main' },
  })
  const map = device.createTexture({
    label: 'skylight depth',
    size: [settings.mapSize, settings.mapSize],
    format: DEPTH_FORMAT,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  })
  const mapView = map.createView()
  const directions = directionsOf(settings.directions)
  const views = device.createBuffer({
    label: 'skylight views',
    size: VIEW_STRIDE * directions.length,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })

  return {
    bake: (label, mesh, points, total, bound) => {
      const seen = device.createBuffer({
        label: `${label} skylight`,
        size: 4 * SEEN_FLOATS * Math.max(1, total),
        usage: GPUBufferUsage.STORAGE,
      })
      const { centre, radius } = bound
      const texel = (2 * radius) / settings.mapSize
      const data = new ArrayBuffer(VIEW_STRIDE * directions.length)
      directions.forEach((toward, k) => {
        // Across the view: level and square to it, then up it. A view from straight above or below has no level
        // direction of its own.
        const u = normalize(cross([0, 0, 1], toward), [1, 0, 0])
        const v = cross(toward, u)
        const along = (axis: Vec3): number => axis[0] * centre[0] + axis[1] * centre[1] + axis[2] * centre[2]
        const floats = new Float32Array(data, VIEW_STRIDE * k, VIEW_BYTES / 4)
        // Column-major, as WGSL's mat4x4f reads it.
        floats.set([
          ...[u[0] / radius, v[0] / radius, -toward[0] / (2 * radius), 0],
          ...[u[1] / radius, v[1] / radius, -toward[1] / (2 * radius), 0],
          ...[u[2] / radius, v[2] / radius, -toward[2] / (2 * radius), 0],
          ...[-along(u) / radius, -along(v) / radius, (radius + along(toward)) / (2 * radius), 1],
          ...toward,
          toward[2] > 0 ? 1 : 0,
        ])
        // The count, the texel's width and the map's depth follow the matrix and the direction, twenty floats in.
        new Uint32Array(data, VIEW_STRIDE * k + 4 * 20, 1).set([points.count])
        floats.set([texel, 2 * radius], 21)
      })
      device.queue.writeBuffer(views, 0, data)

      const view = { binding: 0, resource: { buffer: views, size: VIEW_BYTES } }
      const depthGroup = device.createBindGroup({
        label: 'skylight depth',
        layout: depthLayout,
        entries: [view, { binding: 1, resource: { buffer: mesh.vertices } }],
      })
      const gatherGroup = device.createBindGroup({
        label: 'skylight gather',
        layout: gatherLayout,
        entries: [
          view,
          { binding: 1, resource: { buffer: points.buffer } },
          { binding: 2, resource: mapView },
          { binding: 3, resource: { buffer: seen } },
        ],
      })
      const encoder = device.createCommandEncoder({ label: `${label} skylight` })
      directions.forEach((_, k) => {
        const offset = [VIEW_STRIDE * k]
        const drawn = encoder.beginRenderPass({
          label: 'skylight depth',
          colorAttachments: [],
          depthStencilAttachment: { view: mapView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
        })
        drawn.setPipeline(depthPipeline)
        drawn.setBindGroup(0, depthGroup, offset)
        drawn.setIndexBuffer(mesh.indices, 'uint32')
        drawn.drawIndexed(mesh.indexCount)
        drawn.end()
        const gathered = encoder.beginComputePass({ label: 'skylight gather' })
        gathered.setPipeline(gatherPipeline)
        gathered.setBindGroup(0, gatherGroup, offset)
        gathered.dispatchWorkgroups(Math.ceil(points.count / WORKGROUP))
        gathered.end()
      })
      device.queue.submit([encoder.finish()])
      return seen
    },
    destroy: () => {
      map.destroy()
      views.destroy()
    },
  }
}
