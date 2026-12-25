import {
  composeRig,
  type Dressing,
  type DressingInput,
  parseDressing,
  type ShipDefinition,
  type ShipRegions,
} from '@luovi/core'
import { type LoadReport, readControl, readShipBody } from '@luovi/sim-world'
import type { Albedo } from './colour.ts'
import { expandDressing, type TurningPart } from './dressing/expand.ts'
import { expandFittings } from './dressing/fittings.ts'
import type { Hand, Pose, RigState, SolvedFittings, SolvedWires } from './dressing/solved.ts'
import { sparSections } from './dressing/spars.ts'
import { solveFittings } from './dressing/stand.ts'
import { heightField } from './dressing/surface.ts'
import { expandWires } from './dressing/terminals.ts'
import { solveWires } from './dressing/wires.ts'
import { hullMeshes, type HullMeshes } from './hull.ts'
import {
  add,
  cross,
  dot,
  MATERIAL,
  type Mesh,
  normalize,
  refined,
  scale,
  sub,
  VERTEX_FLOATS,
  type Vec3,
} from './mesh.ts'
import { reflectionWgsl } from './reflection.ts'
import { rigPlan, type RigPlan, type SparSection, writeLines, writeRig } from './rig.ts'
import type { SurfaceHeight } from './rope-tails.ts'
import { createRopeRenderer, type RopeWriter, type ShipRopes } from './ropes.ts'
import { createRouteSolver, type ShipRoutes, writeRoutes } from './routes.ts'
import { defaultRenderShipSettings, type Finish, type RenderShipSettings } from './settings.ts'
import {
  acrossSun,
  boundOf,
  closeFit,
  closeShare,
  SHADOW_FLOATS,
  type ShadowLookup,
  shadowWgsl,
  squareOf,
  writeShadow,
} from './shadow.ts'
import { createSkylightBaker, SEEN_FLOATS, seenWgsl, type SkylightSettings } from './skylight.ts'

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
  /** Her dressing as `data` holds it, or none for a ship drawn as her hull and rig alone. */
  readonly dressing: DressingInput | undefined
  /** The sail sets the scenario bends on, which decide her rig's nodes, lines and sails. */
  readonly sailSets: readonly string[]
  readonly regions: ShipRegions
  readonly report: LoadReport
}

/** The camera as the ships see it for one frame. */
export interface ShipView {
  /** World eye position, m, f64. */
  readonly eye: Vec3
  /** Unit vector toward the Sun, world axes. */
  readonly sunDirection: Vec3
  /** The picture's height in pixels. */
  readonly viewportHeight: number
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
  /** Whether there is a ship to shade, so `shadows` opens a pass once `prepare` has run. */
  readonly casts: boolean
  /**
   * Draws the nearest ships into their whole-ship shadow maps, a pass each, as `prepare` laid them out; before `draw`.
   * `timestampWrites` spans the passes: its start on the first, its end on the last.
   */
  shadows(encoder: GPUCommandEncoder, timestampWrites: GPURenderPassTimestampWrites | undefined): void
  /** The same for the close map of the ship nearest the eye, in one pass, or none while no ship has one. */
  closeShadow(encoder: GPUCommandEncoder, timestampWrites: GPURenderPassTimestampWrites | undefined): void
  /** Encodes every ship into an open scene pass; `sceneGroups` are the bind groups for `sceneLayouts`. */
  draw(pass: GPURenderPassEncoder, sceneGroups: readonly GPUBindGroup[]): void
  /** Encodes every ship's ropes into a scene pass that already holds the sky, which a thin rope is blended over. */
  drawOver(pass: GPURenderPassEncoder, sceneGroups: readonly GPUBindGroup[]): void
  destroy(): void
}

/**
 * Floats of the WGSL `Ship` uniform before her shadow maps': the view-projection from the body origin, the
 * body-to-world rotation as three padded columns, the body origin from the eye, and the design waterline.
 */
const POSE_FLOATS = 16 + 12 + 4 + 4
/**
 * Floats of what follows her shadow maps': the mean colour of her own surfaces, padded, then the grid her ropes read
 * her light on, its first point and spacing and its points along each axis.
 */
const OWN_FLOATS = 12
const CLOSE_AT = POSE_FLOATS + SHADOW_FLOATS
const OWN_AT = CLOSE_AT + SHADOW_FLOATS
const SHIP_FLOATS = OWN_AT + OWN_FLOATS

const SHADOW_FORMAT: GPUTextureFormat = 'depth32float'

/**
 * The members of the WGSL `Ship` after her pose. Her ropes' shader declares the pose itself and takes these as they
 * stand here, so that it reads her shadow map through the same uniform.
 */
const shipShadeMembers = /* wgsl */ `
  // The design waterline: body z at x 0 and its rise per metre forward.
  waterline: vec4f,
  // World axes from the body origin to her shadow map's clip space, then the map's layer (negative: she has none this
  // frame), a texel's width in metres and in map widths.
  shadow: mat4x4f,
  shadow_lookup: vec4f,
  // The same of her close shadow map, then the share of her light read from it: nothing for a ship without one.
  close_shadow: mat4x4f,
  close_shadow_lookup: vec4f,
  // The mean colour of her own fixed surfaces, which light a point of her where they stand between it and the sky.
  own_colour: vec4f,
  // The grid of points over her her ropes read her light on: the first in the body frame with the spacing, m, then
  // the points along each axis.
  volume_origin: vec4f,
  volume_size: vec4f,
`

/** The uniform and the vertices a ship is drawn from, the same in her picture and in her shadow map. */
const shipDataWgsl = (group: number): string => /* wgsl */ `
struct Ship {
  view_projection: mat4x4f,
  rotation: mat3x3f,
  origin_from_eye: vec3f,
${shipShadeMembers}
}

struct Vertex {
  position: vec3f,
  material: f32,
  normal: vec3f,
  // The index of the direction its finish's grain or pattern runs along.
  lay: f32,
}

@group(${String(group)}) @binding(0) var<uniform> ship: Ship;
@group(${String(group)}) @binding(1) var<storage, read> vertices: array<Vertex>;
// Where each draw's vertices stand in the body frame, by its instance index: none for her hull and rig, whose
// vertices are written there, and for a fitting or a turning part of her dressing the frame it stands in this frame.
@group(${String(group)}) @binding(5) var<storage, read> poses: array<mat4x4f>;

fn placed(index: u32, instance: u32) -> vec3f {
  return (poses[instance] * vec4f(vertices[index].position, 1.0)).xyz;
}
`

/** The members of `Ship` that hold the matrix of each of her shadow maps, the whole-ship one first. */
const SHADOW_MATRICES = ['shadow', 'close_shadow'] as const
const WHOLE = 0
const CLOSE = 1

/** Her depth from the Sun: the same vertices, laid in a map by the `matrix` her picture reads that map with. */
const casterWgsl = (matrix: string): string => /* wgsl */ `
${shipDataWgsl(0)}

@vertex
fn vertex_main(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> @builtin(position) vec4f {
  return ship.${matrix} * vec4f(ship.rotation * placed(index, instance), 1.0);
}
`

/**
 * WGSL for the light her sails give a point of her, read from the `sails` buffer at `binding`: `sails_light`. It
 * expects `PI`.
 */
const sailLightWgsl = (group: number, binding: number, settings: RenderShipSettings): string => /* wgsl */ `
const SAIL_TRANSLUCENCY: f32 = ${settings.sailTranslucency.toFixed(4)};
const SAIL_COLOUR: vec3f = vec3f(${settings.sails.map((channel) => channel.toFixed(4)).join(', ')});

// A sail as the light it gives her other surfaces is found from: its outline's four corners in the body frame, tack,
// clew, then the two ends of its head. The first corner's last float is 1, and 0 where there is no sail.
struct Sail {
  corners: array<vec4f, 4>,
}

@group(${String(group)}) @binding(${String(binding)}) var<storage, read> sails: array<Sail>;

// One edge's term of Lambert's formula for the light of a polygon (Lambert 1760, as in Baum, Rushmeier and Winget
// 1989): \`a\` and \`b\` are unit vectors from the point to the edge's two ends, and the term is the angle between them
// along the unit normal of the plane through the point and the edge.
fn edge_term(a: vec3f, b: vec3f) -> vec3f {
  let square = cross(a, b);
  let sine = length(square);
  if (sine < 1e-6) { return vec3f(0.0); }
  return acos(clamp(dot(a, b), -1.0, 1.0)) / sine * square;
}

struct Cloth {
  // The share of what a face sees that the sails fill, weighted by the cosine, of the whole it could see.
  share: f32,
  // The irradiance the sails give the face.
  light: vec3f,
}

// What her sails give a point of her with \`normal\`, both in the body frame. A sail is taken as the flat outline of
// its four corners, a matt sheet lit by the Sun on one face, \`square_on\` being the Sun's irradiance square on, and
// glowing on the other with the share of that light the cloth lets through; both faces see half the sky, whose
// irradiance on a level face is \`level\`. Nothing is taken to stand between the sail and the point, or the sail and
// the Sun, and the part of a sail behind the face's own plane is not cut off.
fn sails_light(point: vec3f, normal: vec3f, to_sun: vec3f, square_on: vec3f, level: vec3f) -> Cloth {
  var cloth = Cloth(0.0, vec3f(0.0));
  for (var i = 0u; i < arrayLength(&sails); i += 1u) {
    let sail = sails[i];
    let v0 = sail.corners[0].xyz - point;
    let v1 = sail.corners[1].xyz - point;
    let v2 = sail.corners[2].xyz - point;
    let v3 = sail.corners[3].xyz - point;
    // A point at a corner of the sail sees none of it.
    let nearest = min(min(dot(v0, v0), dot(v1, v1)), min(dot(v2, v2), dot(v3, v3)));
    if (sail.corners[0].w == 0.0 || nearest < 1e-8) { continue; }
    let u0 = normalize(v0);
    let u1 = normalize(v1);
    let u2 = normalize(v2);
    let u3 = normalize(v3);
    var toward = 0.5 * (edge_term(u0, u1) + edge_term(u1, u2) + edge_term(u2, u3) + edge_term(u3, u0));
    // The sum points to the sail or away from it by the way round its corners are seen, and a sail is seen from
    // both sides.
    toward *= sign(dot(toward, v0 + v1 + v2 + v3));
    let share = max(dot(toward, normal), 0.0) / PI;
    let across = cross(sail.corners[1].xyz - sail.corners[0].xyz, sail.corners[3].xyz - sail.corners[0].xyz);
    if (dot(across, across) < 1e-12) { continue; }
    let facing = normalize(across);
    let towards_sun = dot(facing, to_sun);
    // The point is on the Sun's side of the cloth, or the cloth is between them.
    let through = select(SAIL_TRANSLUCENCY, 1.0, towards_sun * dot(facing, -v0) > 0.0);
    cloth.share += share;
    cloth.light += share * SAIL_COLOUR * (through * abs(towards_sun) * square_on + 0.5 * level);
  }
  return cloth;
}
`

/**
 * WGSL for the share of the Sun the fixed surfaces that block a point have: `blockers_sunlit`. It expects the `ship`
 * uniform and `sunlit_share` of `shadowWgsl`.
 */
const blockersWgsl = (settings: RenderShipSettings): string => /* wgsl */ `
const LIGHT_SPACING: f32 = ${settings.skylight.spacing.toFixed(4)};

// The share of the Sun the fixed surfaces that block a point have, their middle at \`middle\` in the body frame and
// \`off\` metres from the point. All that is known of them is that middle, so they are taken to fill the ball round it
// that reaches the point, and to have the share of the Sun that reaches the ball. What a point is lit by is drawn
// evenly between points LIGHT_SPACING apart, which cannot show anything finer, so the ball is no smaller than that:
// under it a shadow's edge would be found at one point and missed at the next, and be drawn as the triangles between.
fn blockers_sunlit(middle: vec3f, off: f32) -> f32 {
  return sunlit_share(ship.rotation * middle, max(off, LIGHT_SPACING));
}
`

const skylightOf = (settings: RenderShipSettings): SkylightSettings => ({
  ...settings.skylight,
  offsetTexels: settings.shadowOffsetTexels,
})

/**
 * WGSL for the light of a point of a rope in a ship's shade, in the group the ropes read her shadow map through:
 * `shade_light`, as `RopeShade.wgsl` describes it. What a point over her deck sees of the sky and of her was asked
 * at load on a grid, of points that face up as a rope lying on a deck mostly does, and is read between its points.
 */
const ropeLightWgsl = (group: number, settings: RenderShipSettings): string => /* wgsl */ `
${seenWgsl(skylightOf(settings))}
${blockersWgsl(settings)}
${sailLightWgsl(group, 4, settings)}
@group(${String(group)}) @binding(3) var<storage, read> volume: array<Seen>;

// What the point at \`body\` sees, drawn evenly between the eight points of the grid round it.
fn outlook_at(body: vec3f) -> Outlook {
  let size = vec3i(ship.volume_size.xyz);
  let at = clamp((body - ship.volume_origin.xyz) / ship.volume_origin.w, vec3f(0.0), vec3f(size - 1));
  let low = min(vec3i(at), size - 2);
  let share = at - vec3f(low);
  var seen = Seen(vec4f(0.0), vec4f(0.0));
  for (var k = 0; k < 8; k += 1) {
    let step = vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    let corner = low + step;
    let weights = mix(1.0 - share, share, vec3f(step));
    let weight = weights.x * weights.y * weights.z;
    let found = volume[(corner.z * size.y + corner.y) * size.x + corner.x];
    seen.sky += weight * found.sky;
    seen.blockers += weight * found.blockers;
  }
  return outlook_of(seen);
}

fn shade_light(world: vec3f, relative: vec3f, normal: vec3f) -> vec4f {
  // The frames are turns, so a vector in the body frame is the transpose's.
  let body = relative * ship.rotation;
  let found = outlook_at(body);
  let square_on = sun_and_sky_irradiance(world, sun_direction()).sun;
  let level = sun_and_sky_irradiance(world, vec3f(0.0, 0.0, 1.0)).sky;
  let to_sun = sun_direction() * ship.rotation;
  let facing = normal * ship.rotation;
  let cloth = sails_light(body, facing, to_sun, square_on, level);
  // Her fixed surfaces round the point, lit as her own vertices take theirs to be.
  let middle = body + found.toward;
  let off = length(found.toward);
  let blockers = sails_light(middle, select(facing, -found.toward / off, off > 0.0), to_sun, square_on, level);
  let own = ship.own_colour.rgb
    * (0.25 * square_on * blockers_sunlit(middle, off) + blockers.light + 0.5 * level * found.sky);
  return vec4f(own * found.blocked + cloth.light * found.sky, found.sky * (1.0 - cloth.share));
}
`

const shadowLookupOf = (settings: RenderShipSettings): ShadowLookup => ({
  offsetTexels: settings.shadowOffsetTexels,
  searchTaps: settings.shadowSearchTaps,
  filterTaps: settings.shadowFilterTaps,
})

const shipWgsl = (sceneWgsl: string, group: number, settings: RenderShipSettings): string => /* wgsl */ `
${sceneWgsl}
${shipDataWgsl(group)}
${shadowWgsl(group, { map: 2, close: 10, compare: 3, depths: 9 }, shadowLookupOf(settings))}
${reflectionWgsl(settings.sea)}
${seenWgsl(skylightOf(settings))}
${blockersWgsl(settings)}

const HULL: u32 = ${String(MATERIAL.hull)}u;
const BLADE: u32 = ${String(MATERIAL.blade)}u;
const SAIL: u32 = ${String(MATERIAL.sail)}u;

// What each material is painted in: the renderer's own five, then the finishes of her dressing.
struct Paint {
  colour: vec3f,
  roughness: f32,
  reflectance: f32,
  // 1 for a metal, 0 for anything else.
  metal: f32,
  // A moulded pattern of diamonds: m from one to the next along its row and m they stand proud. No pattern at 0.
  pitch: f32,
  height: f32,
  // Wood: the colour its planks range to from its own, and m across a plank. No grain at 0.
  grain: vec3f,
  plank: f32,
}

// A direction a grain or a pattern runs along and the two square to it and to each other, all fixed in the frame the
// part's vertices are written in.
struct Lay {
  along: vec4f,
  side: vec4f,
  over: vec4f,
}

@group(${String(group)}) @binding(4) var<storage, read> paints: array<Paint>;
@group(${String(group)}) @binding(6) var<storage, read> lays: array<Lay>;
// What each vertex was found to see past her own fixed surfaces when she was loaded.
@group(${String(group)}) @binding(7) var<storage, read> seen: array<Seen>;

${sailLightWgsl(group, 8, settings)}

// The PCG hash of Jarzynski and Olano 2020, "Hash Functions for GPU Rendering", whose constants are its own.
fn pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

// How far a plank's colour lies from the wood's own toward its second, from 0 to 1: the same wherever the plank is
// seen, and another for the next plank and for another wood.
fn plank_share(plank: f32, wood: u32) -> f32 {
  return f32(pcg(bitcast<u32>(i32(plank)) + pcg(wood))) / 4294967296.0;
}

// The colour of wood \`at\` planks across its lay, where one pixel spans \`per_pixel\` planks.
fn wood_colour(finish: Paint, wood: u32, at: f32, per_pixel: f32) -> vec3f {
  let plank = floor(at);
  let within = at - plank;
  let span = max(per_pixel, 1e-6);
  // A pixel that lies over a seam sees both planks, each by the share of the pixel on it.
  let past_last = saturate(0.5 + within / span);
  let into_next = saturate(0.5 + (within - 1.0) / span);
  let seen = mix(
    mix(plank_share(plank - 1.0, wood), plank_share(plank, wood), past_last),
    plank_share(plank + 1.0, wood),
    into_next,
  );
  // Planks narrower than a pixel are seen as their mean, which lies half way between the two colours.
  return mix(finish.colour, finish.grain, mix(seen, 0.5, smoothstep(0.5, 1.0, per_pixel)));
}

struct Moulded {
  // The rise of the surface per metre along the lay and across it.
  slope: vec2f,
  // What the faces too fine to draw add to the square of the reflection's width.
  spread: f32,
}

// A moulded pattern of diamonds at a place given in pitches along the lay and across it, with that place's change from
// one pixel to the next across the picture and down it. A diamond is a low pyramid: its peak in the middle of a cell
// that is a unit square in the two directions along its edges, its four faces falling to the cell's edges.
fn diamonds(finish: Paint, along: f32, across: f32, d_along: vec2f, d_across: vec2f) -> Moulded {
  let from_peak = fract(vec2f(along + across, along - across)) - 0.5;
  // Every face rises by this much per metre along the lay and by as much across it.
  let rise = 2.0 * finish.height / finish.pitch;
  let fall = select(
    vec2f(0.0, -sign(from_peak.y)),
    vec2f(-sign(from_peak.x), 0.0),
    abs(from_peak.x) > abs(from_peak.y),
  );
  let per_pixel = max(
    abs(d_along.x + d_across.x) + abs(d_along.y + d_across.y),
    abs(d_along.x - d_across.x) + abs(d_along.y - d_across.y),
  );
  // At two pixels a cell, the Nyquist limit, a pattern cannot be told from its alias: it is whole at twice as many
  // and gone by then. The faces that are not drawn still turn the light aside, and their slopes, whose variance is
  // the rise squared each way, widen the reflection by twice that (Tokuyoshi and Kaplanyan 2019, "Improved Geometric
  // Specular Antialiasing").
  let resolved = 1.0 - smoothstep(0.25, 0.5, per_pixel);
  return Moulded(
    resolved * rise * vec2f(fall.x + fall.y, fall.x - fall.y),
    (1.0 - resolved) * 2.0 * rise * rise,
  );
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
  // World axes from the body origin, where her shadow map is laid.
  @location(6) relative: vec3f,
  // The vertex as it is written, in its part's own frame, which a grain and a pattern are fixed in.
  @location(7) own: vec3f,
  // The lay its finish runs along, and the frame its draw stands in.
  @location(8) @interpolate(flat) lay: u32,
  @location(9) @interpolate(flat) instance: u32,
  // The share of the sky the point sees past her fixed surfaces, the share of their radiosity that lights it, and
  // the share of what it sees that her sails fill.
  @location(10) sky: vec3f,
  // The irradiance her sails give the point.
  @location(11) sail_light: vec3f,
  // The radiosity the fixed surfaces that block the point have from the Sun and her sails, and from the sky where
  // they see all of it.
  @location(12) own_sun: vec3f,
  @location(13) own_sky: vec3f,
}

@vertex
fn vertex_main(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Varying {
  let v = vertices[index];
  let body = placed(index, instance);
  let pose = poses[instance];
  let relative = ship.rotation * body;
  // Dropped by the planet's curvature as the drawn sea is, so she floats on the drawn surface.
  let drop = vec3f(0.0, 0.0, curvature_drop((ship.origin_from_eye + relative).xy));
  let from_eye = ship.origin_from_eye + relative - drop;
  let between = sky_radiance_to_point(camera.eye, camera.eye + from_eye);
  let world = camera.eye + from_eye;
  let square_on = sun_and_sky_irradiance(world, sun_direction()).sun;
  let level = sun_and_sky_irradiance(world, vec3f(0.0, 0.0, 1.0)).sky;
  let body_normal = mat3x3f(pose[0].xyz, pose[1].xyz, pose[2].xyz) * v.normal;
  // The frames are turns, so the Sun's direction in the body frame is the transpose's.
  let cloth = sails_light(body, body_normal, sun_direction() * ship.rotation, square_on, level);
  let found = outlook_of(seen[index]);
  let middle = body + found.toward;
  let off = length(found.toward);
  let back = select(body_normal, -found.toward / off, off > 0.0);
  let blockers = sails_light(middle, back, sun_direction() * ship.rotation, square_on, level);
  return Varying(
    ship.view_projection * vec4f(relative - drop, 1.0),
    from_eye,
    ship.rotation * body_normal,
    body,
    u32(v.material),
    between.transmittance,
    between.radiance,
    relative,
    v.position,
    u32(v.lay),
    instance,
    vec3f(found.sky, found.blocked, cloth.share),
    cloth.light,
    // A convex body's mean projected area is a quarter of its surface (Cauchy), so its faces are lit on the mean by
    // a quarter of the Sun's irradiance square on, and faces turned every way see on the mean half the sky. The
    // surfaces that block this point have the Sun as far as it reaches the space round the middle of them: a shaded
    // wall is lit by the sunlit seat it faces, and a well in a sail's shadow by nothing of the Sun's. Her sails light
    // them as they light a face at that middle turned back toward the point, which is what a seat under the mainsail
    // gives the wall beside it.
    ship.own_colour.rgb * (0.25 * square_on * blockers_sunlit(middle, off) + blockers.light),
    ship.own_colour.rgb * 0.5 * level,
  );
}

@fragment
fn fragment_main(in: Varying) -> @location(0) vec4f {
  // How far the next pixel across the picture, and the next down it, lies from this one on the part.
  let to_next = dpdx(in.own);
  let to_lower = dpdy(in.own);
  // The face as its vertices give it, which her shadow map is read by.
  var face = normalize(in.normal);
  // Cloth has two faces and the eye sees whichever faces it; every other part is a closed surface seen from outside.
  if (in.material == SAIL && dot(face, in.from_eye) > 0.0) {
    face = -face;
  }
  // The bottom paint runs up the hull to the design waterline.
  var material = in.material;
  if (material == HULL && in.body.z < ship.waterline.x + ship.waterline.y * in.body.x) {
    material = BLADE;
  }
  let finish = paints[material];
  var albedo = finish.colour;
  var normal = face;
  // The width of the reflection's distribution, the roughness squared.
  var width = finish.roughness * finish.roughness;
  if (finish.plank > 0.0 || finish.pitch > 0.0) {
    let pose = poses[in.instance];
    let to_world = ship.rotation * mat3x3f(pose[0].xyz, pose[1].xyz, pose[2].xyz);
    // The frames are turns, so the way back is the transpose.
    let own_normal = face * to_world;
    let lay = lays[in.lay];
    // Planks lie side by side, and a pattern's rows, along whichever of the two directions square to the lay lies
    // more in the surface.
    let across = select(
      lay.over.xyz,
      lay.side.xyz,
      abs(dot(own_normal, lay.side.xyz)) < abs(dot(own_normal, lay.over.xyz)),
    );
    if (finish.plank > 0.0) {
      let per_pixel = (abs(dot(to_next, across)) + abs(dot(to_lower, across))) / finish.plank;
      albedo = wood_colour(finish, material, dot(in.own, across) / finish.plank, per_pixel);
    }
    if (finish.pitch > 0.0) {
      let moulded = diamonds(
        finish,
        dot(in.own, lay.along.xyz) / finish.pitch,
        dot(in.own, across) / finish.pitch,
        vec2f(dot(to_next, lay.along.xyz), dot(to_lower, lay.along.xyz)) / finish.pitch,
        vec2f(dot(to_next, across), dot(to_lower, across)) / finish.pitch,
      );
      // A surface that rises along a direction leans its normal back along that direction laid into it.
      let along_in = lay.along.xyz - own_normal * dot(own_normal, lay.along.xyz);
      let across_in = across - own_normal * dot(own_normal, across);
      normal = to_world * normalize(own_normal - moulded.slope.x * along_in - moulded.slope.y * across_in);
      width = sqrt(width * width + moulded.spread);
    }
  }
  let roughness = sqrt(width);
  let world = camera.eye + in.from_eye;
  let to_eye = -normalize(in.from_eye);
  let n_v = max(dot(normal, to_eye), 1e-4);
  // A metal reflects in its own colour and scatters nothing back; anything else reflects white off its face, and the
  // light that goes in comes back out in its colour.
  let square_on = mix(vec3f(finish.reflectance), albedo, finish.metal);
  let within = albedo * (1.0 - finish.metal);

  let light = sun_and_sky_irradiance(world, normal);
  let sees_sun = sun_visibility(in.relative, face, in.position.xy);
  let sun = light.sun * sees_sun;
  // Her fixed surfaces round the point are taken to see as much of the sky as the point does.
  let own_light = in.own_sun + in.own_sky * in.sky.x;
  // The sky lights the face by the share of it the face sees past her fixed surfaces and her sails, and those light
  // it where they stand in the way. Her sails stand over her as the sky does, so her fixed surfaces are taken to
  // hide as much of them from the face as they hide of the sky.
  var irradiance = sun
    + light.sky * in.sky.x * (1.0 - in.sky.z)
    + own_light * in.sky.y
    + in.sail_light * in.sky.x;
  if (in.material == SAIL) {
    // The Sun on the far face comes through the cloth, so the lookup is made beyond it: the cloth does not shade its
    // own glow, and the mast or another sail standing between it and the Sun does.
    irradiance += SAIL_TRANSLUCENCY * sun_and_sky_irradiance(world, -normal).sun * sun_visibility(in.relative, -face, in.position.xy);
  }

  // The Sun's own reflection. \`sun\` is irradiance on the face, so it already holds the cosine to the Sun.
  let to_sun = sun_direction();
  let half_way = normalize(to_eye + to_sun);
  let glint = ggx_distribution(max(dot(normal, half_way), 0.0), width)
    * ggx_visibility(n_v, max(dot(normal, to_sun), 0.0), width)
    * fresnel(square_on, max(dot(to_eye, half_way), 0.0)) * sun;

  let share = reflected_share(square_on, roughness, n_v);
  // What the face mirrors is blocked as its sky is, and shows her own surfaces there: a matt surface of radiosity B
  // has the radiance B / pi.
  let mirrored = mix(own_light / PI, surroundings(world, reflect(-to_eye, normal), roughness), in.sky.x) * share;
  let scattered = within / PI * irradiance * (1.0 - share);
  return vec4f((scattered + glint + mirrored) * in.transmittance + in.in_scatter, 1.0);
}
`

/** A definition's fixed hull on the GPU, shared by every ship of that definition. */
interface HullBuffers {
  /** Her hull, with the parts of her dressing that do not move in its fixed mesh. */
  readonly meshes: HullMeshes
  /** What of her dressing is drawn in a frame of its own: her fittings, her wires' terminals and her turning parts. */
  readonly posed: readonly PosedRange[]
  /** Her dressing's fittings and ropes, absent on a ship drawn as her hull and rig alone. */
  readonly rigging: Rigging | undefined
  /** The WGSL `Paint` of each material, and the WGSL `Lay` of each direction a grain or a pattern runs along. */
  readonly paints: GPUBuffer
  readonly lays: GPUBuffer
  /** What each of her vertices sees past her fixed surfaces, and those surfaces' mean colour. */
  readonly seen: GPUBuffer
  /** The same asked of a grid of points through the box her fixed surfaces lie in, for her ropes. */
  readonly volume: LightVolume
  readonly ownColour: Vec3
  /** The corners of the box her hull and blades lie in, body frame, for the sphere her shadow map is fitted to. */
  readonly corners: readonly Vec3[]
  /** Points of her fixed surfaces above her design waterline, body frame, three floats each: what an eye comes near. */
  readonly surface: Float32Array
  readonly vertices: GPUBuffer
  readonly indices: GPUBuffer
  /** Indices of what stands still in the body frame; what is posed follows, each a range of its own. */
  readonly indexCount: number
}

/** A mesh in the hull's buffers that is written in a frame of its own, and what places that frame each frame. */
interface PosedRange {
  readonly first: number
  readonly count: number
  /** The sail set it is rigged with, undefined when it is always there. */
  readonly sailSet: string | undefined
  readonly by:
    | { readonly fitting: string; readonly hand: Hand }
    | { readonly wire: string; readonly end: 'start' | 'end'; readonly hand: Hand }
    | { readonly turning: TurningPart }
}

/** What a definition's dressing gives every ship of it to lay her fittings, wires and ropes by each frame. */
interface Rigging {
  readonly dressing: Dressing
  /** The sections of her spars that are not round, by the spar's id. */
  readonly sections: ReadonlyMap<string, SparSection>
  /** Places the fittings no rope moves for a frame's rig. */
  readonly place: (rig: RigState) => SolvedFittings
  /** The height of her surfaces from above, which a rope's tail lies on. */
  readonly surface: SurfaceHeight
}

/** One ship's GPU state and what her frame reads. */
interface Drawn {
  readonly ship: DrawnShip
  readonly hull: HullBuffers
  readonly plan: RigPlan
  /** Her rig's nodes and spars by id, as the derived buffer orders them. */
  readonly nodeIndex: ReadonlyMap<string, number>
  readonly sparIndex: ReadonlyMap<string, number>
  /** Her sails by id, as the derived buffer orders their strips. */
  readonly sailIndex: ReadonlyMap<string, number>
  /** Her dressing's ropes and standing wires as they are laid each frame. */
  readonly routes: ShipRoutes | undefined
  readonly wires: ((rig: RigState) => SolvedWires) | undefined
  /** What she carries with her sail sets of all that is drawn in a frame of its own. */
  readonly posed: readonly PosedRange[]
  /** A frame for each draw's instance index: none first, then one for each of `posed`. */
  readonly poses: GPUBuffer
  readonly poseData: Float32Array<ArrayBuffer>
  /** The id of her one pivot control, absent on a ship with no helm. */
  readonly helm: string | undefined
  readonly uniform: GPUBuffer
  readonly uniformData: Float32Array<ArrayBuffer>
  readonly rigVertices: GPUBuffer
  readonly rigData: Float32Array<ArrayBuffer>
  /** Zeros for her rig's vertices, which nothing was found to block: they stand in the open. */
  readonly rigSeen: GPUBuffer
  /** The shadow maps, her light on its grid and her sails as her ropes' shader reads them, in a group of its own. */
  readonly ropeShade: GPUBindGroup
  /** The WGSL `Sail` of each of her sails, written every frame. */
  readonly sails: GPUBuffer
  readonly sailData: Float32Array<ArrayBuffer>
  readonly hullGroup: GPUBindGroup
  readonly rigGroup: GPUBindGroup
  /** The same two buffers with her uniform, for her shadow map's pass, which cannot hold the map it draws into. */
  readonly hullCaster: GPUBindGroup
  readonly rigCaster: GPUBindGroup
  readonly ropes: ShipRopes
}

/** What points over a ship see past her fixed surfaces, on a grid in the body frame. */
interface LightVolume {
  /** One WGSL `Seen` a point, x running fastest and z slowest. */
  readonly seen: GPUBuffer
  /** The points asked, kept while the answer is. */
  readonly points: GPUBuffer
  readonly origin: Vec3
  /** m between points. */
  readonly spacing: number
  /** Points along each axis. */
  readonly size: Vec3
}

/** The whole-ship shadow maps of the ships that have one, a layer each, and the close one of the ship nearest the eye. */
interface ShadowMaps {
  readonly texture: GPUTexture
  readonly close: GPUTexture
  readonly closeView: GPUTextureView
  /** Every layer, as the picture samples them. */
  readonly all: GPUTextureView
  /** One view a layer, as a pass draws into it. */
  readonly layers: readonly GPUTextureView[]
}

/** Floats of the WGSL `Sail`: four corners, each padded. */
const SAIL_FLOATS = 16

/** Floats of the WGSL `Paint`. */
const PAINT_FLOATS = 12
const FORE_AND_AFT: Vec3 = [1, 0, 0]

/**
 * The WGSL `Lay` of a direction: the direction, and two more square to it and to each other. They are fixed by the
 * direction alone, so that planks along one lay are cut the same way on every part: the first is level where the lay
 * is, square to the body axis the lay runs least along, the upward one where two are alike.
 */
const layFrame = (direction: Vec3): number[] => {
  const along = normalize(direction, FORE_AND_AFT)
  const size = (axis: number): number => Math.abs(along[axis] ?? 0)
  const least = [1, 0].reduce((best, axis) => (size(axis) < size(best) ? axis : best), 2)
  const side = normalize(cross([least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0], along), [0, 1, 0])
  return [...along, 0, ...side, 0, ...cross(along, side), 0]
}

/** The frame of a part turned right-handed about its axis by `angle`, rad, by Rodrigues' rotation. */
const turnedPose = (part: TurningPart, angle: number): Pose => {
  const axis = normalize(part.direction, [0, 0, 1])
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const turned = (p: Vec3): Vec3 => add(add(scale(p, c), scale(cross(axis, p), s)), scale(axis, dot(axis, p) * (1 - c)))
  // The axis's own point stays where it is.
  return {
    origin: sub(part.point, turned(part.point)),
    x: turned([1, 0, 0]),
    y: turned([0, 1, 0]),
    z: turned([0, 0, 1]),
  }
}

/** Floats of one frame among the WGSL `poses`, a column-major mat4x4f. */
const POSE_MATRIX_FLOATS = 16
const NO_POSE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const NOWHERE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
const matrixOf = ({ origin, x, y, z }: Pose): number[] => [...x, 0, ...y, 0, ...z, 0, ...origin, 1]

/** Writes a frame's wires to the rope renderer. A wire is not hauled, so its pattern stays where it is on it. */
const writeWires = (solved: SolvedWires, ropes: RopeWriter): void => {
  for (const { style, points } of solved.wires) {
    ropes.begin(style, 0)
    for (let i = 0; i + 2 < points.length; i += 3) ropes.point(points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)
  }
}

/** Two meshes as one, the second's indices moved past the first's vertices. */
const joined = (a: Mesh, b: Mesh): Mesh => {
  const vertices = new Float32Array(a.vertices.length + b.vertices.length)
  vertices.set(a.vertices)
  vertices.set(b.vertices, a.vertices.length)
  const indices = new Uint32Array(a.indices.length + b.indices.length)
  indices.set(a.indices)
  indices.set(
    b.indices.map((index) => index + a.vertices.length / VERTEX_FLOATS),
    a.indices.length,
  )
  return { vertices, indices }
}

/** The mean colour of a mesh's surface, each triangle's paint weighted by its area; `paints` holds the WGSL `Paint`s. */
const meanColour = (mesh: Mesh, paints: Float32Array): Vec3 => {
  const { vertices, indices } = mesh
  const corner = (index: number): Vec3 => [
    vertices[index * VERTEX_FLOATS] ?? 0,
    vertices[index * VERTEX_FLOATS + 1] ?? 0,
    vertices[index * VERTEX_FLOATS + 2] ?? 0,
  ]
  let sum: Vec3 = [0, 0, 0]
  let area = 0
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [indices[i] ?? 0, indices[i + 1] ?? 0, indices[i + 2] ?? 0]
    const twice = cross(sub(corner(b), corner(a)), sub(corner(c), corner(a)))
    const size = Math.hypot(twice[0], twice[1], twice[2])
    const paint = PAINT_FLOATS * (vertices[a * VERTEX_FLOATS + 3] ?? 0)
    sum = add(sum, scale([paints[paint] ?? 0, paints[paint + 1] ?? 0, paints[paint + 2] ?? 0], size))
    area += size
  }
  return area > 0 ? scale(sum, 1 / area) : [0, 0, 0]
}

/** The box that holds every vertex of `mesh`: its least and greatest corner. */
const boxOf = (mesh: Mesh): { readonly low: Vec3; readonly high: Vec3 } => {
  const low: [number, number, number] = [Infinity, Infinity, Infinity]
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let at = 0; at < mesh.vertices.length; at += VERTEX_FLOATS) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = mesh.vertices[at + axis] ?? 0
      low[axis] = Math.min(low[axis] ?? value, value)
      high[axis] = Math.max(high[axis] ?? value, value)
    }
  }
  return { low, high }
}

/**
 * The vertices of `mesh` over the plane `z` + `slope` x, one for each cell of a grid `spacing` wide: enough of a mesh with
 * no longer edges to say where its surfaces are to within a cell.
 */
const surfacePoints = (mesh: Mesh, z: number, slope: number, spacing: number): Float32Array => {
  const cells = new Map<string, Vec3>()
  for (let at = 0; at < mesh.vertices.length; at += VERTEX_FLOATS) {
    const p: Vec3 = [mesh.vertices[at] ?? 0, mesh.vertices[at + 1] ?? 0, mesh.vertices[at + 2] ?? 0]
    if (p[2] < z + slope * p[0]) continue
    cells.set(p.map((value) => Math.floor(value / spacing)).join(' '), p)
  }
  return Float32Array.from([...cells.values()].flat())
}

/** The corners of the box that holds every vertex of `meshes` and of the dressing's turning `parts`, body frame. */
const boxCorners = (meshes: HullMeshes, parts: readonly TurningPart[]): readonly Vec3[] => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (const { vertices } of [meshes.fixed, ...[...meshes.turning, ...parts].map((part) => part.mesh)]) {
    for (let o = 0; o < vertices.length; o += VERTEX_FLOATS) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = vertices[o + axis] ?? 0
        low[axis] = Math.min(low[axis] ?? value, value)
        high[axis] = Math.max(high[axis] ?? value, value)
      }
    }
  }
  const pick = (bit: number, axis: number): number => ((bit & 1) === 1 ? high[axis] : low[axis]) ?? 0
  return Array.from({ length: 8 }, (_, corner): Vec3 => [pick(corner, 0), pick(corner >> 1, 1), pick(corner >> 2, 2)])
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
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth', viewDimension: '2d-array' },
      },
      { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      {
        binding: 5,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' },
      },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 9, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'non-filtering' } },
      {
        binding: 10,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth', viewDimension: '2d-array' },
      },
    ],
  })
  const casterLayout = device.createBindGroupLayout({
    label: 'ship caster',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  })
  // A point is lit where its depth from the Sun is no greater than the map's; linear filtering takes the mean of that
  // test over the four nearest texels.
  const shadowSampler = device.createSampler({
    label: 'ship shadow',
    compare: 'less-equal',
    magFilter: 'linear',
    minFilter: 'linear',
  })
  // The depths themselves are read where the gap to what casts a shadow is wanted: a depth has no mean worth taking.
  const shadowDepths = device.createSampler({ label: 'ship shadow depths' })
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
  // The ropes read the ships' shadow maps through a group of their own, after their own bindings.
  const ropeShadeLayout = device.createBindGroupLayout({
    label: 'rope shade',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'non-filtering' } },
      // Her light on a grid of points over her, and her sails, which a rope in her shade is lit by.
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    ],
  })
  const ropeRenderer = createRopeRenderer(target, {
    // A wire of steel mirrors the sea her own surfaces mirror.
    sea: settings.sea,
    shade: {
      shipMembers: shipShadeMembers,
      wgsl: (group) =>
        shadowWgsl(group, { map: 0, close: 5, compare: 1, depths: 2 }, shadowLookupOf(settings)) +
        ropeLightWgsl(group, settings),
      layout: ropeShadeLayout,
      // Her ropes cast into the maps her own surfaces do, by each one's matrix and no narrower than one of its texels.
      suns: SHADOW_MATRICES.map((matrix) => ({
        matrix: `ship.${matrix}`,
        texel: `ship.${matrix}_lookup.y`,
        depthFormat: SHADOW_FORMAT,
      })),
    },
  })
  // Depth alone, nearest the Sun kept. No depth is pushed back: the lookup follows the slope of the face it lights.
  const casterPipelineFor = (matrix: string): GPURenderPipeline =>
    device.createRenderPipeline({
      label: 'ship caster',
      layout: device.createPipelineLayout({ label: 'ship caster', bindGroupLayouts: [casterLayout] }),
      vertex: {
        module: device.createShaderModule({ label: 'ship caster', code: casterWgsl(matrix) }),
        entryPoint: 'vertex_main',
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: SHADOW_FORMAT,
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    })
  const casterPipelines = [
    casterPipelineFor(SHADOW_MATRICES[WHOLE]),
    casterPipelineFor(SHADOW_MATRICES[CLOSE]),
  ] as const

  /** The renderer's own materials as `Paint` rows, in the order of `MATERIAL`. */
  const ownPaints = (): number[] => {
    const rows: [number, Albedo, Finish][] = [
      [MATERIAL.hull, settings.topsides, settings.finishes.topsides],
      [MATERIAL.deck, settings.deck, settings.finishes.deck],
      [MATERIAL.blade, settings.bottom, settings.finishes.bottom],
      [MATERIAL.spar, settings.spars, settings.finishes.spars],
      [MATERIAL.sail, settings.sails, settings.finishes.sails],
    ]
    return rows
      .sort((a, b) => a[0] - b[0])
      .flatMap(([, colour, finish]) => [
        ...colour,
        finish.roughness,
        finish.reflectance,
        finish.metal ? 1 : 0,
        // None of the renderer's own materials has a pattern or a grain.
        ...[0, 0, 0, 0, 0, 0],
      ])
  }
  const skylight = createSkylightBaker(device, skylightOf(settings))
  // What her rig is drawn with in place of her sails: none, since a sail does not light itself or her spars here.
  const noSails = device.createBuffer({
    label: 'no sails',
    size: 4 * SAIL_FLOATS,
    usage: GPUBufferUsage.STORAGE,
  })
  const hulls = new Map<ShipDefinition, HullBuffers>()
  const hullFor = (definition: ShipDefinition, dressing: DressingInput | undefined): HullBuffers => {
    const known = hulls.get(definition)
    if (known !== undefined) return known
    const own = ownPaints()
    // Her dressing's finishes follow the renderer's own materials, so a vertex of hers names one by that sum.
    const materialBase = own.length / PAINT_FLOATS
    const parsed = dressing === undefined ? undefined : parseDressing(dressing, definition)
    const dressed = parsed === undefined ? undefined : expandDressing(parsed, definition, { materialBase })
    const bare = hullMeshes(definition.hull, settings, dressed === undefined ? 'flat' : (dressed.cap ?? 'none'))
    // What a corner of her fixed surfaces sees of the sky is drawn evenly to the next, so the corners stand close.
    const meshes: HullMeshes = {
      fixed: refined(dressed === undefined ? bare.fixed : joined(bare.fixed, dressed.fixed), settings.skylight.spacing),
      turning: bare.turning,
    }
    const paintData = Float32Array.from([
      ...own,
      ...(dressed?.finishes ?? []).flatMap((finish) => [
        ...finish.colour,
        finish.roughness,
        settings.dressingReflectance,
        finish.metal ? 1 : 0,
        finish.pattern?.pitch ?? 0,
        finish.pattern?.height ?? 0,
        ...(finish.grain?.colour ?? [0, 0, 0]),
        finish.grain?.width ?? 0,
      ]),
    ])
    const paints = device.createBuffer({
      label: `${definition.id} paints`,
      size: paintData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(paints, 0, paintData)
    // Her fittings, her wires' terminals and her turning parts follow her hull in the same buffers, each written in
    // a frame of its own and drawn where that frame stands this frame.
    const posedMeshes: { readonly mesh: Mesh; readonly sailSet: string | undefined; readonly by: PosedRange['by'] }[] =
      parsed === undefined || dressed === undefined
        ? []
        : [
            ...expandFittings(parsed, dressed.finishes, { materialBase }).meshes.map(({ mesh, sailSet, id, hand }) => ({
              mesh,
              sailSet,
              by: { fitting: id, hand },
            })),
            ...expandWires(parsed, dressed.finishes, { materialBase }).map(({ mesh, sailSet, id, end, hand }) => ({
              mesh,
              sailSet,
              by: { wire: id, end, hand },
            })),
            ...dressed.turning.map((turning) => ({ mesh: turning.mesh, sailSet: undefined, by: { turning } })),
          ]
    const posed: PosedRange[] = []
    const whole = posedMeshes.reduce((mesh, { mesh: own, sailSet, by }) => {
      posed.push({ first: mesh.indices.length, count: own.indices.length, sailSet, by })
      return joined(mesh, own)
    }, meshes.fixed)
    const layData = Float32Array.from((dressed?.lays ?? [FORE_AND_AFT]).flatMap(layFrame))
    const lays = device.createBuffer({
      label: `${definition.id} lays`,
      size: layData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(lays, 0, layData)
    const fields =
      dressed === undefined
        ? undefined
        : new Map([...dressed.surfaces].map(([name, faces]) => [name, heightField(faces)]))
    const rigging: Rigging | undefined =
      parsed === undefined || dressed === undefined
        ? undefined
        : {
            dressing: parsed,
            sections: sparSections(parsed, definition),
            place: solveFittings(parsed, definition, dressed.surfaces),
            surface: (name, x, y) => fields?.get(name)?.heightAt(x, y),
          }
    const vertices = device.createBuffer({
      label: `${definition.id} hull`,
      size: whole.vertices.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(vertices, 0, whole.vertices)
    const indices = device.createBuffer({
      label: `${definition.id} hull indices`,
      size: whole.indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(indices, 0, whole.indices)
    const corners = boxCorners(meshes, dressed?.turning ?? [])
    const { flotation } = definition.hull.waveDrag
    const surface = surfacePoints(meshes.fixed, flotation.z, Math.tan(flotation.trim), settings.skylight.spacing)
    const lookedAt = { vertices, indices, indexCount: meshes.fixed.indices.length }
    // The grid her ropes read her light on fills the box of her fixed surfaces, its points as far apart as the corners
    // of those surfaces are drawn, and facing up: the light a rope lying on her deck has is mostly what falls on its
    // upper side.
    const spacing = settings.skylight.spacing
    const box = boxOf(meshes.fixed)
    const along = (low: number, high: number): number => Math.max(2, Math.ceil((high - low) / spacing) + 1)
    const size: Vec3 = [along(box.low[0], box.high[0]), along(box.low[1], box.high[1]), along(box.low[2], box.high[2])]
    const gridData = new Float32Array(size[0] * size[1] * size[2] * VERTEX_FLOATS)
    for (let k = 0; k < size[2]; k += 1) {
      for (let j = 0; j < size[1]; j += 1) {
        for (let i = 0; i < size[0]; i += 1) {
          const at = [box.low[0] + i * spacing, box.low[1] + j * spacing, box.low[2] + k * spacing]
          gridData.set([...at, 0, 0, 0, 1, 0], ((k * size[1] + j) * size[0] + i) * VERTEX_FLOATS)
        }
      }
    }
    const points = device.createBuffer({
      label: `${definition.id} light grid`,
      size: gridData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(points, 0, gridData)
    const pointCount = gridData.length / VERTEX_FLOATS
    const buffers = {
      meshes,
      posed,
      rigging,
      paints,
      lays,
      seen: skylight.bake(
        definition.id,
        lookedAt,
        { buffer: vertices, count: meshes.fixed.vertices.length / VERTEX_FLOATS },
        whole.vertices.length / VERTEX_FLOATS,
        boundOf(corners),
      ),
      volume: {
        seen: skylight.bake(
          `${definition.id} grid`,
          lookedAt,
          { buffer: points, count: pointCount },
          pointCount,
          boundOf(corners),
        ),
        points,
        origin: box.low,
        spacing,
        size,
      },
      ownColour: meanColour(meshes.fixed, paintData),
      corners,
      surface,
      vertices,
      indices,
      indexCount: meshes.fixed.indices.length,
    }
    hulls.set(definition, buffers)
    return buffers
  }

  /** What is posed, each drawn in the frame its instance index names; the hull's group and index buffer are set. */
  const drawPosed = (pass: GPURenderPassEncoder, entry: Drawn): void => {
    entry.posed.forEach(({ first, count }, i) => {
      pass.drawIndexed(count, 1, first, 0, 1 + i)
    })
  }

  /** Draws one ship's depth from the Sun into one of her maps, `map` its place among `SHADOW_MATRICES`. */
  const castInto = (
    encoder: GPUCommandEncoder,
    entry: Drawn,
    map: typeof WHOLE | typeof CLOSE,
    view: GPUTextureView,
    timestampWrites: GPURenderPassTimestampWrites | undefined,
  ): void => {
    const pass = encoder.beginRenderPass({
      label: `${entry.ship.regions.instance} ${map === CLOSE ? 'close ' : ''}shadow`,
      colorAttachments: [],
      depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
      ...(timestampWrites && { timestampWrites }),
    })
    pass.setPipeline(casterPipelines[map])
    pass.setBindGroup(0, entry.hullCaster)
    pass.setIndexBuffer(entry.hull.indices, 'uint32')
    pass.drawIndexed(entry.hull.indexCount)
    drawPosed(pass, entry)
    pass.setBindGroup(0, entry.rigCaster)
    pass.draw(entry.plan.vertexCount)
    // The ropes last: they bring a pipeline and a group of their own.
    ropeRenderer.beginCast(pass, map)
    entry.ropes.cast(pass)
    pass.end()
  }

  let drawn: Drawn[] = []
  let maps: ShadowMaps | undefined
  // The ships that have a map this frame, in layer order, as `prepare` chose them.
  let shadowed: readonly Drawn[] = []
  // The ship that has the close map this frame, and half the map's side, m.
  let close: { readonly entry: Drawn; readonly half: number } | undefined
  const release = (): void => {
    for (const ship of drawn) {
      ship.uniform.destroy()
      ship.rigVertices.destroy()
      ship.rigSeen.destroy()
      ship.sails.destroy()
      ship.poses.destroy()
      ship.ropes.destroy()
    }
    drawn = []
    shadowed = []
    close = undefined
    maps?.texture.destroy()
    maps?.close.destroy()
    maps = undefined
  }
  const createMaps = (count: number): ShadowMaps => {
    const [texture, close] = [
      device.createTexture({
        label: 'ship shadows',
        size: [settings.shadowMapSize, settings.shadowMapSize, count],
        format: SHADOW_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }),
      device.createTexture({
        label: 'close ship shadow',
        size: [settings.closeShadowMapSize, settings.closeShadowMapSize, 1],
        format: SHADOW_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }),
    ]
    const all = texture.createView({ dimension: '2d-array' })
    return {
      texture,
      close,
      // One layer, seen as an array so that one function reads either map.
      closeView: close.createView({ dimension: '2d-array' }),
      all,
      layers: Array.from({ length: count }, (_, layer) =>
        texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 }),
      ),
    }
  }

  return {
    setShips: (ships) => {
      release()
      if (ships.length === 0) return
      const created = createMaps(Math.min(ships.length, settings.shadowedShips))
      maps = created
      drawn = ships.map((ship) => {
        const hull = hullFor(ship.definition, ship.dressing)
        const rig = composeRig(ship.definition.rig, ship.sailSets)
        const { strips, spars } = ship.regions.derived
        const { rigging } = hull
        const routes =
          rigging === undefined ? undefined : createRouteSolver(rigging.dressing, rig, ship.sailSets, rigging.surface)
        const wires = rigging === undefined ? undefined : solveWires(rigging.dressing, ship.definition, ship.sailSets)
        const plan = rigPlan(
          rig,
          strips.length / 12,
          spars.length,
          hull.meshes.turning,
          settings,
          // A line that a rope of her dressing is led for, or that a wire bent on is the look of, is drawn by that.
          [
            ...(routes?.lines ?? []),
            ...(rigging?.dressing.wires ?? [])
              .filter(({ sailSet }) => sailSet === undefined || ship.sailSets.includes(sailSet))
              .flatMap((wire) => wire.lines),
          ],
          rigging?.sections,
        )
        const posed = hull.posed.filter(({ sailSet }) => sailSet === undefined || ship.sailSets.includes(sailSet))
        const poseData = new Float32Array(POSE_MATRIX_FLOATS * (1 + posed.length))
        poseData.set(NO_POSE)
        const poses = device.createBuffer({
          label: `${ship.regions.instance} poses`,
          size: poseData.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        device.queue.writeBuffer(poses, 0, poseData)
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
        const rigSeen = device.createBuffer({
          label: `${ship.regions.instance} rig skylight`,
          size: 4 * SEEN_FLOATS * Math.max(1, plan.vertexCount),
          usage: GPUBufferUsage.STORAGE,
        })
        const sailData = new Float32Array(SAIL_FLOATS * Math.max(1, plan.sailCount))
        const sails = device.createBuffer({
          label: `${ship.regions.instance} sails`,
          size: sailData.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        const group = (label: string, vertices: GPUBuffer, seen: GPUBuffer, cloth: GPUBuffer): GPUBindGroup =>
          device.createBindGroup({
            label,
            layout,
            entries: [
              { binding: 0, resource: { buffer: uniform } },
              { binding: 1, resource: { buffer: vertices } },
              { binding: 2, resource: created.all },
              { binding: 3, resource: shadowSampler },
              { binding: 4, resource: { buffer: hull.paints } },
              { binding: 5, resource: { buffer: poses } },
              { binding: 6, resource: { buffer: hull.lays } },
              { binding: 7, resource: { buffer: seen } },
              { binding: 8, resource: { buffer: cloth } },
              { binding: 9, resource: shadowDepths },
              { binding: 10, resource: created.closeView },
            ],
          })
        const caster = (label: string, vertices: GPUBuffer): GPUBindGroup =>
          device.createBindGroup({
            label,
            layout: casterLayout,
            entries: [
              { binding: 0, resource: { buffer: uniform } },
              { binding: 1, resource: { buffer: vertices } },
              { binding: 5, resource: { buffer: poses } },
            ],
          })
        return {
          ship,
          hull,
          plan,
          nodeIndex: new Map(rig.nodes.map((node, i) => [node.id, i])),
          sparIndex: new Map(rig.spars.map((spar, i) => [spar.id, i])),
          sailIndex: new Map(rig.sails.map((sail, i) => [sail.id, i])),
          routes,
          wires,
          posed,
          poses,
          poseData,
          helm: ship.definition.controls.find((control) => control.kind === 'pivot')?.id,
          uniform,
          uniformData: new Float32Array(SHIP_FLOATS),
          rigVertices,
          rigData,
          rigSeen,
          sails,
          sailData,
          ropeShade: device.createBindGroup({
            label: `${ship.regions.instance} rope shade`,
            layout: ropeShadeLayout,
            entries: [
              { binding: 0, resource: created.all },
              { binding: 1, resource: shadowSampler },
              { binding: 2, resource: shadowDepths },
              { binding: 3, resource: { buffer: hull.volume.seen } },
              { binding: 4, resource: { buffer: sails } },
              { binding: 5, resource: created.closeView },
            ],
          }),
          hullGroup: group(`${ship.regions.instance} hull`, hull.vertices, hull.seen, sails),
          rigGroup: group(`${ship.regions.instance} rig`, rigVertices, rigSeen, noSails),
          hullCaster: caster(`${ship.regions.instance} hull caster`, hull.vertices),
          rigCaster: caster(`${ship.regions.instance} rig caster`, rigVertices),
          ropes: ropeRenderer.ropesFor(ship.regions.instance, uniform),
        }
      })
    },
    prepare: (view, slot) => {
      // The maps go to the ships nearest the eye, where a missing shadow would be seen.
      const bodies = new Map(drawn.map((entry) => [entry, readShipBody(slot.state, entry.ship)]))
      const fromEye = (entry: Drawn): number => {
        const origin = bodies.get(entry)?.origin ?? view.eye
        return Math.hypot(origin[0] - view.eye[0], origin[1] - view.eye[1], origin[2] - view.eye[2])
      }
      shadowed = [...drawn].sort((a, b) => fromEye(a) - fromEye(b)).slice(0, maps?.layers.length ?? 0)
      ropeRenderer.prepare(view.viewportHeight)
      const across = acrossSun(view.sunDirection)
      const held = close
      close = undefined
      for (const entry of drawn) {
        const { ship, plan, uniformData, rigData } = entry
        const body = bodies.get(entry) ?? readShipBody(slot.state, ship)
        const { origin, rotation } = body
        uniformData.set(view.viewProjectionFrom(origin), 0)
        // Row-major body to world into WGSL's column-major mat3x3f, each column padded to four floats.
        for (let column = 0; column < 3; column += 1) {
          for (let row = 0; row < 3; row += 1) uniformData[16 + 4 * column + row] = rotation[3 * row + column] ?? 0
        }
        uniformData.set([origin[0] - view.eye[0], origin[1] - view.eye[1], origin[2] - view.eye[2]], 28)
        const { flotation } = ship.definition.hull.waveDrag
        uniformData.set([flotation.z, Math.tan(flotation.trim), 0, 0], 32)
        uniformData.set(entry.hull.ownColour, OWN_AT)
        const { volume } = entry.hull
        uniformData.set([...volume.origin, volume.spacing, ...volume.size, 0], OWN_AT + 4)

        const helm = entry.helm === undefined ? 0 : readControl(slot.state, ship, entry.helm).current
        const { rigNodes, strips, spars, sections } = ship.regions.derived
        const read = (region: { readonly offset: number; readonly length: number }): Float64Array =>
          slot.derived.subarray(region.offset, region.offset + region.length)

        // Her shadow map is fitted to the sphere that holds her hull's box and every point the rig publishes, turned to
        // world axes, since the Sun's view is laid in the world.
        const toWorld = (p: Vec3): Vec3 => [
          (rotation[0] ?? 0) * p[0] + (rotation[1] ?? 0) * p[1] + (rotation[2] ?? 0) * p[2],
          (rotation[3] ?? 0) * p[0] + (rotation[4] ?? 0) * p[1] + (rotation[5] ?? 0) * p[2],
          (rotation[6] ?? 0) * p[0] + (rotation[7] ?? 0) * p[1] + (rotation[8] ?? 0) * p[2],
        ]
        const toBody = (p: Vec3): Vec3 => [
          (rotation[0] ?? 0) * p[0] + (rotation[3] ?? 0) * p[1] + (rotation[6] ?? 0) * p[2],
          (rotation[1] ?? 0) * p[0] + (rotation[4] ?? 0) * p[1] + (rotation[7] ?? 0) * p[2],
          (rotation[2] ?? 0) * p[0] + (rotation[5] ?? 0) * p[1] + (rotation[8] ?? 0) * p[2],
        ]
        const published = [rigNodes, strips, spars].flatMap((region) => {
          const values = read(region)
          return Array.from({ length: values.length / 3 }, (_, i): Vec3 => [
            values[3 * i] ?? 0,
            values[3 * i + 1] ?? 0,
            values[3 * i + 2] ?? 0,
          ])
        })
        const bound = boundOf([...entry.hull.corners, ...published].map(toWorld))
        const whole = squareOf(bound, across)
        writeShadow(uniformData, POSE_FLOATS, view.sunDirection, bound, whole, {
          layer: shadowed.indexOf(entry),
          size: settings.shadowMapSize,
          share: 1,
        })
        // The ship nearest the eye has a close map while the eye is near enough for it to show.
        uniformData.fill(0, CLOSE_AT, OWN_AT)
        if (entry === shadowed[0]) {
          const eye = toBody(sub(view.eye, origin))
          const [u, v] = across
          const fit = closeFit(
            entry.hull.surface,
            eye,
            // The view-projection's last row is the way the eye looks: clip w is the distance along it.
            toBody([uniformData[3] ?? 0, uniformData[7] ?? 0, uniformData[11] ?? 0]),
            [toBody(u), toBody(v)],
            held?.entry === entry ? held.half : undefined,
          )
          // The clip-space height of a unit of view-space height, whose frame the view-projection's row is a turn of.
          const height = Math.hypot(uniformData[1] ?? 0, uniformData[5] ?? 0, uniformData[9] ?? 0)
          const pixel = 2 / (height * view.viewportHeight)
          const share = closeShare(fit.nearest, (2 * whole.half) / settings.shadowMapSize, pixel)
          if (share > 0) {
            close = { entry, half: fit.square.half }
            writeShadow(uniformData, CLOSE_AT, view.sunDirection, bound, fit.square, {
              layer: 0,
              size: settings.closeShadowMapSize,
              share,
            })
          }
        }
        device.queue.writeBuffer(entry.uniform, 0, uniformData)
        writeRig(
          plan,
          helm,
          { nodes: read(rigNodes), strips: read(strips), spars: read(spars), sections: read(sections) },
          rigData,
        )
        device.queue.writeBuffer(entry.rigVertices, 0, rigData)

        // Her fittings and her ropes, laid for the rig this slot published.
        const nodes = read(rigNodes)
        const sparLines = read(spars)
        const cloth = read(strips)
        const point = (values: Float64Array, i: number): Vec3 => [
          values[3 * i] ?? 0,
          values[3 * i + 1] ?? 0,
          values[3 * i + 2] ?? 0,
        ]
        // Each sail's outline for the light it gives her: the lower corners of its first strip, on edges A and B, then
        // the upper corners of its last on B and A, so the four go round it.
        for (let sail = 0; sail < plan.sailCount; sail += 1) {
          const foot = 4 * sail * plan.stripsPerSail
          const head = 4 * ((sail + 1) * plan.stripsPerSail - 1)
          const outline = [point(cloth, foot), point(cloth, foot + 1), point(cloth, head + 3), point(cloth, head + 2)]
          outline.forEach((corner, k) => {
            entry.sailData.set([...corner, k === 0 ? 1 : 0], SAIL_FLOATS * sail + 4 * k)
          })
        }
        device.queue.writeBuffer(entry.sails, 0, entry.sailData)
        const state: RigState = {
          node: (id) => {
            const index = entry.nodeIndex.get(id)
            if (index === undefined) throw new RangeError(`The rig has no node ${id}`)
            return point(nodes, index)
          },
          spar: (id) => {
            const index = entry.sparIndex.get(id)
            if (index === undefined) throw new RangeError(`The rig has no spar ${id}`)
            return Array.from({ length: plan.sparPoints }, (_, i) => point(sparLines, index * plan.sparPoints + i))
          },
          control: (id) => readControl(slot.state, ship, id).current,
          // The cloth's edge as her sail is drawn: the corners of its strips on that edge, foot to head. A strip
          // holds its lower corners on edges A and B, then its upper two.
          edge: (id, which) => {
            const sail = entry.sailIndex.get(id)
            if (sail === undefined) return undefined
            const first = sail * plan.stripsPerSail
            const lower = which === 'a' ? 0 : 1
            return [
              point(cloth, 4 * first + lower),
              ...Array.from({ length: plan.stripsPerSail }, (_, strip) =>
                point(cloth, 4 * (first + strip) + lower + 2),
              ),
            ]
          },
          // The world's down in body axes: the third row of the body-to-world rotation, turned over.
          down: [-(rotation[6] ?? 0), -(rotation[7] ?? 0), -(rotation[8] ?? 0)],
        }
        const fixed = entry.hull.rigging?.place(state)
        const wires = entry.wires?.(state)
        const solved = fixed === undefined ? undefined : entry.routes?.solve(state, fixed, wires)
        entry.posed.forEach(({ by }, i) => {
          const pose =
            'turning' in by
              ? turnedPose(by.turning, state.control(by.turning.control))
              : 'wire' in by
                ? wires?.terminals.find((one) => one.id === by.wire && one.end === by.end && one.hand === by.hand)?.pose
                : (fixed?.pose(by.fitting, by.hand) ??
                  solved?.placed.find((placed) => placed.id === by.fitting && placed.hand === by.hand)?.pose)
          // What nothing has placed is drawn nowhere: every vertex of it at one point.
          entry.poseData.set(pose === undefined ? NOWHERE : matrixOf(pose), POSE_MATRIX_FLOATS * (1 + i))
        })
        device.queue.writeBuffer(entry.poses, 0, entry.poseData)
        entry.ropes.set((rope) => {
          writeLines(plan, nodes, settings.lineStyle, rope)
          if (wires !== undefined) writeWires(wires, rope)
          if (solved !== undefined) writeRoutes(solved.ropes, rope)
        })
      }
    },
    get casts() {
      return drawn.length > 0
    },
    shadows: (encoder, timestampWrites) => {
      shadowed.forEach((entry, layer) => {
        const view = maps?.layers[layer]
        if (view === undefined) return
        const first = layer === 0
        const last = layer === shadowed.length - 1
        const timing =
          timestampWrites === undefined || !(first || last)
            ? undefined
            : {
                querySet: timestampWrites.querySet,
                ...(first && { beginningOfPassWriteIndex: timestampWrites.beginningOfPassWriteIndex }),
                ...(last && { endOfPassWriteIndex: timestampWrites.endOfPassWriteIndex }),
              }
        castInto(encoder, entry, WHOLE, view, timing)
      })
    },
    closeShadow: (encoder, timestampWrites) => {
      if (close === undefined || maps === undefined) return
      castInto(encoder, close.entry, CLOSE, maps.closeView, timestampWrites)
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
        drawPosed(pass, entry)
        pass.setBindGroup(own, entry.rigGroup)
        pass.draw(entry.plan.vertexCount)
      }
    },
    drawOver: (pass, sceneGroups) => {
      if (maps === undefined) return
      // Each ship's ropes read her own light, so the group that holds it is set anew for each.
      for (const entry of drawn) {
        ropeRenderer.begin(pass, sceneGroups, entry.ropeShade)
        entry.ropes.draw(pass)
      }
    },
    destroy: () => {
      release()
      ropeRenderer.destroy()
      skylight.destroy()
      noSails.destroy()
      for (const hull of hulls.values()) {
        hull.vertices.destroy()
        hull.indices.destroy()
        hull.paints.destroy()
        hull.lays.destroy()
        hull.seen.destroy()
        hull.volume.seen.destroy()
        hull.volume.points.destroy()
      }
      hulls.clear()
    },
  }
}
