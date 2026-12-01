import { abs, atan2, cos, exp, floor, hypot, max, min, PI, round, sin, sqrt, tan } from '@luovi/core/math'
import { hullLaw } from '@luovi/data'
import { HEEL_TANGENT_LIMIT, pitchFromDesign } from './kinematics.ts'
import { SLICE, SLICE_STRIDE, STATION_FLOW_STRIDE } from './layout.ts'
import type { PreparedHull } from './prepared.ts'
import { BODY, SECTION, SECTION_STRIDE } from './types.ts'

// The lateral law (ADR 0014 step 4): the reference model.js water loop, lines 397 to 540, with its switches R1, R2 and
// C2 on, on water slices one station spacing apart. Each slice is water-fixed: it takes up sideways momentum as the
// section it passes grows and lets it go into its wake where the section can no longer hold it; the force on the hull
// is what the slices' momentum changes by, plus their cross-flow drag. Lateral quantities are to port and the yaw rate
// bow to port, the mirror of the reference's starboard; every term is odd in them, so the formulas read the same.

/**
 * The cosine of heel below which a turning blade's horizontal measure is held: a blade lying flat has no horizontal
 * projection to divide by (about 78 degrees, as the reference held it).
 */
const AXIS_COSINE_LIMIT = 0.2

/** The attachment number's logistic is held beyond this exponent, where it is 0 or 1 to double precision. */
const LOGISTIC_LIMIT = 40

/** m: a blade span below the canoe body shorter than this draws no air (the head-of-water rule divides by it). */
const AIRING_SPAN = 1e-3

/** Guards against dividing by a quantity that is zero for a dry section or an unloaded slice. */
const TINY = 1e-9
const TINY_LOADING = 1e-12

const law = {
  sharp: hullLaw.crossFlowDragSharp.value,
  round: hullLaw.crossFlowDragRound.value,
  travel: hullLaw.separationTravelRound.value,
  loadingLength: hullLaw.loadingLength.value,
  maxLoading: hullLaw.maxLoading.value,
  offset: hullLaw.attachmentOffset.value,
  width: hullLaw.attachmentWidth.value,
  lag: hullLaw.attachmentLag.value,
  plate: hullLaw.plateNormalForce.value,
  plateA: hullLaw.plateAngleConstant.value,
  plateB: hullLaw.plateAngleSine.value,
  suction: hullLaw.suctionShare.value,
  aired: hullLaw.airedPlateDrag.value,
  release: hullLaw.pressureRelease.value,
}

/** The share of linear loading a station holds at attachment number x: Kirchhoff's factor ((1 + sqrt x) / 2)^2, falling to 0. */
const heldShare = (x: number): number => {
  const q = 0.5 * (1 + sqrt(x))
  return (q * q - 0.25) / 0.75
}

/**
 * The share of a wake's velocity felt over a receiving section of immersed depth depth, the wake a plate of half span
 * halfSpan (mirrored in the surface) offset sideways by offset: the plate moving broadside at w leaves the water moving
 * at w (1 - Re(zeta / sqrt(zeta^2 + s^2))), zeta = d + i z, and its mean over z from 0 to depth is
 * 1 - Im(sqrt((d + i depth)^2 + s^2)) / depth, exactly. On the plate (no offset, shallower than its span) it is 1.
 */
const washShare = (offset: number, halfSpan: number, depth: number): number => {
  const d = abs(offset)
  if (depth <= TINY) return 1 - d / max(TINY, hypot(d, halfSpan))
  const re = d * d - depth * depth + halfSpan * halfSpan
  const im = 2 * d * depth
  // The principal root: its imaginary part is not negative because im is not.
  return 1 - sqrt(max(0, 0.5 * (hypot(re, im) - re))) / depth
}

/** Value at s (m aft of the first station) of a per-station quantity, linear between stations, held beyond the ends. */
const at = (values: Float64Array, stride: number, field: number, s: number, h: number, n: number): number => {
  const q = min(n - 1, max(0, s / h))
  const i = min(n - 2, floor(q))
  const v0 = values[i * stride + field] ?? 0
  return v0 + ((values[(i + 1) * stride + field] ?? 0) - v0) * (q - i)
}

/** Mean over the slice's own cell (one spacing wide, centred at s) of a quantity given by its running integral. */
const cell = (integral: Float64Array, s: number, h: number, n: number): number =>
  (at(integral, 1, 0, s + 0.5 * h, h, n) - at(integral, 1, 0, s - 0.5 * h, h, n)) / h

/** The canoe body's share of a section of sway added mass sway: its entrained water as a half ellipse of its depth. */
const canoeShareOf = (sway: number, canoeDepth: number): number =>
  sway > TINY ? min(1, (0.5 * PI * canoeDepth * canoeDepth) / sway) : 1

const square = (x: number): number => x * x

/** m^2, station i's canoe body's entrained area: the half ellipse of its depth, no more than the whole section's. */
const canoeAreaOf = (section: Float64Array, i: number): number =>
  min(
    section[i * SECTION_STRIDE + SECTION.swayMass] ?? 0,
    0.5 * PI * square(section[i * SECTION_STRIDE + SECTION.canoeDepth] ?? 0),
  )

/**
 * m/s, the section's own speed across the hull at s through still water, its blade unturned, weighed by the canoe
 * share of the slice's own cell as the slice's normal speed is; release scales the cell's sway added mass as there.
 */
const ownSpeedAt = (hull: PreparedHull, s: number, release: number): number => {
  const { sections, workspace: ws } = hull
  const n = sections.stationCount
  const h = sections.spacing
  const share = canoeShareOf(
    cell(ws.swayIntegral, s, h, n) * release,
    at(ws.section, SECTION_STRIDE, SECTION.canoeDepth, s, h, n),
  )
  return at(ws.ownSpeed, 1, 0, s, h, n) + share * at(ws.ownCamber, 1, 0, s, h, n)
}

// The slices under the hull: the water has travelled `travel` aft since the start, so the slices stand at
// first + k h for k from 0, first being travel modulo the spacing, and the k-th from the bow is water slice k - shift.
const shiftOf = (travel: number, h: number): number => floor(travel / h)
// Never more than the ring holds, so a run whose travel has lost its precision cannot loop without end.
const sliceCount = (first: number, h: number, length: number, slots: number): number =>
  min(slots, floor((length - first) / h) + 1)

/** The slot of the k-th slice from the bow: the water slice's own index, k - shift, wrapped to the ring. */
const slotOf = (k: number, shift: number, slots: number): number => {
  const j = (k - shift) % slots
  return j < 0 ? j + slots : j
}

/** The fill recurrence of the slice law: entrained water grows toward the section's over a fill length, capped by it. */
const fill = (entrained: number, sway: number, travel: number): number => {
  if (sway < entrained) return sway
  const gain = sway > 0 ? 1 - exp(-travel / (law.loadingLength * 2 * sqrt((2 * sway) / PI))) : 0
  return entrained + (sway - entrained) * gain
}

/**
 * The slice law's view of this step's sampled sections: running integrals from the bow of the sway added mass and of
 * the depth (a slice reads their mean over its own cell), the canoe body's camber along the hull, where a fore-and-aft
 * force acts on the canoe body and on the blade, and the entrained water.
 *
 * The entrained water is what moves with the hull when it accelerates sideways: in potential flow a property of the
 * sections present, with no history. A section of a body of finite length carries less than its strip value near
 * either end, where the water escapes round the end; that is the same fill recurrence the slices load up by, marched
 * along the stations from the bow and again from the stern, the smaller of the two kept. A long hull loses only its
 * ends, a short deep fin about half; ahead, astern and at rest alike.
 */
const sliceSections = (hull: PreparedHull, state: Float64Array): void => {
  const { sections, workspace: ws } = hull
  const { section } = ws
  const n = sections.stationCount
  const h = sections.spacing
  const roll = state[BODY.roll] ?? 0
  const tph = tan(min(HEEL_TANGENT_LIMIT, max(-HEEL_TANGENT_LIMIT, roll)))
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  const r = state[BODY.yawRate] ?? 0
  const p = state[BODY.rollRate] ?? 0
  const q = state[BODY.pitchRate] ?? 0
  // The section's own vertical speed square to the hull's axis, without the sea's: the water it hands its momentum
  // back to is still water, and the sea's own changes along the hull are the loading law's.
  const heave = (state[BODY.w] ?? 0) + u * sin(pitchFromDesign(hull, state))
  let sway = 0
  let depth = 0
  let canoe = 0
  let fromBow = 0
  let fromStern = 0
  for (let i = 0; i < n; i += 1) {
    fromBow = fill(fromBow, section[i * SECTION_STRIDE + SECTION.swayMass] ?? 0, h)
    ws.entrained[i] = fromBow
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    fromStern = fill(fromStern, section[i * SECTION_STRIDE + SECTION.swayMass] ?? 0, h)
    ws.entrained[i] = min(ws.entrained[i] ?? 0, fromStern)
  }
  let entrained = 0
  for (let i = 0; i < n; i += 1) {
    const s = i * SECTION_STRIDE
    const swayHere = section[s + SECTION.swayMass] ?? 0
    const depthHere = section[s + SECTION.depth] ?? 0
    if (i > 0) {
      const p = s - SECTION_STRIDE
      sway += 0.5 * (swayHere + (section[p + SECTION.swayMass] ?? 0)) * h
      depth += 0.5 * (depthHere + (section[p + SECTION.depth] ?? 0)) * h
      canoe += 0.5 * (canoeAreaOf(section, i) + canoeAreaOf(section, i - 1)) * h
      entrained += 0.5 * ((ws.entrained[i] ?? 0) + (ws.entrained[i - 1] ?? 0)) * h
    }
    ws.swayIntegral[i] = sway
    ws.depthIntegral[i] = depth
    ws.canoeIntegral[i] = canoe
    ws.entrainedIntegral[i] = entrained
    const before = max(0, i - 1)
    const after = min(n - 1, i + 1)
    const ahead = section[before * SECTION_STRIDE + SECTION.canoeCentroidY] ?? 0
    const behind = section[after * SECTION_STRIDE + SECTION.canoeCentroidY] ?? 0
    ws.camber[i] = after > before ? (behind - ahead) / ((after - before) * h) : 0
    // The same parts the slice's normal speed is made of, split so that a slice weighs them by its own canoe share.
    const dx = ws.dx[i] ?? 0
    const lean = (heave - q * dx) * tph
    ws.ownSpeed[i] = v + r * dx - p * (ws.lever[i] ?? 0) + lean
    ws.ownCamber[i] = u * (ws.camber[i] ?? 0) - lean
    ws.canoeY[i] = (ws.dy[i] ?? 0) + (section[s + SECTION.canoeCentroidY] ?? 0)
    // The blade hangs from the datum point down the heeled centreplane, so at the force's height it is out to the high side.
    ws.bladeY[i] = (ws.dy[i] ?? 0) - (section[s + SECTION.swayMassZ] ?? 0) * tph
  }
}

/**
 * Station ci's attachment number and its blade's airing, each lagged toward its target over chord transits of water
 * travel and written back to the state. ratio is the loading the slice ending there carries over what the section can
 * hold. The travel is the water's past the section in any direction, along it (ut) and across it (wrel): a section
 * only pushed sideways has water passing it too and lets go in its own time, where counting the along component alone
 * held it attached at exactly zero speed ahead and let it go at the least speed. Returns the attachment number read
 * between station centres at s1, where the slice ends this step.
 */
const updateStationFlow = (
  hull: PreparedHull,
  state: Float64Array,
  ci: number,
  s1: number,
  ratio: number,
  ut: number,
  wrel: number,
  loadingLength: number,
  dt: number,
  gravity: number,
): number => {
  const { sections, layout, workspace: ws } = hull
  const { section } = ws
  const n = sections.stationCount
  const h = sections.spacing
  const flow = layout.stationFlow
  const fa0 = state[flow + STATION_FLOW_STRIDE * ci + 1] ?? 0
  let attachTarget = 1 / (1 + exp(min(LOGISTIC_LIMIT, max(-LOGISTIC_LIMIT, (ratio - law.offset) / law.width))))
  // Where the suction a station carries exceeds the head of water over its blade, the surface is drawn down to the
  // blade; once let go, air fills the separated face and attachment returns only on the span air cannot reach.
  const cover = max(0, at(section, SECTION_STRIDE, SECTION.canoeDepth, s1, h, n))
  const bladeSpan = at(section, SECTION_STRIDE, SECTION.depth, s1, h, n) - cover
  const head = (law.suction * ratio * law.maxLoading * ut * ut) / (2 * gravity)
  const airTarget = bladeSpan > AIRING_SPAN ? min(1, max(0, (head - cover) / bladeSpan)) : 0
  const lagGain = 1 - exp((-hypot(ut, wrel) * dt) / (law.lag * max(loadingLength, h)))
  const air = fa0 + (airTarget - fa0) * lagGain
  state[flow + STATION_FLOW_STRIDE * ci + 1] = air
  const attached = state[flow + STATION_FLOW_STRIDE * ci] ?? 1
  if (attached < attachTarget) attachTarget = min(attachTarget, max(attached, 1 - air))
  state[flow + STATION_FLOW_STRIDE * ci] = attached + (attachTarget - attached) * lagGain
  // Read between station centres, so a slice passing from a let-go station to an attached one takes up its load
  // over the cell.
  const qa = min(n - 1, max(0, s1 / h))
  const ia = min(n - 2, floor(qa))
  const xa0 = state[flow + STATION_FLOW_STRIDE * ia] ?? 1
  return xa0 + ((state[flow + STATION_FLOW_STRIDE * (ia + 1)] ?? 1) - xa0) * (qa - ia)
}

/**
 * How far the separation of a section's cross-flow has grown, from nothing to whole (the impulsive-start curve): for a
 * round section over drafts of sideways travel through the water, at once for a sharp edge. The travel, m, is the
 * slice's, measured against the draft of the section it is at now. Counted in the drafts of each moment instead, a
 * slice passing a hull's fine bow, where the draft is nearly nothing, ran up most of a draft's travel there and reached
 * midships with its separation grown at any leeway.
 */
const separationGrown = (crossTravel: number, depth: number, sharpness: number): number => {
  const growth = law.travel * (1 - sharpness) * depth
  return growth > TINY ? 1 - exp(-crossTravel / growth) : 1
}

/**
 * The slice's cross-flow drag per unit length over density: attached, the separated wake of a section, grown as far
 * as grown says; let go, a plate's at no more than the section's own cross-flow coefficient. air is the station's aired
 * share of its blade span, share the attachment's held share of the linear loading.
 */
const crossFlowDrag = (
  wrel: number,
  ut: number,
  depth: number,
  sharpness: number,
  grown: number,
  share: number,
  air: number,
): number => {
  if (depth <= TINY) return 0
  const cd = law.round + (law.sharp - law.round) * sharpness
  // On the aired share of the span the separated lee face is at ambient pressure, not at wake suction.
  const aired = 1 - air * (1 - law.aired / law.sharp)
  const attachedDrag = 0.5 * cd * aired * grown * depth * abs(wrel) * wrel
  // Let go: Hoerner's plate law in velocity components, zero at rest. A fin is the three-dimensional plate; a round
  // section separates round its bilge and keeps its own lower drag, so a canoe body lying beam-on is not a plate.
  const speed = hypot(wrel, ut) + TINY
  const separated = min(law.plate, cd)
  const plate = separated + (law.aired - separated) * air
  const plateDrag = (0.5 * plate * grown * depth * speed * wrel) / (law.plateA + (law.plateB * abs(wrel)) / speed)
  return share * attachedDrag + (1 - share) * plateDrag
}

/**
 * Forces of the water slices on the hull this step, at the body's present velocities, and everything the solve needs:
 * the entrained water's mass matrix, the impulse of a blade being turned, and per slot the levers the solved
 * accelerations are given back to the slices with. Updates every slice's water state but its reversible momentum,
 * which applySliceImpulses adds once the step's accelerations are known. The turning blade is at previousRudder at the
 * step's start and at rudder at its end, rad.
 */
export const lateralForces = (
  hull: PreparedHull,
  state: Float64Array,
  previousRudder: number,
  rudder: number,
  dt: number,
  density: number,
  gravity: number,
): void => {
  sliceSections(hull, state)
  const { sections, layout, workspace: ws } = hull
  const { section, sums } = ws
  const n = sections.stationCount
  const h = sections.spacing
  const u = state[BODY.u] ?? 0
  const v = state[BODY.v] ?? 0
  const r = state[BODY.yawRate] ?? 0
  const p = state[BODY.rollRate] ?? 0
  const roll = state[BODY.roll] ?? 0
  // The blade turns about its heeled stock: its turning rate and u sin(angle) are blade-normal speeds, taken into the
  // horizontal measure by 1 / cos(heel).
  const axis = max(cos(roll), AXIS_COSINE_LIMIT)
  const tph = tan(min(HEEL_TANGENT_LIMIT, max(-HEEL_TANGENT_LIMIT, roll)))
  const turnRate = (rudder - previousRudder) / dt / axis
  const tOld = tan(previousRudder)
  const tNew = tan(rudder)
  const move = u * dt
  const distance = abs(move)
  const flow = layout.stationFlow
  const travel = state[layout.waterTravel] ?? 0
  const shift = shiftOf(travel, h)
  const first = travel - shift * h
  const count = sliceCount(first, h, hull.length, layout.sliceSlots)

  for (let k = 0; k < count; k += 1) {
    const slot = slotOf(k, shift, layout.sliceSlots)
    const o = layout.slices + slot * SLICE_STRIDE
    const s0 = first + k * h
    const s1 = s0 + move
    const sm = 0.5 * (s0 + s1)
    const ci = min(n - 1, max(0, round(s1 / h)))
    const fa0 = state[flow + STATION_FLOW_STRIDE * ci + 1] ?? 0
    // Where air has been drawn down the blade the surface is no wall: the entrained water falls to the release value.
    const release = 1 - (1 - law.release) * fa0
    const a0 = cell(ws.swayIntegral, s0, h, n) * release
    const a1 = cell(ws.swayIntegral, s1, h, n) * release
    const canoe0 = cell(ws.canoeIntegral, s0, h, n) * release
    const canoe1 = cell(ws.canoeIntegral, s1, h, n) * release
    const entrained = cell(ws.entrainedIntegral, s1, h, n) * release
    const depth = cell(ws.depthIntegral, sm, h, n)
    const sharpness = cell(hull.sharpnessIntegral, sm, h, n)
    // The slice's loading is relaxed toward the section it is under at the end of the step, so that is where its force
    // acts and where its sideways speed is read: with the lever taken at the middle of the step the yaw moment of a
    // steady tow moved by 5 percent between a tick and a sixteenth of one, half a step's travel times the side force.
    // The turned share is that same section's, read where its area is. Read half a step ahead, it put the blade's angle
    // on another section's water across a blade's leading and trailing edges, where the share changes by a tenth in two
    // centimetres: a steady turn's side force was 4 percent low and its turning moment 78 N m off at a tick against a
    // sixteenth of one.
    const turning = cell(hull.turningIntegral, s1, h, n)
    const arm = at(ws.dx, 1, 0, s1, h, n)
    const height = at(ws.lever, 1, 0, sm, h, n)
    const rollLever = -height

    // The canoe body's share of the section (its entrained water as a half ellipse of its depth) is pushed sideways
    // where its immersed centroid moves across as the slice passes along a heeled hull.
    const canoeDepth = at(section, SECTION_STRIDE, SECTION.canoeDepth, sm, h, n)
    const canoeShare = canoeShareOf(a1, canoeDepth)
    const slope = at(ws.camber, 1, 0, sm, h, n) * canoeShare
    const camber = u * slope
    const sO = turning * tOld
    const cO = 1 / sqrt(1 + sO * sO)
    const snO = sO * cO
    const side = v + r * arm - p * height - at(ws.orbitalSide, 1, 0, sm, h, n)
    // A heeled blade's normal leans over, so it also meets the water's vertical motion relative to the section.
    const heeled = at(ws.rise, 1, 0, sm, h, n) * tph * (1 - canoeShare)
    const hingeLever = turning > 0 ? at(hull.turningIntegral, 1, 0, s1, h, n) : 0
    // The section's speed through still water normal to its surface, and along it.
    const wNormal = (u * snO) / axis + (side + camber + heeled) * cO + turnRate * hingeLever
    const ut = u * cO - side * snO

    let hingeRun = state[o + SLICE.hingeRun] ?? 0
    let hingeLoading = state[o + SLICE.hingeLoading] ?? 0
    let linear = state[o + SLICE.linear] ?? 0
    let held = state[o + SLICE.held] ?? 0
    let wake = state[o + SLICE.wake] ?? 0
    let wakeArea = state[o + SLICE.wakeArea] ?? 0
    let wakeOffset = state[o + SLICE.wakeOffset] ?? 0
    let loadingLength = state[o + SLICE.loadingLength] ?? 0
    const peakArea = max(state[o + SLICE.peakArea] ?? 0, a0)

    if (wakeArea > 0) wakeOffset += side * dt
    const wakeSpan = sqrt((2 * wakeArea) / PI)
    // The wake stays where the water is while the hull drifts sideways, so the section meets it offset.
    const near = wakeArea > 0 ? washShare(wakeOffset, wakeSpan, depth) : 0
    const wash = wakeArea > 0 ? near * (wake / wakeArea) * min(1, a1 > 0 ? wakeArea / a1 : 1) : 0
    const wrel = wNormal - wash
    const target = a1 * wrel
    const span = sqrt((2 * a1) / PI)
    loadingLength = (a1 > a0 && a1 > 0 ? loadingLength * (a0 / a1) : loadingLength) + distance
    // The loading limit goes with the blade's true depth: under air the same loading is a larger coefficient.
    const limitSpan = span / sqrt(release)
    const capacity = 0.5 * abs(ut) * law.maxLoading * limitSpan * loadingLength
    // The turned part is a foil of its own that starts at the hinge: its share-weighted run and the loading the slice
    // carried when it reached the hinge.
    if (turning > 0) hingeRun += distance * turning
    else {
      hingeRun = 0
      hingeLoading = linear
    }

    // The loading the slice carries over what the section can hold, the turned part's counted from the hinge.
    let ratio = abs(linear) / max(capacity, TINY)
    if (hingeRun > 0) {
      const added = linear * hingeLoading >= 0 ? max(0, abs(linear) - abs(hingeLoading)) : abs(linear)
      const run = max(hingeRun / turning, 0.5 * h)
      ratio = max(ratio, added / max(0.5 * abs(ut) * law.maxLoading * limitSpan * run, TINY))
    }
    const attachment = updateStationFlow(hull, state, ci, s1, ratio, ut, wrel, loadingLength, dt, gravity)
    const air = state[flow + STATION_FLOW_STRIDE * ci + 1] ?? 0
    const share = heldShare(attachment)
    const crossTravel = (state[o + SLICE.crossTravel] ?? 0) + abs(wrel) * dt
    state[o + SLICE.crossTravel] = crossTravel
    const grown = separationGrown(crossTravel, depth, sharpness)

    const before = held
    // Where the section's own sideways speed changes along the hull (a heeled hull's centreline curving out and back,
    // a yawing hull's speed changing sign), the water it entrains follows the change and hands its momentum back while
    // the flow stays attached, as it follows the body's accelerations; only what is left is filled or shed. The blade's
    // angle is held at the slice's: where the blade turns, it loads up as a foil of its own from the hinge.
    const handBack = entrained * cO * (ownSpeedAt(hull, s1, release) - ownSpeedAt(hull, s0, release))
    linear += handBack
    held += handBack * share
    let shed = 0
    // What the unloading sheds, a section shrinking or a wake taking over as the slice moves along: the only shedding
    // whose energy is charged to surge.
    let travelShed = 0
    // Set where the station lets go: the wake is then the larger of its own and the section's, shed here and now.
    let letGo = false
    const loading = target * linear >= 0 && abs(target) >= abs(linear)
    if (!loading) {
      const base = target * linear > 0 ? target : 0
      const newHeld = abs(base * share) < abs(held) ? base * share : held
      // What a section lets go is shed into the wake only as far as it can leave it behind. A sharp edge leaves all of
      // it. A closed round body in potential flow takes back at its after end what it gave at its fore end and has no
      // net side force (Letcher 1966, eq. 12-11), and a bare canoe body's side force grows much faster than its leeway
      // as its bilge separates (Geldermans 2018, fig. 4.5): it sheds the share its separation has grown to, or its own
      // sharpness if more, and hands the rest back to the hull as the reversible hand-back above does. Across a keel's
      // after edge both parts fall within one step, so what is let go is split by how much each part's entrained area
      // fell: the blade's sheds in full and the canoe body's by its own sharpness and its own separation. What is let go
      // beyond the held momentum of the area lost is the wake taking over the slice's load: that is shed in full.
      const bladeFall = max(0, a0 - canoe0 - (a1 - canoe1))
      const canoeFall = max(0, canoe0 - canoe1)
      const canoeSharpness = cell(hull.canoeSharpnessIntegral, s0, h, n)
      const canoeShed = canoeSharpness + (1 - canoeSharpness) * grown
      const fall = bladeFall + canoeFall
      const released = held - newHeld
      const areaShare =
        fall > 0 && abs(released) > TINY_LOADING ? min(1, (abs(held) * fall) / (max(a0, TINY) * abs(released))) : 0
      const kept = areaShare > 0 ? (areaShare * canoeFall * (1 - canoeShed)) / fall : 0
      shed = released * (1 - kept)
      travelShed = shed
      linear = base
      held = newHeld
      letGo = shed !== 0
    }
    const gain = span > 0 ? 1 - exp(-distance / (law.loadingLength * 2 * span)) : 0
    if (target * linear >= 0 && abs(target) > abs(linear)) {
      linear += (target - linear) * gain
      const newHeld = linear * share
      if (abs(newHeld) < abs(held)) {
        shed += held - newHeld
        letGo = true
      }
      held = newHeld
    } else if (loading && abs(linear * share) < abs(held)) {
      // Holding steady and the station has let go: tested once, after the slice has loaded up (c2).
      shed += held - linear * share
      held = linear * share
      letGo = true
    }
    // The wake is as large as the water the slice has been moving: the largest section it has passed, not the section
    // it is under at the moment it first lets go. Across a keel's after edge the section falls away within one station,
    // and the moment the falling target crosses the slice's loading there moves with the step, which made the wake
    // smaller and the wash on the rudder stronger as the step shrank (0.73 of the leeway removed at a tick, 0.80 at a
    // sixteenth of one).
    if (letGo && peakArea > wakeArea) {
      wakeArea = peakArea
      wakeOffset = 0
    }
    const washMid = wakeArea > 0 ? (wake + 0.5 * shed) / wakeArea : 0
    wake += shed

    const drag = crossFlowDrag(wrel, ut, depth, sharpness, grown, share, air)
    const dPconv = held - before + shed
    const fNormal = -density * h * (dPconv / dt + drag)
    // Suction along the chord, fading as the loading saturates; and the wake's energy is paid for.
    const suctionShare = abs(linear) > TINY_LOADING ? min(1, abs(held / linear)) : 1
    // Both are powers turned into a force along the surface by the tangent of a flow angle, each angle's own: the
    // section's speed across the water for the suction, the wake's for its energy. Each tangent is regularised to the
    // sine times cosine c ut / (ut^2 + c^2), the same at sailing leeway and at most a half, so each force is at most half
    // its own impulse rate whatever the speed and the step, and nothing when the water only crosses the section, which
    // has then no leading edge to suck on and pays its wake from the sideways motion. What a station drops when it lets
    // go is not charged here: it pays through its lost suction and the plate force along the track, and charging it
    // once, in one step, would make a force that grows as the step shrinks. TINY only guards the divisions.
    const suctionAngle = (wNormal * ut) / (ut * ut + wNormal * wNormal + TINY)
    const wakeAngle = (washMid * ut) / (ut * ut + washMid * washMid + TINY)
    const suction = (density * h * (suctionShare * suctionShare * suctionAngle * dPconv - wakeAngle * travelShed)) / dt
    let fy = fNormal * cO - suction * snO * axis
    let fx = (fNormal * snO) / axis + suction * cO
    // The heeled canoe body's cross-flow u d(yc)/dx is a slope like the rudder's: its normal force has a component along
    // the hull and its suction one across it, so still water does no work on a hull towed straight.
    fy -= suction * slope
    fx += fNormal * slope
    // Fore-and-aft forces act where the section is: the canoe body's share at its immersed centroid on the low side,
    // the blade's out to the high side.
    const forceY = canoeShare * at(ws.canoeY, 1, 0, sm, h, n) + (1 - canoeShare) * at(ws.bladeY, 1, 0, sm, h, n)
    sums.side += fy
    sums.yaw += fy * arm - forceY * fx
    sums.roll += fy * rollLever
    sums.surge += fx
    // The vertical component of the blade's normal force, so that the vertical motion its cross-flow takes in does no
    // work the force does not pay for.
    const lift = (1 - canoeShare) * fNormal * cO * tph
    sums.bladeHeave += lift
    sums.bladePitch -= lift * arm
    sums.rudderSide += fy * turning
    sums.hullSide += fy * (1 - turning)
    sums.hinge += (fNormal * hingeLever) / axis
    if (turning > 0.5) {
      const weight = a1 + TINY
      sums.rudderAirWeight += weight * air
      sums.rudderFlow += weight * atan2(wrel, abs(ut))
      sums.rudderAttachment += weight * attachment
      sums.rudderWeight += weight
    }

    // Entrained water follows changes in time at once: the mass matrix, in the normal direction's lateral part.
    const g = density * h * entrained
    const gl = g * cO * cO
    sums.m11 += gl
    sums.m12 += gl * arm
    sums.m13 += gl * rollLever
    sums.m22 += gl * arm * arm
    sums.m23 += gl * arm * rollLever
    sums.m33 += gl * rollLever * rollLever
    sums.sideImpulse += gl * side
    let impulse = 0
    if (turning > 0 && tNew !== tOld) {
      // The blade being turned pushes water at once.
      const sN = turning * tNew
      const cN = 1 / sqrt(1 + sN * sN)
      const dw = (u * sN * cN) / axis + (side + camber + heeled) * cN + turnRate * hingeLever - wNormal
      sums.b1 -= g * dw * cN
      sums.b2 -= g * dw * cN * arm
      sums.b3 -= g * dw * cN * rollLever
      impulse = entrained * dw
    }
    ws.sliceArm[slot] = arm
    ws.sliceRoll[slot] = rollLever
    ws.sliceCos[slot] = cO
    ws.sliceHeld[slot] = share
    ws.sliceImpulse[slot] = impulse
    ws.sliceEntrained[slot] = entrained

    state[o + SLICE.hingeRun] = hingeRun
    state[o + SLICE.hingeLoading] = hingeLoading
    state[o + SLICE.linear] = linear
    state[o + SLICE.held] = held
    state[o + SLICE.wake] = wake
    state[o + SLICE.wakeArea] = wakeArea
    state[o + SLICE.wakeOffset] = wakeOffset
    state[o + SLICE.loadingLength] = loadingLength
    state[o + SLICE.peakArea] = max(peakArea, a1)
  }
}

/**
 * Gives the slices under a hull at its start the sideways momentum of their entrained water at the start's motion
 * relative to the sea, as the impulse that brought the body to that motion from rest would have. A start moving
 * sideways with the water unloaded would hold its sections attached for as long as no water passes along them, which
 * at zero speed ahead is for ever. Reads the kinematics the start has sampled; rudder is the turning blade's angle, rad.
 */
export const startSlices = (hull: PreparedHull, state: Float64Array, rudder: number): void => {
  sliceSections(hull, state)
  const { sections, layout, workspace: ws } = hull
  const n = sections.stationCount
  const h = sections.spacing
  const v = state[BODY.v] ?? 0
  const r = state[BODY.yawRate] ?? 0
  const p = state[BODY.rollRate] ?? 0
  const blade = tan(rudder)
  const travel = state[layout.waterTravel] ?? 0
  const shift = shiftOf(travel, h)
  const first = travel - shift * h
  const count = sliceCount(first, h, hull.length, layout.sliceSlots)
  for (let k = 0; k < count; k += 1) {
    const o = layout.slices + slotOf(k, shift, layout.sliceSlots) * SLICE_STRIDE
    const s = first + k * h
    const turned = cell(hull.turningIntegral, s, h, n) * blade
    const side = v + r * at(ws.dx, 1, 0, s, h, n) - p * at(ws.lever, 1, 0, s, h, n) - at(ws.orbitalSide, 1, 0, s, h, n)
    const momentum = (cell(ws.entrainedIntegral, s, h, n) * side) / sqrt(1 + turned * turned)
    state[o + SLICE.linear] = momentum
    state[o + SLICE.held] = momentum
  }
}

/**
 * Gives each slice the momentum the solved accelerations put into its entrained water, held as far as its station is
 * attached; with zero accelerations (a captive step) only a turned blade's push remains.
 */
export const applySliceImpulses = (
  hull: PreparedHull,
  state: Float64Array,
  dv: number,
  dr: number,
  dp: number,
): void => {
  const { layout, sections, workspace: ws } = hull
  const h = sections.spacing
  const travel = state[layout.waterTravel] ?? 0
  const shift = shiftOf(travel, h)
  const count = sliceCount(travel - shift * h, h, hull.length, layout.sliceSlots)
  for (let k = 0; k < count; k += 1) {
    const slot = slotOf(k, shift, layout.sliceSlots)
    const o = layout.slices + slot * SLICE_STRIDE
    const lateral = dv + dr * (ws.sliceArm[slot] ?? 0) + dp * (ws.sliceRoll[slot] ?? 0)
    const dP = (ws.sliceEntrained[slot] ?? 0) * (ws.sliceCos[slot] ?? 0) * lateral + (ws.sliceImpulse[slot] ?? 0)
    state[o + SLICE.linear] = (state[o + SLICE.linear] ?? 0) + dP
    state[o + SLICE.held] = (state[o + SLICE.held] ?? 0) + dP * (ws.sliceHeld[slot] ?? 0)
  }
}

/**
 * Moves the water along the hull by move (m, aft positive). Slices are water-fixed and evenly spaced; one that has
 * left the hull frees its slot, and one that has come under it starts from still water in whichever slot its index
 * names. The slices present before and after are the same water, so nothing else changes.
 */
export const advanceWater = (hull: PreparedHull, state: Float64Array, move: number): void => {
  const { layout, sections } = hull
  const h = sections.spacing
  const travel = state[layout.waterTravel] ?? 0
  const shiftBefore = shiftOf(travel, h)
  const countBefore = sliceCount(travel - shiftBefore * h, h, hull.length, layout.sliceSlots)
  const shift = shiftOf(travel + move, h)
  const count = sliceCount(travel + move - shift * h, h, hull.length, layout.sliceSlots)
  state[layout.waterTravel] = travel + move
  for (let k = 0; k < count; k += 1) {
    // The same water slice was the (k - shift + shiftBefore)-th from the bow before the move.
    const before = k - shift + shiftBefore
    if (before >= 0 && before < countBefore) continue
    const o = layout.slices + slotOf(k, shift, layout.sliceSlots) * SLICE_STRIDE
    state.fill(0, o, o + SLICE_STRIDE)
  }
}
