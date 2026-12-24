import { createBindGroup, createBindGroupLayout, createFullscreenPipeline, createUniformBuffer } from './pipeline.ts'

// Khronos PBR Neutral (github.com/KhronosGroup/ToneMapping, PBR_Neutral), then the sRGB transfer function (IEC
// 61966-2-1) by hand so the pass can write any canvas format. Its constants are the published curve's, not data.
const tonemapFragmentWgsl = /* wgsl */ `
struct Tonemap {
  // The white balance: one over the Sun's spectrum, normalised to a mean of one.
  balance: vec3f,
  // The exposure compensation as a factor, 2 to the power of its stops.
  gain: f32,
}

@group(0) @binding(0) var<uniform> tonemap: Tonemap;
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var meter: texture_2d<f32>;

// Where the curve stops being a straight line and begins to compress toward white.
const START_COMPRESSION: f32 = 0.8 - 0.04;

fn pbr_neutral(input: vec3f) -> vec3f {
  let start_compression = START_COMPRESSION;
  let desaturation = 0.15;
  var color = input;
  let x = min(color.r, min(color.g, color.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  color -= offset;
  let peak = max(color.r, max(color.g, color.b));
  if (peak < start_compression) { return color; }
  let d = 1.0 - start_compression;
  let new_peak = 1.0 - d * d / (peak + d - start_compression);
  color *= new_peak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - new_peak) + 1.0);
  return mix(color, vec3f(new_peak), g);
}

fn srgb_encode(linear: vec3f) -> vec3f {
  let c = clamp(linear, vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}

@fragment
fn main(in: FullscreenVarying) -> @location(0) vec4f {
  let radiance = textureLoad(hdr, vec2i(in.position.xy), 0).rgb;
  // Uncompensated, the white card the meter holds to the Sun lands where the curve begins to compress: nothing matt is
  // squeezed toward white, and only glints and the Sun's own disc run up the shoulder. The guard is for a card in the
  // dark, where there is nothing to expose.
  let card = dot(textureLoad(meter, vec2i(0), 0).rgb * tonemap.balance, vec3f(1.0 / 3.0));
  let scale = tonemap.balance * (tonemap.gain * START_COMPRESSION / max(card, 1e-9));
  return vec4f(srgb_encode(pbr_neutral(radiance * scale)), 1.0);
}
`

export interface TonemapPass {
  /**
   * `whitePoint`: the Sun's spectrum normalised to a mean of one, which the picture is balanced on. `compensation`:
   * stops brighter than the metered exposure.
   */
  setExposure(whitePoint: readonly [number, number, number], compensation: number): void
  /** Rebinds the HDR source; call after the target is recreated. */
  setSource(resolve: GPUTextureView): void
  draw(pass: GPURenderPassEncoder): void
}

export const createTonemapPass = (device: GPUDevice, format: GPUTextureFormat, meter: GPUTextureView): TonemapPass => {
  const layout = createBindGroupLayout(device, 'tonemap', GPUShaderStage.FRAGMENT, [
    { uniform: true },
    { texture: 'unfilterable-float' },
    { texture: 'unfilterable-float' },
  ])
  const pipeline = createFullscreenPipeline(device, {
    label: 'tonemap',
    fragmentWgsl: tonemapFragmentWgsl,
    layouts: [layout],
    format,
  })
  const uniform = createUniformBuffer(device, 'tonemap', 16)
  let group: GPUBindGroup | undefined
  return {
    setExposure: (whitePoint, compensation) => {
      uniform.write(new Float32Array([1 / whitePoint[0], 1 / whitePoint[1], 1 / whitePoint[2], 2 ** compensation]))
    },
    setSource: (resolve) => {
      group = createBindGroup(device, 'tonemap', layout, [uniform.buffer, resolve, meter])
    },
    draw: (pass) => {
      if (group === undefined) return
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.draw(3)
    },
  }
}
