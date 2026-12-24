import { TICKS_PER_SECOND, type WhitecapTable } from '@luovi/core'
import type { RenderOceanSettings } from './settings.ts'
import { cascadeWgsl, phaseWgsl, waveWgsl, wrap } from './shared.ts'
import { MAX_CASCADES, type TailFields } from './tail.ts'
import { type BreakerScale, CREST_BANDS } from './whitecaps.ts'

// The breaker field: breaking waves run as a process on the water (whitecaps.ts), in world-aligned, camera-centred,
// toroidal buffers. Each texel carries two things. The carrier is the breaker riding the crest over it now: its
// strength, its age in periods of its wave, which wave scale it belongs to and how much of the texel its front
// covers. The water is what stays behind: the bubble plume, the surface foam and the rate both decay at.
//
// A crest moves over the water, so a breaker's state has to move with it from texel to texel. Each frame a texel inside
// a crest's zone takes the state of the texels the crest has just come from, behind it along the waves' travel. A crest
// steeper than the onset starts a breaker of age zero, whose strength rises while the crest stays that steep; a live
// breaker beside the texel on the same crest raises it as fast as a breaker spreads along its crest; and a breaker that
// has run its active life stays on its crest as spent, so the crest does not break again until it has fallen below the
// sustaining steepness.
//
// The buffers are indexed by undisplaced (Lagrangian) position, the coordinate every tail field and the band's phase
// are evaluated at, and the surface looks them up at the undisplaced position of each pixel. Foam therefore rides the
// displacement map exactly as the water particle it lies on, with no velocity field, no resampling and no numerical
// diffusion. What that leaves out is the Stokes drift: up to a metre over a foam lifetime in the storm.
//
// Several levels of the same process run side by side: a fine one near the camera and coarser ones, each several
// times wider, which hold the breakers of the waves long enough for their texels and carry the whitecaps into the
// distance.

/** Stamps one frame may inject: hull contact from render-ship sends a handful per hull. */
export const MAX_FOAM_STAMPS = 64

/** Levels of the breaker field, the finest first. */
export const FOAM_LEVELS = 3

const LEVELS = Array.from({ length: FOAM_LEVELS }, (_, level) => level)

/** Wave scales the field tests for breakers: the CPU band as one, then each cascade's crest bands. */
export const BREAKER_SCALES = 1 + CREST_BANDS * MAX_CASCADES

/** Texels behind a texel the carrier is looked for in, at most: the furthest a crest may travel in a frame, plus one. */
const MAX_REACH = 8

/** Where each field of a `Level` starts, in 4-byte words, and its length. */
const LEVEL_WORD = { window: 0, shift: 2, corner: 4, spacing: 6, keep: 7, mips: 8, length: 12 } as const

/** Where each field of the `Breakers` uniform starts, in 4-byte words; the WGSL struct below lists them in this order. */
const FOAM_WORD = (() => {
  const shared = FOAM_LEVELS * LEVEL_WORD.length
  return {
    elapsed: shared,
    count: shared + 1,
    cascadeCount: shared + 2,
    stampCount: shared + 3,
    travel: shared + 4,
    onset: shared + 6,
    sustain: shared + 7,
    life: shared + 8,
    water: shared + 12,
    cascades: shared + 16,
    scales: shared + 16 + 4 * MAX_CASCADES,
    reliefs: shared + 16 + 4 * MAX_CASCADES + 4 * BREAKER_SCALES,
    end: shared + 16 + 4 * MAX_CASCADES + 8 * BREAKER_SCALES,
  } as const
})()

const FOAM_UNIFORM_BYTES = 4 * FOAM_WORD.end

/** Half floats hold every state exactly enough: a scale's index is a small integer and the rest lie in 0 to 1. */
const STATE_FORMAT: GPUTextureFormat = 'rgba16float'

const foamWgsl = /* wgsl */ `
${phaseWgsl}
${waveWgsl}
${cascadeWgsl}

struct Level {
  // The world texel index of the window's first texel, and how far the window moved since the previous frame, texels.
  window: vec2i,
  shift: vec2i,
  // The window's first corner from the clipmap origin, m.
  corner: vec2f,
  // m per texel.
  spacing: f32,
  // 1 when the previous buffers hold this sea's state, 0 after a new sea, a step back in time or the toggle.
  keep: u32,
  // Per cascade, the mip of its crest fields whose texel matches this level's.
  mips: vec4f,
}

struct Breakers {
  levels: array<Level, ${String(FOAM_LEVELS)}>,
  // The frame's simulated time step, s.
  elapsed: f32,
  count: u32,
  cascade_count: u32,
  stamp_count: u32,
  // The unit vector the waves travel along.
  travel: vec2f,
  // The local steepness a crest starts to break at, and the one its breaker needs to run on and to spread.
  onset: f32,
  sustain: f32,
  // Periods active breaking lasts, the spread along the crest as a share of the phase speed, and the phase the grown
  // front covers ahead of the crest and behind it, rad.
  life: vec4f,
  // How many times longer than the foam the plume shows, the rate a hull stamp's foam decays at (1/s), the fastest
  // phase speed of a breaking scale (m/s), and the cosine of the phase from the dominant wave's crest within which a
  // crest may start to break.
  water: vec4f,
  // Per cascade: tile L (m) and the clipmap origin modulo L plus half a texel (m).
  cascades: array<vec4f, ${String(MAX_CASCADES)}>,
  // Per wave scale, the CPU band first: wavenumber (rad/m), frequency (rad/s), the share of a full whitecap's foam its
  // breakers make, and the rate that foam decays at (1/s).
  scales: array<vec4f, ${String(BREAKER_SCALES)}>,
  // Per wave scale: how far its fully grown front stands above the unbroken surface, m.
  reliefs: array<vec4f, ${String(BREAKER_SCALES)}>,
}

// The level this pipeline advances.
override LEVEL: u32 = 0u;

@group(0) @binding(0) var<uniform> field: Breakers;
@group(0) @binding(1) var<storage, read> waves: array<Wave>;
@group(0) @binding(2) var<storage, read> phases: array<f32>;
// The previous frame's state, a layer per level: (strength, age in periods, scale index plus one, front cover) and
// (plume, foam, decay rate in 1/s, front relief in m).
@group(0) @binding(3) var carriers: texture_2d_array<f32>;
@group(0) @binding(4) var waters: texture_2d_array<f32>;
// (steepness, slope x, slope y) per crest band (tail.ts).
@group(0) @binding(5) var crests: texture_2d_array<f32>;
@group(0) @binding(6) var tail_sampler: sampler;
// World-space stamps from the clipmap origin: centre x and y (m), radius (m), density.
@group(0) @binding(7) var<storage, read> stamps: array<vec4f>;

// The carrier's zone reaches this much phase beyond the front on either side, so a texel holds the breaker's state
// before the front arrives over it.
const ZONE_MARGIN: f32 = 0.4;

struct Cell {
  carrier: vec4f,
  water: vec4f,
}

// pcg2d (Jarzynski and Olano 2020) of a lattice point, as a number in 0 to 1: algorithm constants, not data.
fn lattice(p: vec2f) -> f32 {
  var v = vec2u(bitcast<u32>(i32(p.x)), bitcast<u32>(i32(p.y)));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> vec2u(16u));
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> vec2u(16u));
  return f32(v.x >> 8u) / 16777216.0;
}

// Smooth noise in 0 to 1 with one feature per unit of p.
fn noise(p: vec2f) -> f32 {
  let cell = floor(p);
  let f = p - cell;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(lattice(cell), lattice(cell + vec2f(1.0, 0.0)), u.x),
    mix(lattice(cell + vec2f(0.0, 1.0)), lattice(cell + vec2f(1.0, 1.0)), u.x), u.y);
}

// How ragged the edge of a front of wavenumber k is at the world point w (m): around 1, in lobes half the front's
// length across with finer ones a third and a ninth of that on them, fixed to the water the front runs over.
fn ragged(w: vec2f, k: f32, front: f32) -> f32 {
  let p = w * 2.0 * k / front;
  return 0.5 + 0.5 * noise(p) + 0.3 * noise(3.0 * p + 17.0) + 0.2 * noise(9.0 * p + 41.0);
}

// Whether the texel \`at\` of the level's window held state in the previous frame, and where it is stored: texel t holds
// the world index congruent to t modulo n inside the window.
fn stored(level: u32, at: vec2i) -> vec3i {
  let lv = field.levels[level];
  let n = i32(textureDimensions(carriers).x);
  let was = at + lv.shift;
  let held = lv.keep != 0u && all(at >= vec2i(0)) && all(at < vec2i(n)) && all(was >= vec2i(0)) && all(was < vec2i(n));
  return vec3i(((at + lv.window % n) % n + n) % n, select(0, 1, held));
}

fn carrier_before(level: u32, at: vec2i) -> vec4f {
  let texel = stored(level, at);
  if (texel.z == 0) {
    return vec4f(0.0);
  }
  return textureLoad(carriers, texel.xy, level, 0);
}

fn water_before(level: u32, at: vec2i) -> vec4f {
  let texel = stored(level, at);
  if (texel.z == 0) {
    return vec4f(0.0);
  }
  return textureLoad(waters, texel.xy, level, 0);
}

// One texel of one level, a frame on.
fn advance(level: u32, texel: vec2i) -> Cell {
  let lv = field.levels[level];
  let n = i32(textureDimensions(carriers).x);
  let at = ((texel - lv.window % n) % n + n) % n;
  let x = (vec2f(at) + 0.5) * lv.spacing + lv.corner;
  // The same point in world metres, which the clipmap origin's moves do not shift.
  let world = (vec2f(lv.window + at) + 0.5) * lv.spacing;

  // Every wave scale's steepness field, slope and local steepness here: the band's summed, each cascade's from the mip
  // whose texel matches the level's. The steepness field and the slope are an analytic pair, so their length is the
  // local wave's steepness a k at any phase.
  var s: array<f32, ${String(BREAKER_SCALES)}>;
  var g: array<vec2f, ${String(BREAKER_SCALES)}>;
  var steep: array<f32, ${String(BREAKER_SCALES)}>;
  // The band's height and its Riesz transform, the analytic pair whose phase is the dominant wave's.
  var height = 0.0;
  var ride = vec2f(0.0);
  for (var i = 0u; i < field.count; i++) {
    let wave = waves[i];
    let theta = reduce_phase(dot(wave.k, x) + phases[i]);
    let c = cos(theta);
    let along = sin(theta) * wave.k;
    height += wave.amplitude * c;
    ride -= wave.amplitude * along / wave.magnitude;
    s[0] += wave.amplitude * wave.magnitude * c;
    g[0] -= wave.amplitude * along;
  }
  steep[0] = length(vec3f(s[0], g[0]));
  // Breaking starts near the crest of the dominant wave (Phillips et al. 2001): the cosine of its phase here.
  let dominant = height / max(length(vec3f(height, ride)), 1e-9);
  for (var c = 0u; c < field.cascade_count; c++) {
    let cascade = field.cascades[c];
    let uv = cascade_uv(cascade, x);
    for (var j = 0u; j < ${String(CREST_BANDS)}u; j++) {
      let scale = 1u + ${String(CREST_BANDS)}u * c + j;
      let info = field.scales[scale];
      // A scale too slow to entrain air is never read, so it is not sampled either.
      if (info.z <= 0.0) {
        continue;
      }
      let layer = ${String(CREST_BANDS)}u * c + j;
      let here = textureSampleLevel(crests, tail_sampler, uv, layer, lv.mips[c]).xyz;
      s[scale] = here.x;
      g[scale] = here.yz;
      steep[scale] = length(here);
    }
  }

  // The carriers this texel may take its state from: its own, those of the texels the crests have come from, and those
  // on either side along the crest.
  let reach = i32(min(${String(MAX_REACH)}.0, ceil(field.water.z * field.elapsed / lv.spacing) + 1.0));
  var behind: array<vec4f, ${String(MAX_REACH + 1)}>;
  for (var i = 0; i <= reach; i++) {
    behind[i] = carrier_before(level, at + vec2i(round(-field.travel * f32(i))));
  }
  let side = vec2i(round(vec2f(-field.travel.y, field.travel.x)));
  let left = carrier_before(level, at + side);
  let right = carrier_before(level, at - side);

  let lifespan = field.life.x;
  let front = field.life.z;
  let back = field.life.w;
  var carrier = vec4f(0.0);
  var deposit = 0.0;
  var deposit_rate = 0.0;
  var relief = 0.0;
  // The steepness of every longer wave here.
  var longer = 0.0;
  let scales = 1u + ${String(CREST_BANDS)}u * field.cascade_count;
  for (var b = 0u; b < scales; b++) {
    let info = field.scales[b];
    let lift = clamp(1.0 + longer, 0.6, 1.5);
    longer += s[b];
    // How much of the scale the level's texel resolves.
    let share = 1.0 - smoothstep(0.5, 1.5, info.x * lv.spacing);
    // The breaker of a longer wave holds the texel against a shorter one's.
    if (info.z <= 0.0 || share <= 0.0 || carrier.x > 0.0) {
      continue;
    }
    let steepness = lift * lift * steep[b];
    if (steepness < field.sustain) {
      continue;
    }
    // Down the forward face the surface falls along the direction of travel.
    let forward = select(-1.0, 1.0, dot(g[b], field.travel) < 0.0);
    let phase = atan2(forward * length(g[b]), s[b]);
    if (phase < -back - ZONE_MARGIN || phase > front + ZONE_MARGIN) {
      continue;
    }
    let id = f32(b) + 1.0;
    // The breaker this crest carried over the texels it has just come from.
    var strength = 0.0;
    var age = 0.0;
    for (var i = 0; i <= reach; i++) {
      let donor = behind[i];
      if (donor.z == id && donor.x > strength) {
        strength = donor.x;
        age = donor.y;
      }
    }
    // The live breaker of this scale beside the texel on its crest.
    var beside = vec2f(0.0);
    if (left.z == id && left.y < lifespan) {
      beside = left.xy;
    }
    if (right.z == id && right.y < lifespan && right.x > beside.x) {
      beside = right.xy;
    }
    // A breaker's strength falls off along its crest over the length of its front, and it rises no faster than the
    // breaker spreads: a share of the phase speed along the crest, which over that fall-off is this much a frame.
    let rise = field.elapsed * field.life.y * info.y / front;
    let shoulder = beside.x - info.x * lv.spacing / front;
    var next = strength;
    if (shoulder > strength) {
      next = min(shoulder, strength + rise);
    }
    // One breaker has one clock, the oldest's, so its whole front ends together.
    if (beside.x > 0.0) {
      age = max(age, beside.y);
    }
    // A crest steeper than the onset starts to break at its top, where it rides near the dominant wave's crest, and
    // breaks harder while it stays that steep.
    if (steepness >= field.onset && abs(phase) <= back && dominant >= field.water.w) {
      next = min(1.0, max(next, strength + rise));
    }
    if (next <= 0.0) {
      continue;
    }
    age += field.elapsed * info.y / TAU;
    var cover = 0.0;
    if (age < lifespan) {
      // The front reaches from the crest down the forward face, and less far behind, the further the stronger the
      // breaker is there, so it opens from the crest and narrows to its ends; its toe is ragged. Where the crest is
      // barely steep enough to carry the breaker, the front thins out.
      let growth = age / lifespan;
      let opened = sqrt(next);
      let pixel = clamp(info.x * lv.spacing, 0.05, 1.0);
      let toe = front * opened * ragged(world, info.x, front);
      let heel = back * opened * ragged(world + 53.0, info.x, front);
      let across = smoothstep(-heel - pixel, -heel, phase) * (1.0 - smoothstep(toe, toe + pixel, phase));
      cover = share * across * next * sqrt(clamp((steepness - field.sustain) / (field.onset - field.sustain), 0.0, 1.0));
      deposit = cover * info.z;
      deposit_rate = info.w;
      // The front's foam layer thickens in proportion to its age (Reul and Chapron 2003), and settles as the breaker
      // ends.
      relief = cover * info.z * sin(0.5 * TAU * growth) * field.reliefs[b].x;
    }
    carrier = vec4f(next, age, id, cover);
  }

  // The water: the plume and the foam decay where they lie, and the front passing over leaves more of both.
  let water = water_before(level, at);
  var rate = water.z;
  var plume = water.x * exp(-field.elapsed * rate / field.water.x);
  var foam = water.y * exp(-field.elapsed * rate);
  if (deposit > foam) {
    foam = deposit;
    rate = deposit_rate;
  }
  plume = max(plume, deposit);
  for (var i = 0u; i < field.stamp_count; i++) {
    let stamp = stamps[i];
    if (distance(x, stamp.xy) <= stamp.z && stamp.w > foam) {
      foam = stamp.w;
      plume = max(plume, stamp.w);
      rate = field.water.y;
    }
  }
  return Cell(carrier, vec4f(plume, foam, rate, relief));
}

@vertex
fn vertex_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  // One triangle over the whole target.
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

struct State {
  @location(0) carrier: vec4f,
  @location(1) water: vec4f,
}

@fragment
fn fragment_main(@builtin(position) position: vec4f) -> State {
  let cell = advance(LEVEL, vec2i(position.xy));
  return State(cell.carrier, cell.water);
}
`

/** Where the surface finds one level of the field this frame. */
export interface FoamWindow {
  /** The window's first corner from the clipmap origin, m. */
  readonly corner: readonly [number, number]
  /** m, the window's side. */
  readonly extent: number
  /** The clipmap origin modulo the extent, m: a point r from the origin samples the buffer at (r + offset) / extent. */
  readonly offset: readonly [number, number]
  /** m per texel. */
  readonly spacing: number
}

export interface FoamFrame {
  readonly tick: number
  readonly eye: readonly [number, number, number]
  readonly origin: readonly [number, number]
  readonly enabled: boolean
  /** World x, y, radius (m) and density per stamp; at most MAX_FOAM_STAMPS. */
  readonly stamps: Float64Array | undefined
}

/** The band as the surface uploads it once per sea: the wave table and the per-frame phases, `count` of each. */
export interface BandTables {
  readonly count: number
  readonly waves: GPUBuffer
  readonly phases: GPUBuffer
}

export interface OceanFoam {
  /**
   * A new sea state or settings: sizes the buffers, binds the band's tables and the tail's fields, and forgets the old
   * state. Flat water is not `breaking`. `scales` are the wave scales, the CPU band first; `direction` is the waves'
   * mean direction of travel, rad counterclockwise from east.
   */
  setSea(
    breaking: boolean,
    settings: RenderOceanSettings,
    band: BandTables,
    tail: TailFields,
    scales: readonly BreakerScale[],
    direction: number,
  ): void
  /** The frame's windows and time step; returns where the surface samples each level, the fine one first. */
  prepare(frame: FoamFrame): readonly FoamWindow[]
  /** The buffers written this frame, for the surface to bind; one of two that alternate. */
  readonly current: 0 | 1
  /** A layer per level: (strength, age, scale, front cover). */
  readonly carriers: readonly [GPUTextureView, GPUTextureView]
  /** A layer per level: (plume, foam, decay rate, front relief in m). */
  readonly waters: readonly [GPUTextureView, GPUTextureView]
  /** The update as one render pass per level, `timestampWrites` spanning them, so the foam's timing reads them alone. */
  encode(encoder: GPUCommandEncoder, timestampWrites: GPURenderPassTimestampWrites | undefined): void
  destroy(): void
}

export const createOceanFoam = (
  device: GPUDevice,
  stampDecayTime: number,
  whitecaps: WhitecapTable,
  tailSampler: GPUSampler,
): OceanFoam => {
  const label = 'ocean foam'
  const module = device.createShaderModule({ label, code: foamWgsl })
  const stateTexture = { sampleType: 'float', viewDimension: '2d-array' } as const
  const layout = device.createBindGroupLayout({
    label,
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: stateTexture },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: stateTexture },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: stateTexture },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
    ],
  })
  // One pipeline per level, each writing its own layer of the carriers and the waters: a pass that wrote every level
  // at once would pass the default limit on colour attachment bytes.
  const pipelines = LEVELS.map((level) =>
    device.createRenderPipeline({
      label,
      layout: device.createPipelineLayout({ label, bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vertex_main' },
      fragment: {
        module,
        entryPoint: 'fragment_main',
        constants: { LEVEL: level },
        targets: [{ format: STATE_FORMAT }, { format: STATE_FORMAT }],
      },
      primitive: { topology: 'triangle-list' },
    }),
  )
  const uniform = device.createBuffer({
    label: `${label} uniform`,
    size: FOAM_UNIFORM_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const uniformData = new ArrayBuffer(FOAM_UNIFORM_BYTES)
  const floats = new Float32Array(uniformData)
  const words = new Uint32Array(uniformData)
  const ints = new Int32Array(uniformData)
  const stampBuffer = device.createBuffer({
    label: `${label} stamps`,
    size: 16 * MAX_FOAM_STAMPS,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  })
  const stampData = new Float32Array(4 * MAX_FOAM_STAMPS)

  /** One of the two alternating sets of state: the carriers and the waters, a layer per level. */
  interface Buffers {
    readonly textures: readonly [GPUTexture, GPUTexture]
    /** Both textures as arrays, to read. */
    readonly views: readonly [GPUTextureView, GPUTextureView]
    /** Per level, its layer of the carriers and of the waters. */
    readonly targets: readonly (readonly [GPUTextureView, GPUTextureView])[]
  }

  interface State {
    readonly size: number
    readonly spacings: readonly number[]
    readonly breaking: boolean
    readonly buffers: readonly [Buffers, Buffers]
    /** groups[i] writes buffers i and reads the other. */
    readonly groups: readonly [GPUBindGroup, GPUBindGroup]
    readonly band: BandTables
    readonly tail: TailFields
    readonly resolution: number
  }

  const buffers = (size: number): Buffers => {
    const texture = (): GPUTexture =>
      device.createTexture({
        label,
        size: [size, size, FOAM_LEVELS],
        format: STATE_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
    const textures = [texture(), texture()] as const
    const layer = (source: GPUTexture, level: number): GPUTextureView =>
      source.createView({ dimension: '2d', baseArrayLayer: level, arrayLayerCount: 1 })
    return {
      textures,
      views: [textures[0].createView({ dimension: '2d-array' }), textures[1].createView({ dimension: '2d-array' })],
      targets: LEVELS.map((level) => [layer(textures[0], level), layer(textures[1], level)] as const),
    }
  }

  let state: State | undefined
  let current: 0 | 1 = 0
  let enabled = false
  // The tick and windows the buffers last held; undefined when they hold nothing worth keeping.
  let last: { tick: number; windows: readonly (readonly [number, number])[] } | undefined

  return {
    setSea: (breaking, settings, band, tail, scales, direction) => {
      const size = settings.foamBufferSize
      const reuse = state?.size === size ? state : undefined
      if (state !== undefined && reuse === undefined) {
        for (const old of state.buffers) for (const texture of old.textures) texture.destroy()
      }
      const pair = reuse?.buffers ?? ([buffers(size), buffers(size)] as const)
      const group = (read: Buffers): GPUBindGroup =>
        device.createBindGroup({
          label,
          layout,
          entries: [
            { binding: 0, resource: { buffer: uniform } },
            { binding: 1, resource: { buffer: band.waves } },
            { binding: 2, resource: { buffer: band.phases } },
            { binding: 3, resource: read.views[0] },
            { binding: 4, resource: read.views[1] },
            { binding: 5, resource: tail.crests },
            { binding: 6, resource: tailSampler },
            { binding: 7, resource: { buffer: stampBuffer } },
          ],
        })
      state = {
        size,
        spacings: LEVELS.map((level) => settings.foamSpacing * settings.foamLevelRatio ** level),
        breaking,
        buffers: pair,
        groups: [group(pair[1]), group(pair[0])],
        band,
        tail,
        resolution: settings.cascadeRule.resolution,
      }
      last = undefined
      floats.set([Math.cos(direction), Math.sin(direction)], FOAM_WORD.travel)
      floats[FOAM_WORD.onset] = whitecaps.onsetSteepness.value
      floats[FOAM_WORD.sustain] = whitecaps.sustainShare.value * whitecaps.onsetSteepness.value
      floats.set(
        [
          whitecaps.activePeriods.value,
          whitecaps.spreadShare.value,
          whitecaps.frontPhase.value,
          whitecaps.backPhase.value,
        ],
        FOAM_WORD.life,
      )
      const fastest = scales.reduce(
        (speed, scale) => (scale.aeration > 0 ? Math.max(speed, scale.frequency / scale.wavenumber) : speed),
        0,
      )
      floats.set(
        [whitecaps.plumePersistence.value, 1 / stampDecayTime, fastest, Math.cos(whitecaps.crestPhaseLimit.value)],
        FOAM_WORD.water,
      )
      floats.fill(0, FOAM_WORD.scales, FOAM_WORD.end)
      scales.forEach((scale, slot) => {
        floats.set([scale.wavenumber, scale.frequency, scale.aeration, scale.decayRate], FOAM_WORD.scales + 4 * slot)
        floats[FOAM_WORD.reliefs + 4 * slot] = scale.relief
      })
    },
    prepare: (frame) => {
      if (state === undefined) throw new Error('The foam has no sea; call setSea first')
      const { size, spacings, breaking, tail, resolution } = state
      const [x0, y0] = frame.origin
      enabled = frame.enabled && breaking
      // Time only runs forward through the buffers: a step back, a new sea or the toggle starts them empty.
      const kept = enabled && last !== undefined && frame.tick >= last.tick ? last : undefined
      const windows = spacings.map(
        (spacing) =>
          [Math.floor(frame.eye[0] / spacing) - size / 2, Math.floor(frame.eye[1] / spacing) - size / 2] as const,
      )
      windows.forEach((window, level) => {
        const spacing = spacings[level] ?? 1
        const before = kept?.windows[level]
        const shift = (axis: 0 | 1): number =>
          before === undefined ? 0 : Math.max(-size, Math.min(size, window[axis] - before[axis]))
        const at = level * LEVEL_WORD.length
        ints.set([window[0], window[1], shift(0), shift(1)], at + LEVEL_WORD.window)
        floats.set([window[0] * spacing - x0, window[1] * spacing - y0, spacing], at + LEVEL_WORD.corner)
        words[at + LEVEL_WORD.keep] = kept === undefined ? 0 : 1
        tail.tiles.forEach((tile, c) => {
          floats[at + LEVEL_WORD.mips + c] = Math.max(0, Math.log2((spacing * resolution) / tile))
        })
      })
      floats[FOAM_WORD.elapsed] = kept === undefined ? 0 : (frame.tick - kept.tick) / TICKS_PER_SECOND
      words[FOAM_WORD.count] = state.band.count
      words[FOAM_WORD.cascadeCount] = tail.count
      const stamps = frame.stamps ?? new Float64Array(0)
      const stampCount = stamps.length / 4
      if (!(Number.isInteger(stampCount) && stampCount <= MAX_FOAM_STAMPS)) {
        throw new RangeError(`Foam takes up to ${String(MAX_FOAM_STAMPS)} stamps of four numbers each`)
      }
      for (let s = 0; s < stampCount; s += 1) {
        stampData.set(
          [(stamps[4 * s] ?? 0) - x0, (stamps[4 * s + 1] ?? 0) - y0, stamps[4 * s + 2] ?? 0, stamps[4 * s + 3] ?? 0],
          4 * s,
        )
      }
      if (stampCount > 0) device.queue.writeBuffer(stampBuffer, 0, stampData, 0, 4 * stampCount)
      words[FOAM_WORD.stampCount] = stampCount
      tail.tiles.forEach((tile, c) => {
        const texel = tile / resolution
        const offset = (x: number): number => wrap(x, tile) + texel / 2
        floats.set([tile, offset(x0), offset(y0), 0], FOAM_WORD.cascades + 4 * c)
      })
      device.queue.writeBuffer(uniform, 0, uniformData)
      current = current === 0 ? 1 : 0
      last = enabled ? { tick: frame.tick, windows } : undefined
      return windows.map((window, level) => {
        const spacing = spacings[level] ?? 1
        const extent = size * spacing
        return {
          corner: [window[0] * spacing - x0, window[1] * spacing - y0],
          extent,
          offset: [wrap(x0, extent), wrap(y0, extent)],
          spacing,
        }
      })
    },
    get current() {
      return current
    },
    get carriers() {
      if (state === undefined) throw new Error('The foam has no sea; call setSea first')
      return [state.buffers[0].views[0], state.buffers[1].views[0]] as const
    },
    get waters() {
      if (state === undefined) throw new Error('The foam has no sea; call setSea first')
      return [state.buffers[0].views[1], state.buffers[1].views[1]] as const
    },
    encode: (encoder, timestampWrites) => {
      if (state === undefined) return
      const { targets } = state.buffers[current]
      const group = state.groups[current]
      targets.forEach((views, level) => {
        // The timing runs from the first level's pass to the last's; a pass between them writes neither end.
        const first = level === 0
        const last = level === targets.length - 1
        const timing =
          timestampWrites === undefined || !(first || last)
            ? undefined
            : {
                querySet: timestampWrites.querySet,
                ...(first && { beginningOfPassWriteIndex: timestampWrites.beginningOfPassWriteIndex }),
                ...(last && { endOfPassWriteIndex: timestampWrites.endOfPassWriteIndex }),
              }
        const pass = encoder.beginRenderPass({
          label,
          colorAttachments: views.map((view) => ({
            view,
            clearValue: [0, 0, 0, 0],
            loadOp: 'clear' as const,
            storeOp: 'store' as const,
          })),
          ...(timing && { timestampWrites: timing }),
        })
        const pipeline = pipelines[level]
        if (enabled && pipeline !== undefined) {
          pass.setPipeline(pipeline)
          pass.setBindGroup(0, group)
          pass.draw(3)
        }
        pass.end()
      })
    },
    destroy: () => {
      if (state !== undefined) for (const old of state.buffers) for (const texture of old.textures) texture.destroy()
      uniform.destroy()
      stampBuffer.destroy()
    },
  }
}
