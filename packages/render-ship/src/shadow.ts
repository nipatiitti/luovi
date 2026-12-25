import { add, cross, dot, normalize, scale, sub, type Vec3 } from './mesh.ts'

// A ship's own shadow maps: her depth as the Sun sees her. The whole-ship map is a square fitted to the sphere that holds
// her this frame, and the ship nearest the eye has a close map besides, a smaller square round what of her the eye is
// near. Every ship that has them draws herself into them and reads them back when she is lit, so sail shades deck and
// mast shades sail. The maps are hers alone: she casts no shadow on the sea or on another ship from them.

/** Floats of a map's matrix and of the four numbers the lookup needs beside it. */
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

/** The two unit directions a map is laid along: level and square to the Sun, then up its view. */
export const acrossSun = (sun: Vec3): readonly [Vec3, Vec3] => {
  // A Sun overhead has no level direction of its own.
  const u = normalize(cross([0, 0, 1], sun), [1, 0, 0])
  return [u, cross(sun, u)]
}

/** The square of the Sun's view a map covers: its middle from her body origin along `acrossSun`, m, and half its side, m. */
export interface Square {
  readonly middle: readonly [number, number]
  readonly half: number
}

/** The square round all of her. */
export const squareOf = ({ centre, radius }: Bound, [u, v]: readonly [Vec3, Vec3]): Square => ({
  middle: [dot(centre, u), dot(centre, v)],
  half: radius,
})

/**
 * Writes a map's matrix and lookup numbers for one ship into `out` at `at`: the matrix takes a point in world axes from
 * her body origin to the map's clip space, x and y across `square` from -1 to 1 and z from 0 at the sunward side of the
 * sphere she lies in to 1 at its far side, so that whatever of her stands between the square and the Sun is in the map
 * however small the square is; then the map's layer, the width of one texel in metres and in map widths, and the
 * `share` of the light that is read from it.
 *
 * The square moves by whole texels against her body origin, so a point of her keeps its place among the texels however
 * she travels and whichever way the square's middle shifts: caster and receiver are both hers, and a grid fixed to the
 * world would drag every edge across it as she sails. Her turning, heel, pitch and heading, still moves her points
 * across the texels.
 */
export const writeShadow = (
  out: Float32Array,
  at: number,
  sun: Vec3,
  bound: Bound,
  { middle, half }: Square,
  { layer, size, share }: { readonly layer: number; readonly size: number; readonly share: number },
): void => {
  const [u, v] = acrossSun(sun)
  const { centre, radius } = bound
  const texel = (2 * half) / size
  const snapped = (along: number): number => Math.round(along / texel) * texel
  // Column-major, as WGSL's mat4x4f reads it.
  out.set(
    [
      u[0] / half,
      v[0] / half,
      -sun[0] / (2 * radius),
      0,
      u[1] / half,
      v[1] / half,
      -sun[1] / (2 * radius),
      0,
      u[2] / half,
      v[2] / half,
      -sun[2] / (2 * radius),
      0,
      -snapped(middle[0]) / half,
      -snapped(middle[1]) / half,
      (radius + dot(centre, sun)) / (2 * radius),
      1,
      layer,
      texel,
      1 / size,
      share,
    ],
    at,
  )
}

/** Texels to either side of a shadow's edge that the test round a point reaches: the least half-width of an edge. */
const LEAST_EDGE_TEXELS = 2

/** The share of the close map's half-side, in from its rim, over which its light gives way to the whole-ship map's. */
const RIM = 1 / 8

/**
 * What her nearest surface counts as being from the eye at the least when the close map is sized, m. The sea lifts her
 * past an eye that does not heave with her by about this much, and a map sized for a surface a hand from the eye at one
 * moment and a metre from it at the next would change its texels with every wave.
 */
const LEAST_NEAREST = 1

/**
 * Steps the close map's side may be larger than what is needed before it shrinks. One would let it shrink as soon as the
 * next step down would do and grow again at the next wave, so there is a whole step to spare: what an eye 1 m to 2 m off
 * needs changes by about a third as she heaves, and half a step is less than that.
 */
const SLACK_STEPS = 2

/** What the close map covers for an eye. */
export interface CloseFit {
  readonly square: Square
  /** How far the eye is from the nearest of her surfaces, m. */
  readonly nearest: number
}

/** The least and the greatest place along each of two directions of the points it was grown to. */
interface Span {
  low: [number, number]
  high: [number, number]
}
const noSpan = (): Span => ({ low: [Infinity, Infinity], high: [-Infinity, -Infinity] })
const growSpan = ({ low, high }: Span, a: number, b: number): void => {
  low[0] = Math.min(low[0], a)
  low[1] = Math.min(low[1], b)
  high[0] = Math.max(high[0], a)
  high[1] = Math.max(high[1], b)
}

/**
 * The square of the close map: what of her `surface` lies within reach of the eye, as the Sun sees it. `surface` holds
 * points of her fixed surfaces, three floats each, and they, the `eye`, the unit vector `forward` it looks along and
 * the directions `across` the Sun's view are in one frame from her body origin.
 *
 * The reach is the geometric mean of the distances to the nearest and the farthest of her surfaces. A texel looks the
 * wider the nearer it lies, and that split leaves the close map's texels at the near end and the whole-ship map's just
 * beyond the reach looking about as wide as each other (Zhang, Sun, Xu and Lun 2006, "Parallel-Split Shadow Maps for
 * Large-scale Virtual Environments", their logarithmic split).
 *
 * The side is large enough for all that is within reach whichever way the eye is turned, so that no shadow within the
 * reach changes as the eye looks about. The square then stands over what of it lies ahead of the eye, and what room
 * that leaves goes further ahead: what stands beyond the reach passes from one map to the other across the rim's blend
 * as the eye turns, and its edges change width by degrees there. The side goes in steps of the square root of two, since a side that followed the eye would make every
 * edge crawl, and `held`, half the side the map has now, is kept until it is too small or `SLACK_STEPS` too large, so
 * that an eye on the brink of a step does not go back and forth over it as she heaves.
 */
export const closeFit = (
  surface: Float32Array,
  eye: Vec3,
  forward: Vec3,
  across: readonly [Vec3, Vec3],
  held: number | undefined,
): CloseFit => {
  const [u, v] = across
  const fromEye = (i: number): Vec3 => [
    (surface[i] ?? 0) - eye[0],
    (surface[i + 1] ?? 0) - eye[1],
    (surface[i + 2] ?? 0) - eye[2],
  ]
  let nearest = Infinity
  let farthest = 0
  for (let i = 0; i + 2 < surface.length; i += 3) {
    const off = Math.hypot(...fromEye(i))
    nearest = Math.min(nearest, off)
    farthest = Math.max(farthest, off)
  }
  const reach = Math.sqrt(Math.max(nearest, LEAST_NEAREST) * farthest)
  const near = noSpan()
  const ahead = noSpan()
  for (let i = 0; i + 2 < surface.length; i += 3) {
    const off = fromEye(i)
    if (Math.hypot(...off) > reach) continue
    const [a, b] = [dot(off, u), dot(off, v)]
    growSpan(near, a, b)
    if (dot(off, forward) >= 0) growSpan(ahead, a, b)
  }
  // What it covers lies inside the rim, where the map is read alone.
  const inside = 1 - RIM
  const needed = Math.max(near.high[0] - near.low[0], near.high[1] - near.low[1]) / 2 / inside
  const steps = 2 * Math.log2(needed)
  const slack = held === undefined ? Infinity : 2 * Math.log2(held) - steps
  const half = held !== undefined && slack >= 0 && slack < SLACK_STEPS ? held : 2 ** (Math.ceil(steps) / 2)
  // With none of it ahead the eye looks away from her, and she is covered as she would be if it turned back.
  const { low, high } = ahead.low[0] > ahead.high[0] ? near : ahead
  const along = (axis: 0 | 1): number => {
    const room = half * inside - (high[axis] - low[axis]) / 2
    return dot(eye, across[axis]) + (low[axis] + high[axis]) / 2 + room * dot(forward, across[axis])
  }
  return { square: { middle: [along(0), along(1)], half }, nearest }
}

/**
 * The share of a ship's light read from her close map where it covers her, from how wide the least edge of a shadow in
 * the whole-ship map looks where her surfaces are nearest: `texel` is that map's, m, and `pixel` the angle a pixel spans,
 * rad. Nothing where that edge is no wider than a pixel, since a finer map would show the eye nothing, and all of it
 * from two pixels on, so the close map comes in by degrees as the eye nears her.
 */
export const closeShare = (nearest: number, texel: number, pixel: number): number =>
  Math.min(Math.max((2 * LEAST_EDGE_TEXELS * texel) / (nearest * pixel) - 1, 0), 1)

/** How a ship's shadow map is read. */
export interface ShadowLookup {
  /**
   * Texels off the surface, toward its lit side, at which the map is read: the map's depth at the surface is the
   * surface's own to within a texel, so a lookup on it would shade the surface with itself.
   */
  readonly offsetTexels: number
  /** Places in the map, four texels at each, at which what stands between a point and the Sun is looked for. */
  readonly searchTaps: number
  /** Places in the map at which a depth is tested against it over a soft edge's width, and over a ball's. */
  readonly filterTaps: number
}

/**
 * Where a group binds a ship's shadow maps: the whole-ship map, the close one, the sampler that tests a depth against
 * them, and one that reads them.
 */
export interface ShadowBindings {
  readonly map: number
  readonly close: number
  readonly compare: number
  readonly depths: number
}

/**
 * WGSL for reading a ship's shadow maps. It expects a `ship` uniform whose `shadow` is the matrix `writeShadow` writes
 * and whose `shadow_lookup` is the four numbers after it, `close_shadow` and `close_shadow_lookup` the same of her
 * close map, the scene's `atmosphere.sun_angular_radius` and `PI`, and declares the maps and their two samplers at
 * `bindings`.
 *
 * `sunlit_share(middle, radius)` is the share of the sunlight headed for a ball that reaches it, and
 * `sun_visibility(relative, toward, pixel)` is the share of the Sun's disc a point sees, 0 in shadow to 1 in the open,
 * for a point in world axes from the body origin. `toward` is the unit normal of the face on the side it is seen from,
 * and `pixel` the fragment's place in the picture. The lookup is made a little way off the surface along `toward`,
 * because the map's depth at the surface itself is the surface's own, to within a texel.
 *
 * The close map answers for a point it covers and the whole-ship map for every other, each the whole of the question,
 * since the close map is as deep as the other and holds all that stands over its square. Toward the close map's rim the
 * light goes over evenly from one to the other. They differ in nothing but the width of a texel, and an edge changes
 * from the one's to the other's over that band and not at a line. `sunlit_share` reads the whole-ship map alone, since
 * a ball it is asked of may be as wide as the close map's square.
 *
 * The Sun is a disc, so the edge of a shadow is as wide as the disc is seen from the edge past whatever casts it: the
 * gap between the two times the tangent of the disc's angular radius, to either side (Fernando 2005,
 * "Percentage-Closer Soft Shadows"). The test over the texels round the point gives an edge a least width, two texels
 * to either side, and what stands nearer the point than the gap at which the Sun's width is that least one, most of her
 * deck's fittings, casts an edge of the least width. That softens the map's texels and does not hide them: where a
 * texel is wider than a pixel, an edge that crosses the texels at a slant still shows them as shallow steps. What
 * stands further off casts a wider edge: its gap is found as the mean depth of what the map holds that much nearer the
 * Sun than the point, over the widest edge anything in the map could cast on it, and the point is then tested against
 * that alone over the width the gap gives. The two are kept apart because one mean gap for a tiller and the sail above
 * it would give the tiller's shadow the sail's soft edge.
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
@group(${String(group)}) @binding(${String(bindings.close)}) var close_shadow_map: texture_depth_2d_array;
@group(${String(group)}) @binding(${String(bindings.compare)}) var shadow_sampler: sampler_comparison;
@group(${String(group)}) @binding(${String(bindings.depths)}) var shadow_depths: sampler;

const SHADOW_OFFSET_TEXELS: f32 = ${lookup.offsetTexels.toFixed(3)};
// The least half-width of an edge: what the test over the texels round a point reaches, below.
const SHADOW_LEAST_TEXELS: f32 = ${LEAST_EDGE_TEXELS.toFixed(1)};
const SHADOW_RIM: f32 = ${RIM.toFixed(4)};
const SHADOW_SEARCH_TAPS: i32 = ${String(lookup.searchTaps)};
const SHADOW_FILTER_TAPS: i32 = ${String(lookup.filterTaps)};
// Place \`i\` of \`count\` on the unit disc: Vogel's spiral (Vogel 1979), which spreads its points evenly over the disc
// by stepping the angle by the golden angle and the radius by the square root, here turned by \`turn\`.
fn shadow_tap(i: i32, count: i32, turn: f32) -> vec2f {
  let angle = f32(i) * 2.39996323 + turn;
  return sqrt((f32(i) + 0.5) / f32(count)) * vec2f(cos(angle), sin(angle));
}

// An angle that differs from each pixel to the next and repeats nowhere near: the interleaved gradient noise of
// Jimenez 2014, "Next Generation Post Processing in Call of Duty: Advanced Warfare", whose constants are its own.
fn shadow_turn(pixel: vec2f) -> f32 {
  return 2.0 * PI * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

// A map's axis away from the Sun in world axes, a unit of it the map's whole depth.
fn shadow_away(matrix: mat4x4f) -> vec3f {
  return vec3f(matrix[0].z, matrix[1].z, matrix[2].z);
}

// Where a place in world axes from the body origin falls in a map: its texture coordinates and its depth.
fn shadow_place(matrix: mat4x4f, relative: vec3f) -> vec3f {
  let clip = matrix * vec4f(relative, 1.0);
  return vec3f(0.5 + 0.5 * clip.x, 0.5 - 0.5 * clip.y, clip.z);
}

// The share of the sunlight headed for a ball that reaches it, for a ball round \`middle\`, in world axes from the body
// origin: the map is tested over the disc the ball is as the Sun sees it, each place at the depth of the ball's own
// sunward face there, so that what lies inside the ball is lit by the Sun and does not shade it.
fn sunlit_share(middle: vec3f, radius: f32) -> f32 {
  let layer = i32(ship.shadow_lookup.x);
  if (layer < 0) { return 1.0; }
  let place = shadow_place(ship.shadow, middle);
  // The ball's radius in map widths and in map depths.
  let across = radius * ship.shadow_lookup.z / ship.shadow_lookup.y;
  let deep = radius * length(shadow_away(ship.shadow));
  var lit = 0.0;
  for (var i = 0; i < SHADOW_FILTER_TAPS; i += 1) {
    let off = shadow_tap(i, SHADOW_FILTER_TAPS, 0.0);
    let face = place.z - deep * sqrt(1.0 - dot(off, off));
    lit += textureSampleCompareLevel(shadow_map, shadow_sampler, place.xy + across * off, layer, face);
  }
  return lit / f32(SHADOW_FILTER_TAPS);
}

fn sun_visibility(relative: vec3f, toward: vec3f, pixel: vec2f) -> f32 {
  // A ship beyond those that have a map this frame stands in the open.
  if (ship.shadow_lookup.x < 0.0) { return 1.0; }
  // The share of the light the close map gives: all of it but in the band inside the rim, and nothing past the rim.
  let across = abs((ship.close_shadow * vec4f(relative, 1.0)).xy);
  let share = ship.close_shadow_lookup.w * saturate((1.0 - max(across.x, across.y)) / SHADOW_RIM);
  var whole = 0.0;
  if (share < 1.0) { whole = seen_in(shadow_map, ship.shadow, ship.shadow_lookup, relative, toward, pixel); }
  if (share == 0.0) { return whole; }
  let close = seen_in(close_shadow_map, ship.close_shadow, ship.close_shadow_lookup, relative, toward, pixel);
  return mix(whole, close, share);
}

// \`sun_visibility\` by one map, given its matrix and the numbers beside it.
fn seen_in(
  map: texture_depth_2d_array,
  matrix: mat4x4f,
  lookup: vec4f,
  relative: vec3f,
  toward: vec3f,
  pixel: vec2f,
) -> f32 {
  let layer = i32(lookup.x);
  let away = shadow_away(matrix);
  let texel = lookup.y;
  let texel_share = lookup.z;
  let size = 1.0 / texel_share;
  let place = shadow_place(matrix, relative + toward * (SHADOW_OFFSET_TEXELS * texel));
  let uv = place.xy;
  // A face turned from the Sun takes none of its light, and all that is asked for it is whether the air it stands
  // in is sunlit, which one test of the map tells.
  if (dot(toward, away) >= 0.0) { return textureSampleCompareLevel(map, shadow_sampler, uv, layer, place.z); }
  // Metres of depth to one unit of the map's, and texels of an edge's half-width to one metre of gap.
  let depth_span = 1.0 / length(away);
  let spread = tan(atmosphere.sun_angular_radius) / texel;
  // The point's depth less the gap at which the Sun's width is the least edge: what the map holds nearer the Sun
  // than this stands far enough off to cast a wider one.
  let far = place.z - SHADOW_LEAST_TEXELS / spread / depth_span;

  // How the depth of the face's own plane changes across the map: a texel off the point is tested at the depth that
  // plane has there, so that it answers for what stands over the face and not for the face (Isidoro 2006, "Shadow
  // Mapping: GPU-based Tips and Techniques"). Pushing the casters' depths back by their slope does it too, and loses
  // every shadow whose caster stands lower over the face than the push. The plane falls away from the Sun
  // by these metres for each metre along the map's two axes, of which the texture's second runs down the Sun's view.
  let width = size * texel;
  let leaning = 0.5 * width * (matrix * vec4f(toward, 0.0)).xy;
  let slope = vec2f(-leaning.x, leaning.y) / dot(toward, away * depth_span) * (width / depth_span);

  // The sixteen texels round the point, read four at a time, answer three questions at once: what stands far off and
  // at what depth, how much of the texels lies under it, and how much is open past all the map holds.
  // The two shares weigh each texel as nine lookups a texel apart would, each the mean of its four nearest texels'
  // tests and weighted 1, 2, 1 each way: an edge crosses that in four texels, evenly, and no texel is left untested.
  // Each reading is laid on the corner its four texels share, where rounding cannot move it to another four.
  let at = uv * size - 0.5;
  let corner = floor(at);
  let past = at - corner;
  var blockers = 0.0;
  var blocker_depth = 0.0;
  var open = 0.0;
  var under_far = 0.0;
  for (var i = 0; i < 4; i += 1) {
    let side = vec2f(f32(i & 1), f32(i >> 1));
    let depths = textureGather(map, shadow_depths, (corner + 2.0 * side) * texel_share, layer);
    let nearer = vec4f(depths < vec4f(far));
    blockers += dot(nearer, vec4f(1.0));
    blocker_depth += dot(nearer, depths);
    // The weights of the lower and the upper of the two texels each way, in the order a reading returns its four.
    let lower = mix(1.0 - past, 1.0 + past, side) / 4.0;
    let upper = mix(2.0 - past, past, side) / 4.0;
    let weights = vec4f(lower.x, upper.x, upper.x, lower.x) * vec4f(upper.y, upper.y, lower.y, lower.y);
    // Texels from the point to those four, in the same order.
    let off_x = 2.0 * side.x - past.x - vec4f(1.0, 0.0, 0.0, 1.0);
    let off_y = 2.0 * side.y - past.y - vec4f(0.0, 0.0, 1.0, 1.0);
    let plane = place.z + (slope.x * off_x + slope.y * off_y) * texel_share;
    // The face is nowhere taken to be so near the Sun that what stands far off would be behind it.
    open += dot(weights, vec4f(depths >= max(plane, vec4f(far))));
    under_far += dot(weights, nearer);
  }

  // Nothing in the map is further toward the Sun than its near side, so no edge on the point is wider than this. What
  // stands far off beyond the texels round the point is looked for evenly round that rim.
  let reach = max(place.z * depth_span * spread, SHADOW_LEAST_TEXELS);
  let turn = shadow_turn(pixel);
  for (var i = 0; i < SHADOW_SEARCH_TAPS; i += 1) {
    let angle = turn + 2.0 * PI * f32(i) / f32(SHADOW_SEARCH_TAPS);
    let off = reach * vec2f(cos(angle), sin(angle)) * texel_share;
    let depths = textureGather(map, shadow_depths, uv + off, layer);
    let nearer = vec4f(depths < vec4f(far));
    blockers += dot(nearer, vec4f(1.0));
    blocker_depth += dot(nearer, depths);
  }
  if (blockers == 0.0) { return open; }
  // Under what stands far off wherever it was looked for, the point is within its shadow and not on its edge.
  if (blockers == 4.0 * f32(4 + SHADOW_SEARCH_TAPS)) { return 0.0; }

  // The share of the far's soft edge that is open, and, where the far hides any texel round the point, the share of the
  // same places that is open past all there is.
  let gap = max(place.z - blocker_depth / blockers, 0.0) * depth_span;
  let radius = clamp(gap * spread, SHADOW_LEAST_TEXELS, reach);
  var lit = 0.0;
  var lit_past_all = 0.0;
  for (var i = 0; i < SHADOW_FILTER_TAPS; i += 1) {
    let off = shadow_tap(i, SHADOW_FILTER_TAPS, turn) * radius * texel_share;
    lit += textureSampleCompareLevel(map, shadow_sampler, uv + off, layer, far);
    if (under_far > 0.0) {
      let face = max(place.z + dot(slope, off), far);
      lit_past_all += textureSampleCompareLevel(map, shadow_sampler, uv + off, layer, face);
    }
  }
  // Each texel round the point is one of three, and the point takes the mean over them. Open past everything: nothing
  // close stands there, and it has the far's soft light. Open past the far alone: something close shades it, and it
  // has none. Under the far: the map holds only what is nearest the Sun and cannot say whether something close stands
  // there too, so it has the share found open past both over the wider edge. Deep in a close caster's shade that share
  // is nothing, and the far's outline leaves no mark there; where nothing stands close it is the far's own share, and
  // the edge is the far's alone.
  return (open * lit + under_far * lit_past_all) / f32(SHADOW_FILTER_TAPS);
}
`
