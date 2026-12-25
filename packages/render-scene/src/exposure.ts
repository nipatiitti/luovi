import { type Atmosphere, atmosphereWgsl } from './atmosphere/atmosphere.ts'
import { cameraWgsl } from './camera.ts'
import { createFullscreenPipeline } from './pipeline.ts'
import { HDR_FORMAT } from './target.ts'

// The exposure is metered off the light and not off the picture, as a photographer holds an incident light meter: one
// texel holds the radiance of a perfect white card at the eye, facing the Sun, the brightest a matt surface in the
// scene can be. The tone pass scales the picture by it, so the exposure follows the Sun down the sky, stays the same
// wherever the camera looks, and takes nothing from the frame before.
const meterFragmentWgsl = /* wgsl */ `
${cameraWgsl(0)}
${atmosphereWgsl(1)}

@fragment
fn main(in: FullscreenVarying) -> @location(0) vec4f {
  let light = sun_and_sky_irradiance(camera.eye, sun_direction());
  return vec4f((light.sun + light.sky) / PI, 1.0);
}
`

export interface ExposureMeter {
  /** One texel: the white card's radiance, W m^-2 sr^-1 nm^-1 a channel. */
  readonly view: GPUTextureView
  /** Meters the light of the frame the camera and the atmosphere are set for, in a pass of its own. */
  encode(encoder: GPUCommandEncoder, cameraGroup: GPUBindGroup): void
}

export const createExposureMeter = (
  device: GPUDevice,
  cameraLayout: GPUBindGroupLayout,
  atmosphere: Atmosphere,
): ExposureMeter => {
  const pipeline = createFullscreenPipeline(device, {
    label: 'exposure meter',
    fragmentWgsl: meterFragmentWgsl,
    layouts: [cameraLayout, atmosphere.layout],
    format: HDR_FORMAT,
  })
  const texture = device.createTexture({
    label: 'exposure meter',
    size: [1, 1],
    format: HDR_FORMAT,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  })
  const view = texture.createView()
  return {
    view,
    encode: (encoder, cameraGroup) => {
      const pass = encoder.beginRenderPass({
        label: 'exposure meter',
        colorAttachments: [{ view, clearValue: [0, 0, 0, 1], loadOp: 'clear', storeOp: 'store' }],
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, cameraGroup)
      pass.setBindGroup(1, atmosphere.bindGroup)
      pass.draw(3)
      pass.end()
    },
  }
}
