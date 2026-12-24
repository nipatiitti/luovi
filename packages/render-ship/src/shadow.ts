import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'

// A ship's own shadow map: her depth as the Sun sees her, in a square fitted to the sphere that holds her this frame.
// Every ship that has one draws herself into it and reads it back when she is lit, so sail shades deck and mast shades
// sail. The map is hers alone: she casts no shadow on the sea or on another ship from it.

/** Floats of the map's matrix and of the three numbers the lookup needs beside it. */
export const SHADOW_FLOATS = 16 + 4

/** The sphere a ship's drawn points lie in, in world axes from her body origin, m. */
export interface Bound {
  readonly centre: Vec3
  readonly radius: number
}

/**
 * The sphere about the middle of the points' box that holds them all, its radius taken up to a whole metre. The radius
 * sets the map's scale, and a scale that followed the boom's every swing would make every shadow edge crawl; a whole
 * metre moves only when the rig's reach passes one.
 */
export const boundOf = (points: readonly Vec3[]): Bound => {
  let low: Vec3 = [Infinity, Infinity, Infinity]
  let high: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const p of points) {
    low = [Math.min(low[0], p[0]), Math.min(low[1], p[1]), Math.min(low[2], p[2])]
    high = [Math.max(high[0], p[0]), Math.max(high[1], p[1]), Math.max(high[2], p[2])]
  }
  if (points.length === 0) return { centre: [0, 0, 0], radius: 1 }
  const centre = scale(add(low, high), 0.5)
  let reach = 0
  for (const p of points) {
    const d = sub(p, centre)
    reach = Math.max(reach, Math.hypot(d[0], d[1], d[2]))
  }
  return { centre, radius: Math.max(1, Math.ceil(reach)) }
}

/**
 * Writes the map's matrix and lookup numbers for one ship into `out` at `at`: the matrix takes a point in world axes
 * from her body origin to the map's clip space, x and y across the Sun's view from -1 to 1 and z from 0 at the sphere's
 * sunward side to 1 at its far side; then the map's layer, the width of one texel in metres and in map widths.
 *
 * The square is laid on a grid fixed to the world and one texel wide, so a ship moving through the water carries her
 * shadows with her without their edges shimmering against the texels.
 */
export const writeShadow = (
  out: Float32Array,
  at: number,
  layer: number,
  sun: Vec3,
  origin: Vec3,
  bound: Bound,
  size: number,
): void => {
  // Across the Sun's view: level and square to it, then up it. A Sun overhead has no level direction of its own.
  const u = normalize(cross([0, 0, 1], sun), [1, 0, 0])
  const v = cross(sun, u)
  const { centre, radius } = bound
  const texel = (2 * radius) / size
  // The sphere's middle in the world, snapped across the view to the grid; f64 here, so a ship far from the world's
  // origin loses nothing before the difference is taken.
  const world = add(origin, centre)
  const snapped = (axis: Vec3): number => Math.round(dot(world, axis) / texel) * texel
  const offsetU = dot(origin, u) - snapped(u)
  const offsetV = dot(origin, v) - snapped(v)
  const offsetW = -dot(centre, sun)
  // Column-major, as WGSL's mat4x4f reads it.
  out.set(
    [
      u[0] / radius,
      v[0] / radius,
      -sun[0] / (2 * radius),
      0,
      u[1] / radius,
      v[1] / radius,
      -sun[1] / (2 * radius),
      0,
      u[2] / radius,
      v[2] / radius,
      -sun[2] / (2 * radius),
      0,
      offsetU / radius,
      offsetV / radius,
      (radius - offsetW) / (2 * radius),
      1,
      layer,
      texel,
      1 / size,
      0,
    ],
    at,
  )
}

/** How a ship's shadow map is read. */
export interface ShadowLookup {
  /**
   * Texels off the surface, toward its lit side, at which the map is read: the map's depth at the surface is the
   * surface's own to within a texel, so a lookup on it would shade the surface with itself.
   */
  readonly offsetTexels: number
  /** Places in the map, four texels at each, at which what stands between a point and the Sun is looked for. */
  readonly searchTaps: number
  /** Places in the map at which the point's depth is tested against it, over the width of the shadow's edge. */
  readonly filterTaps: number
  /** Texels, the least half-width of a shadow's edge: a narrower one would show the map's own texels as steps. */
  readonly leastTexels: number
}

/** Where a group binds a ship's shadow map: the map, the sampler that tests a depth against it, and one that reads it. */
export interface ShadowBindings {
  readonly map: number
  readonly compare: number
  readonly depths: number
}

/**
 * WGSL for reading a ship's shadow map. It expects a `ship` uniform whose `shadow` is the matrix `writeShadow` writes
 * and whose `shadow_lookup` is the three numbers after it, the scene's `atmosphere.sun_angular_radius` and `PI`, and
 * declares the map and its two samplers at `bindings`.
 *
 * `sunlit_at(relative)` is whether the air at a place is sunlit, by one test of the map, and
 * `sun_visibility(relative, toward, pixel)` is the share of the Sun's disc a point sees, 0 in shadow to 1 in the open,
 * for a point in world axes from the body origin. `toward` is the unit normal of the face on the side it is seen from,
 * and `pixel` the fragment's place in the picture. The lookup is made a little way off the surface along `toward`,
 * because the map's depth at the surface itself is the surface's own, to within a texel.
 *
 * The Sun is a disc, so the edge of a shadow is as wide as the disc is seen from the edge past whatever casts it: the
 * gap between the two times the tangent of the disc's angular radius, to either side (Fernando 2005,
 * "Percentage-Closer Soft Shadows"). The map's texels set a least width, and what stands nearer the point than the
 * gap at which the Sun's width is that least one, most of her deck's fittings, casts an edge of the least width: for
 * those the point's depth is tested against the map over the texels round it. What stands further off casts a wider
 * one: its gap is found as the mean depth of what the map holds that much nearer the Sun than the point, over the
 * widest edge anything in the map could cast on it, and the point is then tested against that alone over the width
 * the gap gives. The two are kept apart because one mean gap for a tiller and the sail above it would give the
 * tiller's shadow the sail's soft edge.
 *
 * What stands far off is looked for at the texels round the point and on a ring at that widest edge's rim, and both
 * the ring and the places of the wide test are turned by a different angle at every pixel. A ring finds the edge of a
 * broad shadow, a sail's or the boom's, whichever way it is turned, since such an edge that reaches the point must
 * cross the rim between two of its places, so the point is never taken for wholly lit or wholly shaded by chance. A
 * wire's shadow, a texel wide, it finds at some pixels and misses at others, which draws that faint band as grain;
 * places that stood still would draw it as dashes.
 */
export const shadowWgsl = (group: number, bindings: ShadowBindings, lookup: ShadowLookup): string => /* wgsl */ `
@group(${String(group)}) @binding(${String(bindings.map)}) var shadow_map: texture_depth_2d_array;
@group(${String(group)}) @binding(${String(bindings.compare)}) var shadow_sampler: sampler_comparison;
@group(${String(group)}) @binding(${String(bindings.depths)}) var shadow_depths: sampler;

const SHADOW_OFFSET_TEXELS: f32 = ${lookup.offsetTexels.toFixed(3)};
const SHADOW_LEAST_TEXELS: f32 = ${lookup.leastTexels.toFixed(3)};
const SHADOW_SEARCH_TAPS: i32 = ${String(lookup.searchTaps)};
const SHADOW_FILTER_TAPS: i32 = ${String(lookup.filterTaps)};
// Place \`i\` of \`count\` on the unit disc: Vogel's spiral (Vogel 1979), which spreads its points evenly over the disc
// by stepping the angle by the golden angle and the radius by the square root, here turned by \`turn\`.
fn shadow_tap(i: i32, count: i32, turn: f32) -> vec2f {
  let angle = f32(i) * 2.39996323 + turn;
  return sqrt((f32(i) + 0.5) / f32(count)) * vec2f(cos(angle), sin(angle));
}

// Texels from a point to place \`i\` of the four its depth is tested at for what stands close. Each lookup there is
// the mean of its four texels' tests, which reaches a texel to either side of it, so the four stand that much inside
// the least half-width: further out they would leave the texel under the point itself untested.
fn shadow_near(i: i32) -> vec2f {
  return (SHADOW_LEAST_TEXELS - 1.0) * vec2f(f32(2 * (i & 1) - 1), f32((i & 2) - 1));
}

// An angle that differs from each pixel to the next and repeats nowhere near: the interleaved gradient noise of
// Jimenez 2014, "Next Generation Post Processing in Call of Duty: Advanced Warfare", whose constants are its own.
fn shadow_turn(pixel: vec2f) -> f32 {
  return 2.0 * PI * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

// Whether the air at a place is sunlit, for a place in world axes from the body origin: one test of the map, the mean
// over its four nearest texels.
fn sunlit_at(relative: vec3f) -> f32 {
  let layer = i32(ship.shadow_lookup.x);
  if (layer < 0) { return 1.0; }
  let clip = ship.shadow * vec4f(relative, 1.0);
  return textureSampleCompareLevel(shadow_map, shadow_sampler, vec2f(0.5 + 0.5 * clip.x, 0.5 - 0.5 * clip.y), layer, clip.z);
}

fn sun_visibility(relative: vec3f, toward: vec3f, pixel: vec2f) -> f32 {
  let layer = i32(ship.shadow_lookup.x);
  // A ship beyond those that have a map this frame stands in the open.
  if (layer < 0) { return 1.0; }
  // The map's axis away from the Sun in world axes, a unit of it the map's whole depth.
  let away = vec3f(ship.shadow[0].z, ship.shadow[1].z, ship.shadow[2].z);
  let texel = ship.shadow_lookup.y;
  let texel_share = ship.shadow_lookup.z;
  let size = 1.0 / texel_share;
  let clip = ship.shadow * vec4f(relative + toward * (SHADOW_OFFSET_TEXELS * texel), 1.0);
  let uv = vec2f(0.5 + 0.5 * clip.x, 0.5 - 0.5 * clip.y);
  // A face turned from the Sun takes none of its light, and all that is asked for it is whether the air it stands
  // in is sunlit, which one test of the map tells.
  if (dot(toward, away) >= 0.0) { return textureSampleCompareLevel(shadow_map, shadow_sampler, uv, layer, clip.z); }
  // Metres of depth to one unit of the map's, and texels of an edge's half-width to one metre of gap.
  let depth_span = texel * size;
  let spread = tan(atmosphere.sun_angular_radius) / texel;
  // The point's depth less the gap at which the Sun's width is the least edge: what the map holds nearer the Sun
  // than this stands far enough off to cast a wider one.
  let far = clip.z - SHADOW_LEAST_TEXELS / spread / depth_span;

  // Nothing in the map is further toward the Sun than its near side, so no edge on the point is wider than this.
  let reach = max(clip.z * depth_span * spread, SHADOW_LEAST_TEXELS);
  let turn = shadow_turn(pixel);
  var blockers = 0.0;
  var blocker_depth = 0.0;
  // The four places round the point are those its depth is tested at below, so whatever of the far that test would
  // meet is found here with its gap, and a wire's shadow is never drawn with the sharp edge of what stands close.
  // The rest stand evenly round the rim.
  for (var i = 0; i < 4 + SHADOW_SEARCH_TAPS; i += 1) {
    let angle = turn + 2.0 * PI * f32(i - 4) / f32(SHADOW_SEARCH_TAPS);
    let off = select(reach * vec2f(cos(angle), sin(angle)), shadow_near(i), i < 4) * texel_share;
    let depths = textureGather(shadow_map, shadow_depths, uv + off, layer);
    let nearer = vec4f(depths < vec4f(far));
    blockers += dot(nearer, vec4f(1.0));
    blocker_depth += dot(nearer, depths);
  }
  // Under what stands far off wherever it was looked for, the point is within its shadow and not on its edge.
  if (blockers == 4.0 * f32(4 + SHADOW_SEARCH_TAPS)) { return 0.0; }

  // The test against all the map holds and against what stands far off alone, each over the texels round the
  // point.
  var open = 0.0;
  var open_far = 0.0;
  for (var i = 0; i < 4; i += 1) {
    let off = shadow_near(i) * texel_share;
    open += 0.25 * textureSampleCompareLevel(shadow_map, shadow_sampler, uv + off, layer, clip.z);
    if (blockers > 0.0) {
      open_far += 0.25 * textureSampleCompareLevel(shadow_map, shadow_sampler, uv + off, layer, far);
    }
  }
  if (blockers == 0.0) { return open; }

  let gap = max(clip.z - blocker_depth / blockers, 0.0) * depth_span;
  let radius = clamp(gap * spread, SHADOW_LEAST_TEXELS, reach);
  var lit = 0.0;
  for (var i = 0; i < SHADOW_FILTER_TAPS; i += 1) {
    let off = shadow_tap(i, SHADOW_FILTER_TAPS, turn) * radius * texel_share;
    lit += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + off, layer, far);
  }
  // What stands close shades the texels the far does not, with its own sharp edge, within the far's soft one.
  return lit / f32(SHADOW_FILTER_TAPS) * clamp(1.0 - (open_far - open), 0.0, 1.0);
}
`
