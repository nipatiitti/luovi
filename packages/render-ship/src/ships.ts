import { composeRig, type ShipDefinition, type ShipRegions } from '@luovi/core'
import { type LoadReport, readControl, readShipBody } from '@luovi/sim-world'
import { hullMeshes, type HullMeshes } from './hull.ts'
import { MATERIAL, VERTEX_FLOATS, type Vec3 } from './mesh.ts'
import { rigPlan, type RigPlan, writeRig } from './rig.ts'
import { type Albedo, defaultRenderShipSettings, type RenderShipSettings } from './settings.ts'

// Every ship of a loaded world, drawn from the definition the physics reads (ADR 0016) and from one published slot: her
// rigid body read through sim-world's accessor, her helm's current value, and the derived buffer's rig nodes, strip
// corners, spar lines and strip sections. render-ship may not import render-scene (both are renderers), so the frame's formats, the camera and
// atmosphere WGSL and their bind group layouts come in as arguments, as they do for the sea.

/** What the scene renderer lends a layer: its device, target formats and the WGSL and layouts of its shared groups. */
export interface ShipTarget {
  readonly device: GPUDevice
  readonly format: GPUTextureFormat
  readonly sampleCount: number
  /** Reverse-Z: the pipeline keeps the greater depth. */
  readonly depthFormat: GPUTextureFormat
  /**
   * WGSL that declares `camera` (with a world `eye`) at group 0 and the atmosphere at group 1, with
   * `sky_radiance_to_point(eye, point)`, `sun_and_sky_irradiance(point, normal)`, `curvature_drop(from_eye)` and `PI`.
   */
  readonly sceneWgsl: string
  /** The layouts of groups 0 and 1 in that order. */
  readonly sceneLayouts: readonly GPUBindGroupLayout[]
}

/** One ship of the loaded world, as the page has her from the Worker's load message and `data`. */
export interface DrawnShip {
  /** The very definition the world loaded, resolved from `data` by the id the Worker posted. */
  readonly definition: ShipDefinition
  /** The sail sets the scenario bends on, which decide her rig's nodes, lines and sails. */
  readonly sailSets: readonly string[]
  readonly regions: ShipRegions
  readonly report: LoadReport
}

/** The camera as the ships see it for one frame. */
export interface ShipView {
  /** World eye position, m, f64. */
  readonly eye: Vec3
  /** The frame's view-projection for positions measured from `origin` (world m), so the GPU never sees a large coordinate. */
  viewProjectionFrom(origin: Vec3): Float32Array<ArrayBuffer>
}

/** One published slot's two regions, as the layout's offsets index them. */
export interface ShipSlot {
  readonly state: Float64Array
  readonly derived: Float64Array
}

export interface ShipRenderer {
  /** The ships of a newly loaded world, in the scenario's order; none draws nothing. */
  setShips(ships: readonly DrawnShip[]): void
  /** The frame's uploads: every ship's pose, helm, spars, lines and sails from the slot. */
  prepare(view: ShipView, slot: ShipSlot): void
  /** Encodes every ship into an open scene pass; `sceneGroups` are the bind groups for `sceneLayouts`. */
  draw(pass: GPURenderPassEncoder, sceneGroups: readonly GPUBindGroup[]): void
  destroy(): void
}

/**
 * Floats of the WGSL `Ship` uniform: the view-projection from the body origin, the body-to-world rotation as three
 * padded columns, the body origin from the eye, and the design waterline.
 */
const SHIP_FLOATS = 16 + 12 + 4 + 4

const wgslVec3 = (albedo: Albedo): string => `vec3f(${albedo.map((c) => c.toFixed(4)).join(', ')})`

const shipWgsl = (sceneWgsl: string, group: number, settings: RenderShipSettings): string => /* wgsl */ `
${sceneWgsl}

struct Ship {
  view_projection: mat4x4f,
  rotation: mat3x3f,
  origin_from_eye: vec3f,
  // The design waterline: body z at x 0 and its rise per metre forward.
  waterline: vec4f,
}

struct Vertex {
  position: vec3f,
  material: f32,
  normal: vec3f,
  _pad: f32,
}

@group(${String(group)}) @binding(0) var<uniform> ship: Ship;
@group(${String(group)}) @binding(1) var<storage, read> vertices: array<Vertex>;

const HULL: u32 = ${String(MATERIAL.hull)}u;
const SAIL: u32 = ${String(MATERIAL.sail)}u;
const SAIL_TRANSLUCENCY: f32 = ${settings.sailTranslucency.toFixed(4)};

fn albedo_of(material: u32) -> vec3f {
  switch material {
    case ${String(MATERIAL.hull)}u: { return ${wgslVec3(settings.topsides)}; }
    case ${String(MATERIAL.deck)}u: { return ${wgslVec3(settings.deck)}; }
    case ${String(MATERIAL.blade)}u: { return ${wgslVec3(settings.bottom)}; }
    case ${String(MATERIAL.spar)}u: { return ${wgslVec3(settings.spars)}; }
    case ${String(MATERIAL.line)}u: { return ${wgslVec3(settings.lines)}; }
    default: { return ${wgslVec3(settings.sails)}; }
  }
}

struct Varying {
  @builtin(position) position: vec4f,
  // From the eye, world axes, dropped by the planet's curvature.
  @location(0) from_eye: vec3f,
  @location(1) normal: vec3f,
  // Body frame, for the waterline the bottom is painted to.
  @location(2) body: vec3f,
  @location(3) @interpolate(flat) material: u32,
  // Aerial perspective between the eye and the vertex.
  @location(4) transmittance: vec3f,
  @location(5) in_scatter: vec3f,
}

@vertex
fn vertex_main(@builtin(vertex_index) index: u32) -> Varying {
  let v = vertices[index];
  let relative = ship.rotation * v.position;
  // Dropped by the planet's curvature as the drawn sea is, so she floats on the drawn surface.
  let drop = vec3f(0.0, 0.0, curvature_drop((ship.origin_from_eye + relative).xy));
  let from_eye = ship.origin_from_eye + relative - drop;
  let between = sky_radiance_to_point(camera.eye, camera.eye + from_eye);
  return Varying(
    ship.view_projection * vec4f(relative - drop, 1.0),
    from_eye,
    ship.rotation * v.normal,
    v.position,
    u32(v.material),
    between.transmittance,
    between.radiance,
  );
}

@fragment
fn fragment_main(in: Varying) -> @location(0) vec4f {
  var normal = normalize(in.normal);
  // Cloth has two faces and the eye sees whichever faces it; every other part is a closed surface seen from outside.
  if (in.material == SAIL && dot(normal, in.from_eye) > 0.0) {
    normal = -normal;
  }
  var albedo = albedo_of(in.material);
  if (in.material == HULL && in.body.z < ship.waterline.x + ship.waterline.y * in.body.x) {
    albedo = ${wgslVec3(settings.bottom)};
  }
  let world = camera.eye + in.from_eye;
  let light = sun_and_sky_irradiance(world, normal);
  var irradiance = light.sun + light.sky;
  if (in.material == SAIL) {
    irradiance += SAIL_TRANSLUCENCY * sun_and_sky_irradiance(world, -normal).sun;
  }
  return vec4f(albedo / PI * irradiance * in.transmittance + in.in_scatter, 1.0);
}
`

/** A definition's fixed hull on the GPU, shared by every ship of that definition. */
interface HullBuffers {
  readonly meshes: HullMeshes
  readonly vertices: GPUBuffer
  readonly indices: GPUBuffer
  readonly indexCount: number
}

/** One ship's GPU state and what her frame reads. */
interface Drawn {
  readonly ship: DrawnShip
  readonly hull: HullBuffers
  readonly plan: RigPlan
  /** The id of her one pivot control, absent on a ship with no helm. */
  readonly helm: string | undefined
  readonly uniform: GPUBuffer
  readonly uniformData: Float32Array<ArrayBuffer>
  readonly rigVertices: GPUBuffer
  readonly rigData: Float32Array<ArrayBuffer>
  readonly hullGroup: GPUBindGroup
  readonly rigGroup: GPUBindGroup
}

export const createShipRenderer = (
  target: ShipTarget,
  settings: RenderShipSettings = defaultRenderShipSettings,
): ShipRenderer => {
  const { device } = target
  const layout = device.createBindGroupLayout({
    label: 'ship',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  })
  // The ship's own group follows the scene's.
  const own = target.sceneLayouts.length
  const module = device.createShaderModule({ label: 'ship', code: shipWgsl(target.sceneWgsl, own, settings) })
  // No culling: a sail is one sheet seen from both faces, and the hull and blades are closed, so their insides never
  // show past the depth test.
  const pipeline = device.createRenderPipeline({
    label: 'ship',
    layout: device.createPipelineLayout({ label: 'ship', bindGroupLayouts: [...target.sceneLayouts, layout] }),
    vertex: { module, entryPoint: 'vertex_main' },
    fragment: { module, entryPoint: 'fragment_main', targets: [{ format: target.format }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    multisample: { count: target.sampleCount },
    depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: 'greater' },
  })

  const hulls = new Map<ShipDefinition, HullBuffers>()
  const hullFor = (definition: ShipDefinition): HullBuffers => {
    const known = hulls.get(definition)
    if (known !== undefined) return known
    const meshes = hullMeshes(definition.hull, settings)
    const vertices = device.createBuffer({
      label: `${definition.id} hull`,
      size: meshes.fixed.vertices.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(vertices, 0, meshes.fixed.vertices)
    const indices = device.createBuffer({
      label: `${definition.id} hull indices`,
      size: meshes.fixed.indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(indices, 0, meshes.fixed.indices)
    const buffers = { meshes, vertices, indices, indexCount: meshes.fixed.indices.length }
    hulls.set(definition, buffers)
    return buffers
  }

  let drawn: Drawn[] = []
  const release = (): void => {
    for (const ship of drawn) {
      ship.uniform.destroy()
      ship.rigVertices.destroy()
    }
    drawn = []
  }

  return {
    setShips: (ships) => {
      release()
      drawn = ships.map((ship) => {
        const hull = hullFor(ship.definition)
        const rig = composeRig(ship.definition.rig, ship.sailSets)
        const { strips, spars } = ship.regions.derived
        const plan = rigPlan(rig, strips.length / 12, spars.length, hull.meshes.turning, settings)
        const uniform = device.createBuffer({
          label: `${ship.regions.instance} ship`,
          size: 4 * SHIP_FLOATS,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        })
        const rigData = new Float32Array(Math.max(1, plan.vertexCount) * VERTEX_FLOATS)
        const rigVertices = device.createBuffer({
          label: `${ship.regions.instance} rig`,
          size: rigData.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        const group = (label: string, vertices: GPUBuffer): GPUBindGroup =>
          device.createBindGroup({
            label,
            layout,
            entries: [
              { binding: 0, resource: { buffer: uniform } },
              { binding: 1, resource: { buffer: vertices } },
            ],
          })
        return {
          ship,
          hull,
          plan,
          helm: ship.definition.controls.find((control) => control.kind === 'pivot')?.id,
          uniform,
          uniformData: new Float32Array(SHIP_FLOATS),
          rigVertices,
          rigData,
          hullGroup: group(`${ship.regions.instance} hull`, hull.vertices),
          rigGroup: group(`${ship.regions.instance} rig`, rigVertices),
        }
      })
    },
    prepare: (view, slot) => {
      for (const entry of drawn) {
        const { ship, plan, uniformData, rigData } = entry
        const body = readShipBody(slot.state, ship)
        const { origin, rotation } = body
        uniformData.set(view.viewProjectionFrom(origin), 0)
        // Row-major body to world into WGSL's column-major mat3x3f, each column padded to four floats.
        for (let column = 0; column < 3; column += 1) {
          for (let row = 0; row < 3; row += 1) uniformData[16 + 4 * column + row] = rotation[3 * row + column] ?? 0
        }
        uniformData.set([origin[0] - view.eye[0], origin[1] - view.eye[1], origin[2] - view.eye[2]], 28)
        const { flotation } = ship.definition.hull.waveDrag
        uniformData.set([flotation.z, Math.tan(flotation.trim), 0, 0], 32)
        device.queue.writeBuffer(entry.uniform, 0, uniformData)

        const helm = entry.helm === undefined ? 0 : readControl(slot.state, ship, entry.helm).current
        const { rigNodes, strips, spars, sections } = ship.regions.derived
        const read = (region: { readonly offset: number; readonly length: number }): Float64Array =>
          slot.derived.subarray(region.offset, region.offset + region.length)
        writeRig(
          plan,
          helm,
          { nodes: read(rigNodes), strips: read(strips), spars: read(spars), sections: read(sections) },
          rigData,
        )
        device.queue.writeBuffer(entry.rigVertices, 0, rigData)
      }
    },
    draw: (pass, sceneGroups) => {
      if (drawn.length === 0) return
      pass.setPipeline(pipeline)
      sceneGroups.forEach((group, i) => {
        pass.setBindGroup(i, group)
      })
      for (const entry of drawn) {
        pass.setBindGroup(own, entry.hullGroup)
        pass.setIndexBuffer(entry.hull.indices, 'uint32')
        pass.drawIndexed(entry.hull.indexCount)
        pass.setBindGroup(own, entry.rigGroup)
        pass.draw(entry.plan.vertexCount)
      }
    },
    destroy: () => {
      release()
      for (const hull of hulls.values()) {
        hull.vertices.destroy()
        hull.indices.destroy()
      }
      hulls.clear()
    },
  }
}
