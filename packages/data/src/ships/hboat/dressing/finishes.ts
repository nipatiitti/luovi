import type { DressingInput } from '@luovi/core'

// The H-boat's finishes: what each named surface of the dressing looks like. No plan, rule or guide gives a shade for
// any of them, so every colour is drawn by eye and is judged on the first rendered pictures; what a source does give
// (a species of wood, a pattern, a tint's existence) is cited. A colour is linear albedo, red, green and blue; roughness
// is 0 for a mirror and 1 for chalk; lengths are metres.

export const finishes: DressingInput['finishes'] = {
  gelcoatWhite: {
    // The topsides the renderer draws, so that deck and hull read as one boat.
    colour: [0.8, 0.8, 0.78],
    roughness: 0.25,
    src: { '*': 'Estimate: by eye. hwiki (Kannen huolto) implies a white deck; the shade is that of the topsides' },
  },
  nonSkid: {
    colour: [0.58, 0.6, 0.6],
    roughness: 0.8,
    pattern: { kind: 'diamond', pitch: 0.008, height: 0.0007 },
    src: { 'pattern.kind': 'A.2.1, drawn as a diamond hatch on deck and sole', '*': 'Estimate: by eye' },
  },
  teakOiled: {
    colour: [0.32, 0.18, 0.09],
    roughness: 0.6,
    grain: { colour: [0.2, 0.1, 0.05], width: 0.02 },
    src: { '*': 'Estimate: by eye. A.2.1 and A.3.4 print teak for the lids and the companionway' },
  },
  teakSolid: {
    // A part cut from one piece shows the streaks of its own grain, finer and nearer in shade than the strips the
    // locker lids are glued up from.
    colour: [0.3, 0.165, 0.08],
    roughness: 0.6,
    grain: { colour: [0.23, 0.12, 0.057], width: 0.003 },
    src: { '*': 'Estimate: by eye. A.3.4 prints teak for the companionway and draws each part in one piece' },
  },
  mahogany: {
    colour: [0.2, 0.07, 0.03],
    roughness: 0.3,
    // The streaks of a plywood's face veneer: it has no planks.
    grain: { colour: [0.145, 0.05, 0.022], width: 0.005 },
    src: { '*': 'Estimate: by eye. hwiki (Puuosien hoito) gives mahogany plywood for the washboards' },
  },
  ashVarnished: {
    colour: [0.5, 0.33, 0.17],
    roughness: 0.2,
    grain: { colour: [0.37, 0.23, 0.11], width: 0.003 },
    src: { '*': 'Estimate: by eye. CR2022 3.4.6 leaves the tiller free' },
  },
  acrylicTinted: {
    colour: [0.05, 0.055, 0.06],
    roughness: 0.05,
    transmission: { tint: [0.5, 0.55, 0.6], share: 0.25 },
    src: { '*': 'Estimate: by eye. A.2.1 prints the acrylic and no tint' },
  },
  cabinDark: {
    // What stands behind a pane and a washboard while the interior is not drawn: near black, and dull so that no
    // highlight gives away that the wall is 50 mm behind the opening.
    colour: [0.015, 0.014, 0.012],
    roughness: 1,
    src: { '*': 'Estimate: by eye, an unlit cabin seen from the deck' },
  },
  sealantBlack: {
    colour: [0.02, 0.02, 0.02],
    roughness: 0.7,
    src: { '*': 'Estimate: by eye' },
  },
  webbingBlack: {
    colour: [0.03, 0.03, 0.03],
    roughness: 0.9,
    src: { '*': 'Estimate: by eye' },
  },
  gripBlack: {
    colour: [0.03, 0.03, 0.03],
    roughness: 0.6,
    src: { '*': 'Estimate: by eye' },
  },
  markPaint: {
    colour: [0.02, 0.02, 0.02],
    roughness: 0.5,
    src: { '*': 'Estimate: black. A.2.1 and CR2022 3.5.2.3 ask for a contrasting colour' },
  },
  stainless: {
    colour: [0.6, 0.6, 0.6],
    roughness: 0.2,
    metal: true,
    src: { '*': 'Estimate: by eye' },
  },
  carbon: {
    colour: [0.03, 0.03, 0.03],
    roughness: 0.3,
    src: { '*': 'Estimate: by eye. The maker calls the extension carbon' },
  },
  anodisedBlack: {
    colour: [0.03, 0.03, 0.035],
    roughness: 0.4,
    metal: true,
    src: { '*': 'Estimate: by eye' },
  },
  compositeBlack: {
    colour: [0.03, 0.03, 0.03],
    roughness: 0.5,
    src: { '*': 'Estimate: by eye' },
  },
  spar: {
    // The anodised spars the renderer draws, for what is of one piece with them.
    colour: [0.45, 0.46, 0.48],
    roughness: 0.4,
    metal: true,
    src: { '*': 'Estimate: by eye' },
  },
  lensRed: {
    colour: [0.45, 0.02, 0.015],
    roughness: 0.1,
    src: { '*': 'Estimate: by eye, a port light by day' },
  },
  lensGreen: {
    colour: [0.01, 0.25, 0.09],
    roughness: 0.1,
    src: { '*': 'Estimate: by eye, a starboard light by day' },
  },
}
