import type { SeaDescription } from '@luovi/core'
import {
  balticOptics,
  balticWater,
  brunetonAtmosphere,
  coxMunk,
  foamDecayTime,
  foamReflectance,
  whitecaps,
} from '@luovi/data'
import { createOceanSurface, type OceanDebug } from '@luovi/render-ocean'
import { acquireGpu, createSceneRenderer, type RenderSettings, type SceneLayer } from '@luovi/render-scene'
import {
  createShipRenderer,
  defaultRenderShipSettings,
  type DrawnShip,
  hullVolume,
  type ShipSlot,
} from '@luovi/render-ship'
import { readShipBody } from '@luovi/sim-world'

/** One frame's input to the renderer: what the viewer chose and what the simulation shows. */
export interface ViewerFrame {
  readonly settings: RenderSettings
  /** The loaded sea, null for flat water; a new object means a new sea state and a new upload. */
  readonly sea: SeaDescription | null
  /** m, the effective scenario's roughness length, for the sea's Cox and Munk floor. */
  readonly roughnessLength: number
  /** The published slot's tick the sea is drawn at. */
  readonly tick: number
  readonly oceanDebug: OceanDebug
  /** xyz per probe marker in world metres. */
  readonly markers: Float32Array<ArrayBuffer>
  /** The loaded world's ships; a new array means a new load and new geometry. */
  readonly ships: readonly DrawnShip[]
  /** The published slot the ships are drawn from; absent before the first load. */
  readonly slot: ShipSlot | undefined
}

export interface Viewer {
  /** GPU milliseconds per pass, absent without `timestamp-query`. */
  readonly timings: ReadonlyMap<string, number> | undefined
  /** Tail cascades of the sea being drawn, one debug toggle each. */
  readonly cascadeCount: number
  stop(): void
}

/**
 * Acquires the GPU, precomputes the atmosphere and draws every animation frame with whatever `frame` returns, so a
 * panel edit shows on the next frame. The canvas backing store follows its CSS size in device pixels. The sea surface
 * comes from render-ocean and the ships from render-ship, and both join render-scene's frame as layers, which only a
 * tool may wire, since no renderer imports another.
 */
export const startViewer = async (
  canvas: HTMLCanvasElement,
  frame: (seconds: number) => ViewerFrame,
): Promise<Viewer> => {
  const gpu = await acquireGpu()
  const renderer = await createSceneRenderer(gpu, canvas, brunetonAtmosphere)
  const ocean = createOceanSurface(renderer.layerTarget, {
    coxMunk,
    water: balticOptics,
    foamReflectance,
    foamDecayTime,
    whitecaps,
    surfaceTension: balticWater.surfaceTension,
    waterDensity: balticWater.density,
    salinity: balticWater.salinity,
  })
  const shipRenderer = createShipRenderer(renderer.layerTarget)
  const limit = gpu.device.limits.maxTextureDimension2D

  const resize = new ResizeObserver(([entry]) => {
    const box = entry?.devicePixelContentBoxSize[0]
    if (box === undefined) return
    canvas.width = Math.min(limit, Math.max(1, box.inlineSize))
    canvas.height = Math.min(limit, Math.max(1, box.blockSize))
  })
  resize.observe(canvas, { box: 'device-pixel-content-box' })

  let sea: SeaDescription | null = null
  let ships: readonly DrawnShip[] = []
  let handle = 0
  let last: number | undefined
  const tick = (now: number): void => {
    const seconds = last === undefined ? 0 : (now - last) / 1000
    last = now
    const next = frame(seconds)
    if (next.sea !== sea) {
      sea = next.sea
      ocean.setSea(sea)
    }
    if (next.ships !== ships) {
      ships = next.ships
      shipRenderer.setShips(ships)
      // The sea keeps out of every hull, whatever her deck leaves open.
      ocean.setDryVolumes(ships.map((ship) => hullVolume(ship.definition.hull, defaultRenderShipSettings)))
    }
    const { slot } = next
    const shipLayer: SceneLayer = {
      prepare: (view) => {
        if (slot !== undefined) shipRenderer.prepare(view, slot)
      },
      draw: (pass, sceneGroups) => {
        if (slot !== undefined) shipRenderer.draw(pass, sceneGroups)
      },
      drawOver: (pass, sceneGroups) => {
        if (slot !== undefined) shipRenderer.drawOver(pass, sceneGroups)
      },
      ...(slot !== undefined &&
        shipRenderer.casts && {
          shadows: (encoder: GPUCommandEncoder, timestampWrites: GPURenderPassTimestampWrites | undefined): void => {
            shipRenderer.shadows(encoder, timestampWrites)
          },
          closeShadows: (
            encoder: GPUCommandEncoder,
            timestampWrites: GPURenderPassTimestampWrites | undefined,
          ): void => {
            shipRenderer.closeShadow(encoder, timestampWrites)
          },
        }),
    }
    renderer.render(next.settings, {
      markers: next.markers,
      crest: ocean.crest,
      layers: [shipLayer],
      sea: {
        prepare: (view) => {
          ocean.prepare({
            ...view,
            tick: next.tick,
            roughnessLength: next.roughnessLength,
            debug: next.oceanDebug,
            dryPoses: slot === undefined ? [] : ships.map((ship) => readShipBody(slot.state, ship)),
          })
        },
        compute: {
          fft: (pass) => {
            ocean.encodeTail(pass)
          },
          foam: (encoder, timestampWrites) => {
            ocean.encodeFoam(encoder, timestampWrites)
          },
        },
        draw: (pass, sceneGroups) => {
          ocean.draw(pass, sceneGroups)
        },
      },
    })
    handle = requestAnimationFrame(tick)
  }
  handle = requestAnimationFrame(tick)

  return {
    get timings() {
      return renderer.timings
    },
    get cascadeCount() {
      return ocean.cascadeCount
    },
    stop: () => {
      cancelAnimationFrame(handle)
      resize.disconnect()
      ocean.destroy()
      shipRenderer.destroy()
      renderer.destroy()
      gpu.device.destroy()
    },
  }
}
