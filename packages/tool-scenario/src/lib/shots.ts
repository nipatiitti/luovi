import type { Camera } from '@luovi/render-scene'
import { bearingOf, toDegrees, toRadians } from './angles.ts'
import type { CameraView } from './cameraControls.ts'
import { BEAT, BEAT_BACKSTAY, RUN } from './scenarios/showcase.ts'
import { initialSettings } from './settings.ts'

// The named views `pnpm shots` captures. Each is the page's own state, a showcase scenario, a camera, the Sun and the
// debug toggles, so a capture never depends on clicking the panel. The page installs the hook below only when opened
// with ?shots, and the capture script asks it for each view by name.

export interface ShotView {
  readonly name: string
  /** The caption on the contact sheet. */
  readonly label: string
  /** A showcase entry's name. */
  readonly scenario: string
  readonly camera: Camera
  /** The panel's view choice the camera is set with: a following orbit keeps the scenario's ship in view. */
  readonly view: CameraView
  /** Degrees above the horizon. */
  readonly sunElevation: number
  /** Compass degrees the Sun stands in. */
  readonly sunBearing: number
  readonly exposureCompensation: number
  readonly foam: boolean
  /** Pause the simulation once the sea has run, then draw the frozen state. */
  readonly paused: boolean
}

const daylight = {
  sunElevation: Math.round(toDegrees(initialSettings.sunElevation)),
  sunBearing: Math.round(bearingOf(initialSettings.sunAzimuth)),
  exposureCompensation: initialSettings.exposureCompensation,
  foam: true,
  paused: false,
}

/** The opening orbit, 40 m out with the eye about 6 m up, facing south toward the afternoon Sun's glitter. */
const surface: Camera = initialSettings.camera

/** 300 m above the origin, looking south and down so the near sea and the horizon share the frame. */
const high: Camera = { mode: 'free', position: [0, 0, 300], yaw: toRadians(-90), pitch: toRadians(-25) }

/** The opening orbit turned west, toward a Sun on the horizon. */
const westward: Camera = { mode: 'orbit', target: [0, 0, 0], distance: 40, yaw: toRadians(180), pitch: toRadians(-4) }

// The H-boat beats north-west, heading about 130 degrees counter-clockwise from east once she has settled, heeled to
// starboard with the wind from the west. Each orbit follows her about a point 2 m above the water over her centre of
// gravity, so hull and rig share the frame; its yaw is the direction the camera looks, from the eye toward her.
const HEADING = 130
const aboard = (distance: number, lookToward: number, pitch: number, height = 2): Camera => ({
  mode: 'orbit',
  target: [0, 0, height],
  distance,
  yaw: toRadians(lookToward),
  pitch: toRadians(pitch),
})
/** A morning Sun in the east, over her leeward side, so the faces of her sails the leeward cameras see are lit. */
const morning = { ...daylight, sunElevation: 35, sunBearing: 90 }

/** 12 m up looking north and 25 degrees down, the Sun behind the eye: whitecaps a few to a hundred metres off. */
const overWater: Camera = { mode: 'free', position: [0, 0, 12], yaw: toRadians(90), pitch: toRadians(-25) }

/** Straight down from 40 m, 37 m of sea top to bottom: a whitecap's outline and the foam it leaves, without perspective. */
const above: Camera = { mode: 'free', position: [0, 0, 40], yaw: toRadians(90), pitch: toRadians(-88) }

const SHOT_VIEWS: readonly ShotView[] = [
  {
    name: 'hboat-leeward',
    label: 'H-boat close-hauled, three quarters from ahead to leeward',
    scenario: BEAT.name,
    // The eye on her starboard bow, 45 degrees off her heading, looking back at her.
    camera: aboard(20, HEADING - 45 + 180, -8),
    view: 'follow',
    ...morning,
  },
  {
    name: 'hboat-astern',
    label: 'H-boat close-hauled, from astern',
    scenario: BEAT.name,
    camera: aboard(22, HEADING, -6),
    view: 'follow',
    ...morning,
  },
  {
    name: 'hboat-abeam',
    label: 'H-boat close-hauled, abeam to windward, low on the water',
    scenario: BEAT.name,
    camera: aboard(10, HEADING - 90, -1, 0.8),
    view: 'follow',
    // The afternoon Sun in the south-west stands over her windward side.
    ...daylight,
  },
  {
    name: 'hboat-above',
    label: 'H-boat close-hauled, from above, bow up the frame',
    scenario: BEAT.name,
    camera: aboard(26, HEADING, -80),
    view: 'follow',
    ...morning,
  },
  // Her dressing close to: the cockpit from over the stern, the cabin and foredeck from over the bow, and the whole
  // deck from above her windward side.
  {
    name: 'hboat-deck-astern',
    label: 'H-boat close-hauled, her cockpit and cabin from over the stern',
    scenario: BEAT.name,
    camera: aboard(6, HEADING, -28, 1.2),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-deck-bow',
    label: 'H-boat close-hauled, her foredeck and cabin from over the bow',
    scenario: BEAT.name,
    camera: aboard(7, HEADING + 180, -24, 1.2),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-deck-windward',
    label: 'H-boat close-hauled, her deck from above her windward side',
    scenario: BEAT.name,
    camera: aboard(7, HEADING - 90, -38, 1),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-mainsheet',
    label: 'H-boat close-hauled, her mainsheet and traveller from forward of the cockpit to windward',
    scenario: BEAT.name,
    // The following orbit turns about her centre of gravity, so the eye stands forward of it on her windward side
    // and looks aft and down through it: the traveller and the tackle lie 2 m beyond, in the middle of the frame.
    camera: aboard(0.4, HEADING + 180 - 10, -30, 1.9),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-deck-close',
    label: 'H-boat close-hauled, her cabin side and windward side deck from her rail: window, handrails, non-skid',
    scenario: BEAT.name,
    // The eye stands just outboard of her windward rail and looks across her and down, so the side deck lies under
    // it at about a metre: near enough for a finish's pattern and a plank's seam to show.
    camera: aboard(1.5, HEADING - 90, -40, 0.9),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-aft-close',
    label: 'H-boat close-hauled, her aft deck, tiller and cockpit from over her stern: shadow edges on the non-skid',
    scenario: BEAT.name,
    // The orbit turns about a point under her centre of gravity, so the middle of the frame meets her deck 2 m aft
    // of it, at the tiller, with the eye 2 m off: near enough for a thin shadow's edge to show its width.
    camera: aboard(4.9, HEADING, -40, -1.25),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-shroud-close',
    label: 'H-boat close-hauled, her windward shrouds and their turnbuckles from just outboard of her rail',
    scenario: BEAT.name,
    // The eye stands a hand outboard of her windward rail abreast of the chainplates and looks in across her, so the
    // wires and the turnbuckles they end in stand a forearm away, side by side: near enough to tell steel from rope.
    camera: aboard(1.54, HEADING - 132, -13, 0.7),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-backstay',
    label: 'H-boat close-hauled with the backstay hard on, abeam to windward, close on the upper mast',
    scenario: BEAT_BACKSTAY.name,
    // Square to her centreplane, where the mast's bend fore and aft shows in profile, level with the hounds.
    camera: aboard(14, HEADING - 90, 0, 6.5),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-rope-close',
    label: 'H-boat close-hauled, the backstay a hand from the eye and running up to the masthead, from astern',
    scenario: BEAT.name,
    // The eye stands 0.8 m forward of the transom and 1.2 m over the water, a little to starboard of her centreline,
    // looking forward and 12 degrees up: the backstay crosses 0.3 m ahead of it and runs away up the frame, so one
    // picture holds the braid close up and its fading with distance.
    camera: aboard(3.77, HEADING + 3.4, 12, 1.98),
    view: 'follow',
    ...daylight,
    // Over her port quarter and well round from the eye, so the light rakes across the rope and one picture shows
    // its lit side, the line where the light leaves its round, and its side in the sky's light alone.
    sunBearing: 212,
  },
  {
    name: 'hboat-rope-shade',
    label: 'H-boat close-hauled, the windward jib sheet in the mainsail shadow, from her port quarter',
    scenario: BEAT.name,
    // The morning Sun over her starboard quarter throws the mainsail's shadow across her port side, where the lazy
    // sheet leaves its car: a rope that reads her shadow map goes dark there with the deck under it.
    camera: aboard(4, HEADING - 45, -12, 1.6),
    view: 'follow',
    ...morning,
  },
  {
    name: 'hboat-run',
    label: 'H-boat running under spinnaker, three quarters from ahead to windward',
    scenario: RUN.name,
    // She runs about 20 degrees clockwise of east once she has settled; the eye on her starboard bow, on the pole's
    // side, looking back at her.
    camera: aboard(22, -20 - 45 + 180, -8),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'hboat-run-astern',
    label: 'H-boat running under spinnaker, from astern on her windward quarter',
    scenario: RUN.name,
    // Looking along her heading from behind the starboard quarter, where the wind comes from, into the spinnaker's
    // hollow.
    camera: aboard(22, -20 + 20, -6, 4),
    view: 'follow',
    ...daylight,
  },
  {
    name: 'archipelago',
    label: 'Archipelago from the surface',
    scenario: 'Archipelago',
    camera: surface,
    view: 'orbit',
    ...daylight,
  },
  {
    name: 'sailing-day',
    label: 'Sailing day from the surface',
    scenario: 'Sailing day',
    camera: surface,
    view: 'orbit',
    ...daylight,
  },
  { name: 'gulf', label: 'Gulf from the surface', scenario: 'Gulf', camera: surface, view: 'orbit', ...daylight },
  { name: 'storm', label: 'Storm from the surface', scenario: 'Storm', camera: surface, view: 'orbit', ...daylight },
  { name: 'storm-300m', label: 'Storm from 300 m', scenario: 'Storm', camera: high, view: 'free', ...daylight },
  {
    name: 'sailing-day-whitecaps',
    label: 'Sailing day whitecaps from 12 m',
    scenario: 'Sailing day',
    camera: overWater,
    view: 'free',
    ...daylight,
  },
  {
    name: 'gulf-whitecaps',
    label: 'Gulf whitecaps from 12 m',
    scenario: 'Gulf',
    camera: overWater,
    view: 'free',
    ...daylight,
  },
  { name: 'gulf-above', label: 'Gulf from straight above', scenario: 'Gulf', camera: above, view: 'free', ...daylight },
  {
    name: 'storm-whitecaps',
    label: 'Storm whitecaps from 12 m',
    scenario: 'Storm',
    camera: overWater,
    view: 'free',
    ...daylight,
  },
  {
    name: 'storm-above',
    label: 'Storm from straight above',
    scenario: 'Storm',
    camera: above,
    view: 'free',
    ...daylight,
  },
  {
    name: 'sunset',
    label: 'Gulf at sunset, Sun 3 degrees up in the west',
    scenario: 'Gulf',
    camera: westward,
    view: 'orbit',
    ...daylight,
    sunElevation: 3,
    sunBearing: 270,
  },
  {
    name: 'paused',
    label: 'Gulf, simulation paused',
    scenario: 'Gulf',
    camera: surface,
    view: 'orbit',
    ...daylight,
    paused: true,
  },
  {
    name: 'foam-off',
    label: 'Storm from the surface, foam off',
    scenario: 'Storm',
    camera: surface,
    view: 'orbit',
    ...daylight,
    foam: false,
  },
]

/** What a captured view reports beside its picture. */
export interface ShotResult {
  readonly tick: number | undefined
  /** GPU milliseconds per pass, null without `timestamp-query`. */
  readonly timings: Readonly<Record<string, number>> | null
}

export interface ShotsHook {
  readonly views: readonly ShotView[]
  /** Loads the view's scenario, applies its camera, Sun and toggles, and settles once the sea has run and drawn. */
  show(name: string): Promise<void>
  /** The state the page draws now. */
  read(): ShotResult
}

declare global {
  var luoviShots: ShotsHook | undefined
}

/** What the page lends the hook: its own load, settings and simulation controls. */
export interface ShotsPage {
  /** Loads a showcase entry from tick 0 and settles once the Worker has accepted it. */
  load(scenario: string): Promise<void>
  /** Sets the view's camera, Sun, exposure and toggles. */
  apply(view: ShotView): void
  pause(): void
  /** Settles once this many more frames have been drawn. */
  frames(count: number): Promise<void>
  read(): ShotResult
}

// Frames drawn before a view counts as settled: six seconds at 60 Hz, which runs the sea long enough for its breakers
// to run their course and leave their foam from an empty start, and for the timer queries to land.
const RUN_FRAMES = 360
// Frames drawn after a pause, so the picture is of the frozen state rather than the frame the pause arrived on.
const PAUSED_FRAMES = 30

export const installShotsHook = (page: ShotsPage): (() => void) => {
  globalThis.luoviShots = {
    views: SHOT_VIEWS,
    show: async (name) => {
      const view = SHOT_VIEWS.find((candidate) => candidate.name === name)
      if (view === undefined) throw new Error(`no view named ${name}`)
      await page.load(view.scenario)
      page.apply(view)
      await page.frames(RUN_FRAMES)
      if (view.paused) {
        page.pause()
        await page.frames(PAUSED_FRAMES)
      }
    },
    read: () => page.read(),
  }
  return () => {
    globalThis.luoviShots = undefined
  }
}

/** Counts drawn frames and settles waits on a count; `drawn` is called once per frame the viewer draws. */
export const frameCounter = (): { drawn(): void; after(count: number): Promise<void> } => {
  let drawn = 0
  let waiters: { readonly at: number; readonly resolve: () => void }[] = []
  return {
    drawn: () => {
      drawn += 1
      const due = waiters.filter((waiter) => waiter.at <= drawn)
      waiters = waiters.filter((waiter) => waiter.at > drawn)
      for (const waiter of due) waiter.resolve()
    },
    after: async (count) =>
      new Promise((resolve) => {
        waiters.push({ at: drawn + count, resolve })
      }),
  }
}
