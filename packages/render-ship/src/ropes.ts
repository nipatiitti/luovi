import type { Albedo } from './colour.ts'
import { reflectionWgsl, type SeaMirror } from './reflection.ts'

// Every rope of a ship, drawn from its centreline. The caller writes each rope's points in the body frame every frame;
// what the CPU does is per point (the length of rope so far and a normal carried along it) and nothing per triangle.
// The GPU draws each segment between two points as a ribbon turned to face the eye and shades it as the round rope it
// stands for: the fragment finds where on the rope's surface it lies, as arc length and angle round, and the rope's
// construction is a pattern in those two that shapes its normal, its colour and its outline.
//
// A ribbon rather than a tube of facets: two vertices a point whatever the rope's thickness on screen, a silhouette
// that is round at any distance, and a width that can be held at a pixel when the rope is narrower than one. A rope
// that narrow keeps its pixel and covers that much less of it (Persson, "Phone-wire AA", in GPU Pro 4, 2013), so the
// ropes are blended and must be drawn after everything they can stand in front of, the sky included.

export type RopeConstruction = 'braided' | 'laid'

/** What a rope is made of and painted with. */
export interface RopeStyle {
  /** m. */
  readonly diameter: number
  /** A braided cover, its carriers laid half each way and woven two over two, or strands laid up right-handed. */
  readonly construction: RopeConstruction
  /** The rope's own colour, on the crown of a strand; the grooves between strands are darker. */
  readonly base: Albedo
  /** The colour of the tracer: one carrier of a braided cover, one yarn of one strand of a laid rope. */
  readonly tracer: Albedo
  /** Strands that show round the rope: the three of a laid rope, the carriers of a braided cover, an even number. */
  readonly strands: number
  /** Diameters of rope in which a strand turns once round it. */
  readonly lay: number
  /** How deep the grooves between strands are cut, as a share of the radius. */
  readonly relief: number
  /** Yarns that show side by side across one strand. */
  readonly yarns: number
  /**
   * A rope of metal, as a wire is: it reflects in its own colour by this roughness, as a metal finish of the dressing
   * does, and scatters nothing back. Left out for cordage, which is matt.
   */
  readonly metal?: { readonly roughness: number } | undefined
}

/** Takes a ship's ropes for one frame, one after another. */
export interface RopeWriter {
  /**
   * Starts a rope; its points follow. `run` (m) is how far the rope has been hauled toward its first point: it is added
   * to the arc length from the first point in the pattern's phase, so the pattern moves along the rope as the rope does.
   */
  begin(style: RopeStyle, run: number): void
  /** The rope's next point along its centreline, body frame, m. A point on top of the last one is left out. */
  point(x: number, y: number, z: number): void
}

/** One ship's ropes on the GPU. */
export interface ShipRopes {
  /** Replaces her ropes with those `write` gives, and uploads them. */
  set(write: (ropes: RopeWriter) => void): void
  /** Draws them into the pass `RopeRenderer.begin` has set up. */
  draw(pass: GPURenderPassEncoder): void
  /** Draws their depth from the Sun into the pass `RopeRenderer.beginCast` has set up. */
  cast(pass: GPURenderPassEncoder): void
  destroy(): void
}

/** How a ship shades the Sun on her own ropes, such as by her shadow map. */
export interface RopeShade {
  /** The members of her `Ship` uniform after `origin_from_eye`, as WGSL, which `wgsl` reads through `ship`. */
  readonly shipMembers: string
  /**
   * WGSL declaring `fn sun_visibility(relative: vec3f, toward: vec3f, pixel: vec2f) -> f32`, the share of the Sun's
   * disc seen from a point in world axes from the body origin, looked up off the surface along the unit vector
   * `toward`, for the fragment at `pixel` of the picture; and
   * `fn shade_light(world: vec3f, relative: vec3f, normal: vec3f) -> vec4f`, what her own surfaces do to the light of
   * a point from every side but the Sun's: in rgb the irradiance they give it on a face with the unit `normal`, both
   * in world axes, and in a the share of the sky's they leave it; and their bindings, in the bind group numbered
   * `group`.
   */
  wgsl(group: number): string
  /** The layout of that group. */
  readonly layout: GPUBindGroupLayout
  /** The Sun's views her shade is read from, for her ropes to cast into; without any they cast nothing. */
  readonly suns: readonly RopeSunView[]
}

/**
 * The Sun's view of a ship as her ropes are drawn into it, depth alone: an orthographic view whose depth grows away
 * from the Sun, the nearest kept.
 */
export interface RopeSunView {
  /**
   * A WGSL expression over `ship` for the matrix from world axes from the body origin to the view's clip space. The
   * direction toward the Sun is read from it, as the one along which its depth falls.
   */
  readonly matrix: string
  /** A WGSL expression over `ship` for the width of one texel of the view, m: the least width a rope is cast at. */
  readonly texel: string
  readonly depthFormat: GPUTextureFormat
}

/** What the scene lends the ropes, the same as it lends the ships. */
export interface RopeTarget {
  readonly device: GPUDevice
  readonly format: GPUTextureFormat
  readonly sampleCount: number
  /** Reverse-Z: the pipeline keeps the greater depth. */
  readonly depthFormat: GPUTextureFormat
  /** Declares `camera`, the atmosphere's lighting and `curvature_drop`, as the ships' own shader has them. */
  readonly sceneWgsl: string
  readonly sceneLayouts: readonly GPUBindGroupLayout[]
}

/** How ropes are drawn whatever they are made of; choices of the picture, by eye. */
export interface RopeSettings {
  /** Pixels: the least width a rope is drawn at. A narrower rope keeps this width and covers that much less of it. */
  readonly leastPixels: number
  /**
   * rad: the sharpest bend drawn as one mitred joint, both segments sharing its corners. A sharper one, a line turned at
   * a single point where a block will stand, is drawn as two square ends, since a mitre grows without bound as a rope
   * folds back on itself.
   */
  readonly sharpestMitre: number
  /** The share of its light the bottom of a groove loses to the strands standing over it. */
  readonly grooveShade: number
  /** How much darker a yarn's edges are than its crown, as a share. */
  readonly yarnShade: number
}

const defaultRopeSettings: RopeSettings = {
  leastPixels: 1,
  sharpestMitre: Math.PI / 3,
  grooveShade: 0.5,
  yarnShade: 0.2,
}

export interface RopeRenderer {
  /** The ropes of one ship, placed by her `Ship` uniform: the buffer `ships.ts` writes her pose into each frame. */
  ropesFor(label: string, shipUniform: GPUBuffer): ShipRopes
  /** The frame's upload: the height of the picture in pixels, which sets how wide a pixel is at a rope. */
  prepare(viewportHeight: number): void
  /**
   * Sets up an open pass of the scene's target for `ShipRopes.draw`. `sceneGroups` are the bind groups of
   * `sceneLayouts` and `shade` the one of `RopeShade.layout`.
   */
  begin(pass: GPURenderPassEncoder, sceneGroups: readonly GPUBindGroup[], shade?: GPUBindGroup): void
  /**
   * Sets up an open pass into one of a ship's `RopeShade.suns`, by its place among them, for that ship's
   * `ShipRopes.cast`; it leaves the pass's pipeline and its group 0 the ropes' own.
   */
  beginCast(pass: GPURenderPassEncoder, sun: number): void
  destroy(): void
}

/** Floats of the WGSL `RopePoint`: position and arc length, then the carried normal and the rope's index, a u32. */
const POINT_FLOATS = 8
/** Floats of the WGSL `Rope`. */
const ROPE_FLOATS = 16
/** The rope index of the point written after a ship's last, so the last rope ends there whatever the buffer held. */
const NO_ROPE = 0xffffffff

/**
 * The ropes' data and the ribbon they are drawn as, for any view: the eye's, or the Sun's when ropes come to cast
 * shadows. `rope_ribbon` takes the view as its matrix, a homogeneous viewer (a point with w 1, a direction with w 0) and
 * the width of a pixel per unit of clip w, so it reads no camera.
 */
const ribbonWgsl = (group: number, shipMembers: string, settings: RopeSettings): string => /* wgsl */ `
// The head of the uniform ships.ts writes for each ship, and whatever of its tail the shading reads.
struct Ship {
  view_projection: mat4x4f,
  rotation: mat3x3f,
  origin_from_eye: vec3f,
  ${shipMembers}
}

struct RopePoint {
  // Body frame, m.
  position: vec3f,
  // m of rope from its first point.
  arc: f32,
  // Unit and square to the rope, carried along it without twist: where the angle round the rope is measured from.
  normal: vec3f,
  rope: u32,
}

struct Rope {
  base: vec3f,
  radius: f32,
  tracer: vec3f,
  // 0 braided, 1 laid.
  construction: f32,
  // m: how far the pattern has run, and the length in which a strand turns once round.
  run: f32,
  lay: f32,
  strands: f32,
  relief: f32,
  yarns: f32,
  roughness: f32,
  // 1 for a metal, 0 for cordage.
  metal: f32,
}

@group(${String(group)}) @binding(0) var<uniform> ship: Ship;
@group(${String(group)}) @binding(1) var<storage, read> rope_points: array<RopePoint>;
@group(${String(group)}) @binding(2) var<storage, read> ropes: array<Rope>;

const LEAST_PIXELS: f32 = ${settings.leastPixels.toFixed(4)};
const MITRE_COSINE: f32 = ${Math.cos(settings.sharpestMitre).toFixed(6)};

// World axes from the body origin.
fn rope_centre(index: u32) -> vec3f {
  return ship.rotation * rope_points[index].position;
}

fn rope_direction(a: u32, b: u32) -> vec3f {
  return normalize(rope_centre(b) - rope_centre(a));
}

struct Ribbon {
  // The rope's centreline at this end of the segment, world axes from the body origin.
  centre: vec3f,
  // From there to the ribbon's corner.
  offset: vec3f,
  // Along the rope at this end.
  tangent: vec3f,
  // -1 on one edge of the ribbon, 1 on the other.
  across: f32,
  // The share of the ribbon's width the rope itself fills, under 1 where the rope is narrower than the least width.
  coverage: f32,
}

// One corner of the ribbon of the segment from point segment to the next: corners 0 and 1 at its first point, 2 and 3
// at its second. Where the rope bends gently, the two segments that meet at a point share its corners, found from the
// same numbers in the same order so no sample falls between them; the ribbon is cut along the bisector of the bend and
// widened so each segment keeps its width.
fn rope_ribbon(segment: u32, corner: u32, view_projection: mat4x4f, viewer: vec4f, pixel_per_w: f32) -> Ribbon {
  let far = corner >> 1u;
  let here = segment + far;
  let rope = rope_points[here].rope;
  let own = rope_direction(segment, segment + 1u);
  var other = own;
  // The point after a ship's last is no rope's, so the look ahead is always inside what was written this frame.
  if (far == 1u) {
    if (rope_points[here + 1u].rope == rope) { other = rope_direction(here, here + 1u); }
  } else if (here > 0u && rope_points[here - 1u].rope == rope) {
    other = rope_direction(here - 1u, here);
  }
  var tangent = own;
  var spread = 1.0;
  let bend = dot(own, other);
  if (bend > MITRE_COSINE) {
    tangent = normalize(own + other);
    // One over the cosine of half the bend.
    spread = inverseSqrt(0.5 * (1.0 + bend));
  }
  let centre = rope_centre(here);
  let lateral = cross(tangent, viewer.xyz - centre * viewer.w);
  // A rope seen exactly end on has no side to be drawn across; it is drawn with no width rather than divided by zero.
  let side = lateral / max(length(lateral), 1e-12);
  let radius = ropes[rope].radius;
  let pixel = pixel_per_w * (view_projection * vec4f(centre, 1.0)).w;
  let reach = max(radius, 0.5 * LEAST_PIXELS * pixel);
  let across = f32(corner & 1u) * 2.0 - 1.0;
  return Ribbon(centre, side * (across * reach * spread), tangent, across, radius / reach);
}
`

/**
 * The rope's surface as a pattern in angle round it (turns) and length along it (lays, the length in which a strand
 * turns once round). Each pattern is given the width of a pixel in both, and fades to its own mean as a pixel comes to
 * hold a whole cycle of it, so what is too fine to draw is left out before it can alias.
 */
const reliefWgsl = /* wgsl */ `
struct Relief {
  // 0 in the bottom of a groove to 1 on a strand's crown.
  height: f32,
  // How the height changes along the rope per radius of length, and round it per radian.
  slope: vec2f,
  // The share of the tracer's colour.
  tracer: f32,
  // The yarns' own shading, about 1.
  tone: f32,
}

// A pixel grid holds a pattern of at most half a cycle a pixel; one with corners has finer parts than its own cycle, so
// it starts to go at a quarter of that.
const FADE_FROM: f32 = 0.125;
const FADE_TO: f32 = 0.5;

// How much of a pattern is kept when a pixel spans this many of its cycles.
fn sharpness(cycles: f32) -> f32 {
  return 1.0 - smoothstep(FADE_FROM, FADE_TO, cycles);
}

// Whether a whole number is a multiple of count.
fn is_first(number: f32, count: f32) -> bool {
  return fract(number / count) * count < 0.5;
}

fn yarn_tone(phase: f32, keep: f32) -> f32 {
  return 1.0 - 0.5 * YARN_SHADE * keep * cos(2.0 * PI * phase);
}

// Strands laid up right-handed: each a round ridge that climbs round the rope once a lay, with its yarns lying along
// the rope as they do on a laid rope's outside. The tracer is one yarn of the first strand.
fn laid_relief(rope: Rope, turn: f32, lays: f32, d_turn: f32, d_lays: f32) -> Relief {
  let count = rope.strands;
  let phase = count * (turn - lays);
  let keep = sharpness(count * (d_turn + d_lays));
  let strand = floor(phase);
  let off = phase - strand - 0.5;
  // d lays for one radius of length.
  let pitch = rope.radius / rope.lay;
  let yarn = rope.yarns * count * turn;
  let keep_yarn = keep * sharpness(rope.yarns * count * d_turn);
  let tracer_yarn = mix(1.0 / rope.yarns, f32(is_first(floor(yarn), rope.yarns)), keep_yarn);
  // A parabola across the strand, whose mean is two thirds.
  return Relief(
    mix(2.0 / 3.0, 1.0 - 4.0 * off * off, keep),
    (-8.0 * off * keep * count) * vec2f(-pitch, 0.5 / PI),
    mix(1.0 / (count * rope.yarns), select(0.0, tracer_yarn, is_first(strand, count)), keep),
    yarn_tone(yarn, keep_yarn),
  );
}

// A cover of carriers laid half each way and woven two over two: the two sets cut the surface into cells, and along a
// carrier of either set four cells are two on top and two beneath, each carrier a cell on from its neighbour. A carrier
// shows where it is on top as a cushion two cells long, round across its yarns and flat along them until it dives. The
// tracer is the first carrier of one set.
fn braided_relief(rope: Rope, turn: f32, lays: f32, d_turn: f32, d_lays: f32) -> Relief {
  let count = 0.5 * rope.strands;
  let a = count * (turn + lays);
  let b = count * (turn - lays);
  let footprint = count * (d_turn + d_lays);
  let keep = sharpness(footprint);
  let cell = floor(vec2f(a, b));
  let off = vec2f(a, b) - cell - 0.5;
  // Which of the four cells this is: the first set's carrier is on top in the first two, the second's in the others.
  let place = fract(0.25 * (cell.x + cell.y)) * 4.0;
  let first_over = place < 1.5;
  // Across the carrier on top, and along its two cells, both from -0.5 to 0.5.
  let wide = select(off.y, off.x, first_over);
  let along = 0.5 * (select(place - 2.0 + off.x, place + off.y, first_over)) - 0.25;
  let reach = 2.0 * along;
  let crown = 1.0 - 4.0 * wide * wide;
  let span = 1.0 - reach * reach * reach * reach;
  let d_wide = -8.0 * wide * span * keep;
  // Per cell along the carrier, of which its length is two.
  let d_along = -4.0 * reach * reach * reach * crown * keep;
  let pitch = rope.radius / rope.lay;
  let slope_a = count * vec2f(pitch, 0.5 / PI);
  let slope_b = count * vec2f(-pitch, 0.5 / PI);
  let keep_yarn = keep * sharpness(rope.yarns * footprint);
  // A parabola's mean is two thirds and the flat span's four fifths; one carrier in count of one set, seen half the
  // time, is half that share of the surface.
  return Relief(
    mix(8.0 / 15.0, crown * span, keep),
    select(d_along, d_wide, first_over) * slope_a + select(d_wide, d_along, first_over) * slope_b,
    mix(0.5 / count, f32(first_over && is_first(cell.x, count)), keep),
    yarn_tone(rope.yarns * (wide + 0.5), keep_yarn),
  );
}

fn rope_relief(rope: Rope, turn: f32, lays: f32, d_turn: f32, d_lays: f32) -> Relief {
  if (rope.construction > 0.5) { return laid_relief(rope, turn, lays, d_turn, d_lays); }
  return braided_relief(rope, turn, lays, d_turn, d_lays);
}
`

/** The shade of a rope no ship shades: the whole of the Sun and of the sky, and nothing else. */
const OPEN_WGSL = /* wgsl */ `
fn sun_visibility(relative: vec3f, toward: vec3f, pixel: vec2f) -> f32 { return 1.0; }
fn shade_light(world: vec3f, relative: vec3f, normal: vec3f) -> vec4f { return vec4f(0.0, 0.0, 0.0, 1.0); }
`

const ropeWgsl = (
  target: RopeTarget,
  group: number,
  shade: RopeShade | undefined,
  sea: SeaMirror | undefined,
  settings: RopeSettings,
): string => /* wgsl */ `
${target.sceneWgsl}
${sea === undefined ? '' : reflectionWgsl(sea)}
${ribbonWgsl(group, shade?.shipMembers ?? '', settings)}
${shade === undefined ? OPEN_WGSL : shade.wgsl(group + 1)}

struct RopeFrame {
  // Pixels up the picture.
  viewport_height: f32,
}

@group(${String(group)}) @binding(3) var<uniform> rope_frame: RopeFrame;

const GROOVE_SHADE: f32 = ${settings.grooveShade.toFixed(4)};
const YARN_SHADE: f32 = ${settings.yarnShade.toFixed(4)};
${reliefWgsl}

// The integral of cos(p - s) cos p over p: a Lambert round's light, summed across the rope from its facing line.
fn lit_round(angle: f32, sun_angle: f32) -> f32 {
  return 0.5 * (0.5 * sin(2.0 * angle - sun_angle) + angle * cos(sun_angle));
}

struct RopeVarying {
  @builtin(position) position: vec4f,
  // From the eye, world axes, dropped by the planet's curvature.
  @location(0) from_eye: vec3f,
  @location(1) tangent: vec3f,
  // The carried normal, world axes.
  @location(2) reference: vec3f,
  // m along the rope with its run, then -1 to 1 across the ribbon.
  @location(3) surface: vec2f,
  @location(4) coverage: f32,
  @location(5) @interpolate(flat) rope: u32,
  // Aerial perspective between the eye and the vertex.
  @location(6) transmittance: vec3f,
  @location(7) in_scatter: vec3f,
}

@vertex
fn vertex_main(@builtin(instance_index) segment: u32, @builtin(vertex_index) corner: u32) -> RopeVarying {
  var out: RopeVarying;
  // Every pair of points is an instance, and the pair that spans the end of one rope and the start of the next draws
  // nothing.
  if (rope_points[segment].rope != rope_points[segment + 1u].rope) {
    out.position = vec4f(0.0, 0.0, 0.0, 1.0);
    return out;
  }
  let pixel_per_w = 2.0 * camera.tan_half_fov_y / rope_frame.viewport_height;
  let ribbon = rope_ribbon(segment, corner, ship.view_projection, vec4f(-ship.origin_from_eye, 1.0), pixel_per_w);
  // Dropped by the planet's curvature as the ship is; both edges by the centreline's, so the ribbon keeps its width.
  let drop = vec3f(0.0, 0.0, curvature_drop((ship.origin_from_eye + ribbon.centre).xy));
  let relative = ribbon.centre + ribbon.offset - drop;
  let from_eye = ship.origin_from_eye + relative;
  let between = sky_radiance_to_point(camera.eye, camera.eye + from_eye);
  let at = rope_points[segment + (corner >> 1u)];
  out.position = ship.view_projection * vec4f(relative, 1.0);
  out.from_eye = from_eye;
  out.tangent = ribbon.tangent;
  out.reference = ship.rotation * at.normal;
  out.surface = vec2f(at.arc + ropes[at.rope].run, ribbon.across);
  out.coverage = ribbon.coverage;
  out.rope = at.rope;
  out.transmittance = between.transmittance;
  out.in_scatter = between.radiance;
  return out;
}

@fragment
fn fragment_main(in: RopeVarying) -> @location(0) vec4f {
  let rope = ropes[in.rope];
  // What one pixel spans: of the ribbon's half width, and of a lay.
  let pixel = fwidth(in.surface.y);
  let d_lays = fwidth(in.surface.x) / rope.lay;

  // The ribbon stands for a round rope: across it, the surface turns from one side through facing the eye to the other.
  let tangent = normalize(in.tangent);
  let facing = normalize(-in.from_eye + tangent * dot(in.from_eye, tangent));
  let side = cross(tangent, facing);
  let across = clamp(in.surface.y, -1.0, 1.0);
  let rise = sqrt(1.0 - across * across);
  let barrel = across * side + rise * facing;
  let around = rise * side - across * facing;

  // The angle round the rope is measured from the carried normal, so the pattern stays on the rope as the eye moves
  // round it.
  let reference = in.reference - tangent * dot(in.reference, tangent);
  let facing_turn = atan2(dot(facing, cross(tangent, reference)), dot(facing, reference)) / (2.0 * PI);
  let lays = in.surface.x / rope.lay;
  // The surface turns away faster toward the ribbon's edges, where a pixel spans more of the round.
  let d_turn = pixel / (2.0 * PI * max(rise, pixel));
  let relief = rope_relief(rope, facing_turn + asin(across) / (2.0 * PI), lays, d_turn, d_lays);
  let detailed = normalize(barrel - rope.relief * (relief.slope.x * tangent + relief.slope.y * around));

  // The outline is the surface a quarter turn round from the eye: where a groove comes to the edge the rope is that
  // much narrower. A dent shallower than a pixel is left to the mean.
  let rim = rope_relief(rope, facing_turn + 0.25 * sign(across), lays, 0.0, d_lays);
  let outline = 1.0 - rope.relief * (1.0 - rim.height);
  let dent = clamp((1.0 - outline) / pixel, 0.0, 1.0);
  let inside = clamp((outline - abs(across)) / pixel + 0.5, 0.0, 1.0);
  let alpha = in.coverage * mix(1.0, inside, dent);
  if (alpha <= 0.0) { discard; }

  // A pixel on a rope a few pixels wide spans much of its round, and one normal at the pixel's centre would light it by
  // where across the rope that centre fell: the line between the lit and the shaded side would crawl along the rope in
  // steps. So the round is lit by its mean over the pixel's span across the rope, which is the whole visible half once
  // the rope is a pixel wide. At angle p round from facing, with the Sun at angle s in the plane across the rope, a
  // Lambert surface's cosine is cos(p - s) where that is positive, and the span is even in sin p; lit_round is the
  // integral of cos(p - s) cos p, taken over the lit part of the span and divided by the span.
  let sun = sun_direction();
  let sun_side = dot(sun, side);
  let sun_facing = dot(sun, facing);
  let sun_across = length(vec2f(sun_side, sun_facing));
  // A Sun along the rope has no angle across it, and no light on its round either.
  let sun_angle = select(atan2(sun_side, sun_facing), 0.0, sun_across < 1e-6);
  let low = max(across - 0.5 * pixel, -1.0);
  let high = min(across + 0.5 * pixel, 1.0);
  let span = max(high - low, 1e-6);
  let lit_from = max(asin(low), sun_angle - 0.5 * PI);
  // A span wholly on the shaded side has no lit part: its end is brought back to its start, where the sum is nothing.
  let lit_to = max(min(asin(high), sun_angle + 0.5 * PI), lit_from);
  let round_cosine = sun_across * (lit_round(lit_to, sun_angle) - lit_round(lit_from, sun_angle)) / span;
  // The strands tilt the surface from the round, and add what that tilt adds at the pixel's centre; the tilt is gone
  // well before a pixel spans enough of the round to matter.
  let cosine = max(round_cosine + max(dot(detailed, sun), 0.0) - max(dot(barrel, sun), 0.0), 0.0);
  // The sky's part is linear in the normal, so the mean normal over the span gives its mean: sqrt(1 - a^2) integrates
  // to (a sqrt(1 - a^2) + asin a) / 2.
  let mean_rise = 0.5 * (high * sqrt(1.0 - high * high) + asin(high) - low * sqrt(1.0 - low * low) - asin(low)) / span;
  let mean_normal = 0.5 * (low + high) * side + mean_rise * facing + detailed - barrel;
  let world = camera.eye + in.from_eye;
  let sky = sun_and_sky_irradiance(world, mean_normal).sky;
  let direct = sun_and_sky_irradiance(world, sun).sun;
  // The shade is laid in world axes from the body origin, before the planet's drop.
  let relative = in.from_eye - ship.origin_from_eye + vec3f(0.0, 0.0, curvature_drop(in.from_eye.xy));
  // The rope casts as a ribbon through its centreline, and a lookup from that same centreline would find the rope's own
  // caster wherever the map's texel is finer than the rope is thick. So the Sun is looked for from the round's surface.
  let on_round = relative + rise * rope.radius * facing;
  let sun_on = direct * cosine * sun_visibility(on_round, normalize(mean_normal), in.position.xy);
  let shade = shade_light(world, relative, normalize(mean_normal));

  let colour = mix(rope.base, rope.tracer, relief.tracer);
  // What stands over a groove keeps light out of it, whichever way the rope gives the light back.
  let open = relief.tone * (1.0 - GROOVE_SHADE * (1.0 - relief.height));
  var leaving = colour / PI * (sun_on + sky * shade.a + shade.rgb);
${
  sea === undefined
    ? ''
    : /* wgsl */ `
  if (rope.metal > 0.5) {
    // A metal scatters nothing back: it reflects the Sun and mirrors its surroundings in its own colour, as a metal
    // finish does on the ship's own surfaces. The normals a pixel spans across the round are as facets finer than
    // the pixel, so they widen the facets' distribution: the mean normal is shorter the more they spread, and by
    // Toksvig 2005, "Mipmapping Normal Maps", a mean of length L adds (1 - L) / L to the reciprocal of a Blinn-Phong
    // lobe's exponent, which is half the square of the distribution's width (Walter et al. 2007). The rope a pixel
    // wide then shines evenly along itself, with no highlight that comes and goes from pixel to pixel.
    let mean_length = max(length(mean_normal), 1e-4);
    let normal = mean_normal / mean_length;
    let width = min(sqrt(pow(rope.roughness, 4.0) + 2.0 * (1.0 - mean_length) / mean_length), 1.0);
    let roughness = sqrt(width);
    let to_eye = -normalize(in.from_eye);
    let n_v = max(dot(normal, to_eye), 1e-4);
    let half_way = normalize(to_eye + sun);
    // \`sun_on\` is irradiance on the round, so it already holds the cosine to the Sun.
    let glint = ggx_distribution(max(dot(normal, half_way), 0.0), width)
      * ggx_visibility(n_v, max(dot(normal, sun), 0.0), width)
      * fresnel(colour, max(dot(to_eye, half_way), 0.0)) * sun_on;
    let mirrored = surroundings(world, reflect(-to_eye, normal), roughness) * reflected_share(colour, roughness, n_v);
    leaving = glint + mirrored;
  }`
}
  let radiance = leaving * open * in.transmittance + in.in_scatter;
  return vec4f(radiance * alpha, alpha);
}
`

/** The ropes' depth from the Sun: the same ribbons, turned to face the Sun and no narrower than a texel of its view. */
const casterWgsl = (shipMembers: string, sun: RopeSunView, settings: RopeSettings): string => /* wgsl */ `
${ribbonWgsl(0, shipMembers, settings)}

@vertex
fn vertex_main(@builtin(instance_index) segment: u32, @builtin(vertex_index) corner: u32) -> @builtin(position) vec4f {
  if (rope_points[segment].rope != rope_points[segment + 1u].rope) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let view = ${sun.matrix};
  // The view's depth grows away from the Sun, so the Sun stands against its gradient; the view has no eye, only that
  // direction, and its clip w is 1, so a texel is as wide at every rope.
  let toward = -normalize(vec3f(view[0][2], view[1][2], view[2][2]));
  let ribbon = rope_ribbon(segment, corner, view, vec4f(toward, 0.0), ${sun.texel});
  return view * vec4f(ribbon.centre + ribbon.offset, 1.0);
}
`

/** A typed array of at least `floats` floats holding what `data` held. */
const grown = (data: Float32Array<ArrayBuffer>, floats: number): Float32Array<ArrayBuffer> => {
  if (floats <= data.length) return data
  const next = new Float32Array(Math.max(floats, 2 * data.length))
  next.set(data)
  return next
}

/**
 * Fills in what the GPU needs at each of a rope's `count` points from `first` beyond its position: the length of rope
 * from its first point, and a unit normal carried along the rope without twisting about it. The rope's tangent at a
 * point is the bisector of the two segments that meet there, and from each point to the next the normal is turned by
 * the least rotation that takes one tangent to the other: for unit tangents t and u and a normal n square to t, that is
 * n - (t + u) (n . u) / (1 + t . u), Rodrigues' rotation about t x u without its angle.
 */
const carryNormal = (points: Float32Array, first: number, count: number): void => {
  const at = (i: number): number => points[i] ?? 0
  let arc = 0
  // The direction of the segment arriving at the point, the tangent at the point before, and the normal there.
  let inX = 0
  let inY = 0
  let inZ = 0
  let tx = 0
  let ty = 0
  let tz = 0
  let nx = 0
  let ny = 0
  let nz = 0
  for (let k = 0; k < count; k += 1) {
    const o = POINT_FLOATS * (first + k)
    let outX = inX
    let outY = inY
    let outZ = inZ
    let length = 0
    if (k + 1 < count) {
      const dx = at(o + POINT_FLOATS) - at(o)
      const dy = at(o + POINT_FLOATS + 1) - at(o + 1)
      const dz = at(o + POINT_FLOATS + 2) - at(o + 2)
      // Never zero: the writer leaves out a point on top of the last.
      length = Math.hypot(dx, dy, dz)
      outX = dx / length
      outY = dy / length
      outZ = dz / length
    }
    if (k === 0) {
      inX = outX
      inY = outY
      inZ = outZ
    }
    let ux = inX + outX
    let uy = inY + outY
    let uz = inZ + outZ
    const sum = Math.hypot(ux, uy, uz)
    // A rope folded straight back on itself has no bisector; the segment leaving stands in.
    if (sum > 0) {
      ux /= sum
      uy /= sum
      uz /= sum
    } else {
      ux = outX
      uy = outY
      uz = outZ
    }
    if (k === 0) {
      // Any normal starts the rope: the tangent crossed with the axis it leans on least.
      const ax = Math.abs(ux)
      const ay = Math.abs(uy)
      const az = Math.abs(uz)
      const ex = ax <= ay && ax <= az ? 1 : 0
      const ey = ex === 0 && ay <= az ? 1 : 0
      const ez = 1 - ex - ey
      nx = uy * ez - uz * ey
      ny = uz * ex - ux * ez
      nz = ux * ey - uy * ex
    } else {
      const turn = 1 + tx * ux + ty * uy + tz * uz
      // Two tangents end to end have no least rotation between them, and the normal is square to both as it is.
      if (turn > 1e-9) {
        const share = (nx * ux + ny * uy + nz * uz) / turn
        nx -= share * (tx + ux)
        ny -= share * (ty + uy)
        nz -= share * (tz + uz)
      }
    }
    // Unit again at every point, so rounding does not build up along a long rope.
    const size = Math.hypot(nx, ny, nz)
    nx /= size
    ny /= size
    nz /= size
    points[o + 3] = arc
    points[o + 4] = nx
    points[o + 5] = ny
    points[o + 6] = nz
    arc += length
    tx = ux
    ty = uy
    tz = uz
    inX = outX
    inY = outY
    inZ = outZ
  }
}

/**
 * The rope renderer of one scene target: its pipeline, and each ship's ropes as buffers that grow to hold whatever a
 * frame writes. `shade` joins the ropes to their ship's own shading of the Sun; without it they stand in the open.
 */
export const createRopeRenderer = (
  target: RopeTarget,
  options: {
    readonly settings?: Partial<RopeSettings>
    readonly shade?: RopeShade
    /**
     * The sea as a rope of metal mirrors it, the one the ship's own surfaces mirror. Without it there is nothing for
     * a metal to reflect below the horizon, and a rope of metal is drawn matt, as cordage is.
     */
    readonly sea?: SeaMirror
  } = {},
): RopeRenderer => {
  const { device } = target
  const { shade } = options
  const settings = { ...defaultRopeSettings, ...options.settings }
  const layout = device.createBindGroupLayout({
    label: 'ropes',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' },
      },
      { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
    ],
  })
  // The ropes' own group follows the scene's, and the shade's follows it.
  const own = target.sceneLayouts.length
  const module = device.createShaderModule({
    label: 'ropes',
    code: ropeWgsl(target, own, shade, options.sea, settings),
  })
  // Blended, colour already multiplied by coverage, over what the pass holds; depth is written all the same, so a rope
  // hides what is drawn after it and behind it as any solid does. Each segment is a strip of its own, an instance.
  const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }
  const pipeline = device.createRenderPipeline({
    label: 'ropes',
    layout: device.createPipelineLayout({
      label: 'ropes',
      bindGroupLayouts: [...target.sceneLayouts, layout, ...(shade === undefined ? [] : [shade.layout])],
    }),
    vertex: { module, entryPoint: 'vertex_main' },
    fragment: {
      module,
      entryPoint: 'fragment_main',
      targets: [{ format: target.format, blend: { color: over, alpha: over } }],
    },
    primitive: { topology: 'triangle-strip', cullMode: 'none' },
    multisample: { count: target.sampleCount },
    depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: 'greater' },
  })
  // The Sun's pass holds the ropes alone: her uniform, the points and the ropes' radii.
  const suns = shade?.suns ?? []
  const casterLayout = device.createBindGroupLayout({
    label: 'rope caster',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  })
  const casterPipelines = suns.map((sun) =>
    device.createRenderPipeline({
      label: 'rope caster',
      layout: device.createPipelineLayout({ label: 'rope caster', bindGroupLayouts: [casterLayout] }),
      vertex: {
        module: device.createShaderModule({
          label: 'rope caster',
          code: casterWgsl(shade?.shipMembers ?? '', sun, settings),
        }),
        entryPoint: 'vertex_main',
      },
      primitive: { topology: 'triangle-strip', cullMode: 'none' },
      depthStencil: {
        format: sun.depthFormat,
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    }),
  )
  const frame = device.createBuffer({
    label: 'rope frame',
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const frameData = new Float32Array(4)

  return {
    ropesFor: (label, shipUniform) => {
      let points = new Float32Array(POINT_FLOATS * 256)
      let words = new Uint32Array(points.buffer)
      let records = new Float32Array(ROPE_FLOATS * 16)
      let pointCount = 0
      let ropeCount = 0
      // The first point of the rope being written.
      let first = 0
      let held:
        | {
            readonly pointBuffer: GPUBuffer
            readonly ropeBuffer: GPUBuffer
            readonly group: GPUBindGroup
            readonly caster: GPUBindGroup
          }
        | undefined

      const reservePoints = (count: number): void => {
        const next = grown(points, POINT_FLOATS * count)
        if (next === points) return
        points = next
        words = new Uint32Array(points.buffer)
      }
      // Ends the rope being written. One of fewer than two points has no segment to draw and is taken back out.
      const close = (): void => {
        if (ropeCount === 0) return
        const count = pointCount - first
        if (count < 2) {
          pointCount = first
          ropeCount -= 1
        } else carryNormal(points, first, count)
      }
      const writer: RopeWriter = {
        begin: (style, run) => {
          close()
          records = grown(records, ROPE_FLOATS * (ropeCount + 1))
          const lay = style.lay * style.diameter
          records.set(
            [
              ...style.base,
              style.diameter / 2,
              ...style.tracer,
              style.construction === 'laid' ? 1 : 0,
              // The pattern repeats every lay, so only the part of a lay is kept: a rope hauled for a mile keeps its
              // phase to the float's last digit.
              run - Math.floor(run / lay) * lay,
              lay,
              style.strands,
              style.relief,
              style.yarns,
              style.metal?.roughness ?? 0,
              style.metal === undefined ? 0 : 1,
            ],
            ROPE_FLOATS * ropeCount,
          )
          first = pointCount
          ropeCount += 1
        },
        point: (x, y, z) => {
          if (ropeCount === 0) throw new RangeError('A rope is begun before its points are written')
          const o = POINT_FLOATS * pointCount
          const fx = Math.fround(x)
          const fy = Math.fround(y)
          const fz = Math.fround(z)
          if (
            pointCount > first &&
            points[o - POINT_FLOATS] === fx &&
            points[o - POINT_FLOATS + 1] === fy &&
            points[o - POINT_FLOATS + 2] === fz
          )
            return
          reservePoints(pointCount + 1)
          points[o] = fx
          points[o + 1] = fy
          points[o + 2] = fz
          words[o + 7] = ropeCount - 1
          pointCount += 1
        },
      }
      // The buffers follow the arrays' sizes, which only grow, and the group is made again around a new pair.
      const buffersFor = (): { readonly pointBuffer: GPUBuffer; readonly ropeBuffer: GPUBuffer } => {
        if (held?.pointBuffer.size === points.byteLength && held.ropeBuffer.size === records.byteLength) return held
        held?.pointBuffer.destroy()
        held?.ropeBuffer.destroy()
        const pointBuffer = device.createBuffer({
          label: `${label} rope points`,
          size: points.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        const ropeBuffer = device.createBuffer({
          label: `${label} ropes`,
          size: records.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        held = {
          pointBuffer,
          ropeBuffer,
          group: device.createBindGroup({
            label: `${label} ropes`,
            layout,
            entries: [
              { binding: 0, resource: { buffer: shipUniform } },
              { binding: 1, resource: { buffer: pointBuffer } },
              { binding: 2, resource: { buffer: ropeBuffer } },
              { binding: 3, resource: { buffer: frame } },
            ],
          }),
          caster: device.createBindGroup({
            label: `${label} rope caster`,
            layout: casterLayout,
            entries: [
              { binding: 0, resource: { buffer: shipUniform } },
              { binding: 1, resource: { buffer: pointBuffer } },
              { binding: 2, resource: { buffer: ropeBuffer } },
            ],
          }),
        }
        return held
      }
      return {
        set: (write) => {
          pointCount = 0
          ropeCount = 0
          first = 0
          write(writer)
          close()
          reservePoints(pointCount + 1)
          words[POINT_FLOATS * pointCount + 7] = NO_ROPE
          const { pointBuffer, ropeBuffer } = buffersFor()
          device.queue.writeBuffer(pointBuffer, 0, points, 0, POINT_FLOATS * (pointCount + 1))
          device.queue.writeBuffer(ropeBuffer, 0, records, 0, ROPE_FLOATS * Math.max(1, ropeCount))
        },
        draw: (pass) => {
          if (held === undefined || pointCount < 2) return
          pass.setBindGroup(own, held.group)
          pass.draw(4, pointCount - 1)
        },
        cast: (pass) => {
          if (casterPipelines.length === 0 || held === undefined || pointCount < 2) return
          pass.setBindGroup(0, held.caster)
          pass.draw(4, pointCount - 1)
        },
        destroy: () => {
          held?.pointBuffer.destroy()
          held?.ropeBuffer.destroy()
        },
      }
    },
    prepare: (viewportHeight) => {
      frameData[0] = viewportHeight
      device.queue.writeBuffer(frame, 0, frameData)
    },
    begin: (pass, sceneGroups, shadeGroup) => {
      pass.setPipeline(pipeline)
      sceneGroups.forEach((sceneGroup, i) => {
        pass.setBindGroup(i, sceneGroup)
      })
      if (shadeGroup !== undefined) pass.setBindGroup(own + 1, shadeGroup)
    },
    beginCast: (pass, sun) => {
      const casterPipeline = casterPipelines[sun]
      if (casterPipeline !== undefined) pass.setPipeline(casterPipeline)
    },
    destroy: () => {
      frame.destroy()
    },
  }
}
