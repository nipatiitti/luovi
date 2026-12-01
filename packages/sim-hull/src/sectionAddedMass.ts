import { abs, atan2, log, max, PI, round, sqrt } from '@luovi/core/math'

// The two-dimensional added masses of an immersed section, from one boundary-element solve of the immersed shape
// mirrored in the water surface (the double body in unbounded fluid). Moving sideways the double body is symmetric
// about the surface, which is then a rigid wall; moving vertically it is antisymmetric, which puts the surface at
// constant pressure. The immersed half owns half of the double body's added mass in either case. Using the mirror as an
// image leaves one unknown per immersed panel. Constant panels with the potential as unknown (the direct method of the
// reference section.mjs): 0.5 phi_i + (1/2 pi) sum_j phi_j H_ij = (1/2 pi) sum_j q_j G_ij, q the normal velocity, G and
// H the panel integrals of ln r and of its normal derivative. Per unit water density throughout.

/**
 * Panels the immersed outline is cut into. Against 256 panels a half circle, a box and a fin under a canoe body come
 * within 1% at this count and a plate, whose edge is the hardest case, within 2%; the solve's cost grows with its cube
 * and sets the time a boat takes to prepare.
 */
const PANELS = 48

/** A vertex where the outline turns by more than 30 degrees keeps its node: a blade's tip and root are corners. */
const CORNER_COSINE = sqrt(3) / 2

/** m, edges shorter than this are dropped: an outline may repeat a point (the keel of a mirrored half outline). */
const SHORTEST_EDGE = 1e-9

/** What the solve gives for one immersed shape. */
export interface SectionAddedMass {
  /** m^2, sideways added mass over density, the surface a rigid wall. */
  readonly sway: number
  /** m, the height above the solve's datum at which the sideways added mass acts. */
  readonly swayZ: number
  /** m^2, vertical added mass over density, the surface at constant pressure. */
  readonly heave: number
}

/** Nothing immersed: no added mass, its height at the surface, where the first water a section meets acts. */
export const dryAddedMass = (level: number): SectionAddedMass => ({ sway: 0, swayZ: level, heave: 0 })

// Gaussian elimination with partial pivoting, in place: the same operations in the same order on every engine.
const solveInPlace = (matrix: Float64Array, rhs: Float64Array, n: number): void => {
  for (let c = 0; c < n; c += 1) {
    const rowC = c * n
    let pivot = c
    let best = abs(matrix[rowC + c] ?? 0)
    for (let r = c + 1; r < n; r += 1) {
      const v = abs(matrix[r * n + c] ?? 0)
      if (v > best) {
        best = v
        pivot = r
      }
    }
    if (pivot !== c) {
      const rowP = pivot * n
      for (let k = c; k < n; k += 1) {
        const t = matrix[rowC + k] ?? 0
        matrix[rowC + k] = matrix[rowP + k] ?? 0
        matrix[rowP + k] = t
      }
      const t = rhs[c] ?? 0
      rhs[c] = rhs[pivot] ?? 0
      rhs[pivot] = t
    }
    const d = matrix[rowC + c] ?? 0
    const bc = rhs[c] ?? 0
    for (let r = c + 1; r < n; r += 1) {
      const rowR = r * n
      const f = (matrix[rowR + c] ?? 0) / d
      if (f === 0) continue
      for (let k = c + 1; k < n; k += 1) matrix[rowR + k] = (matrix[rowR + k] ?? 0) - f * (matrix[rowC + k] ?? 0)
      rhs[r] = (rhs[r] ?? 0) - f * bc
    }
  }
  for (let r = n - 1; r >= 0; r -= 1) {
    const rowR = r * n
    let s = rhs[r] ?? 0
    for (let k = r + 1; k < n; k += 1) s -= (matrix[rowR + k] ?? 0) * (rhs[k] ?? 0)
    rhs[r] = s / (matrix[rowR + r] ?? 1)
  }
}

/**
 * Cuts one run of outline points (z up from the surface, along their arc length) into panels of about the target
 * length by arc length between its corners, appending nodes and panel starts. The count follows PANELS and not the
 * number of points the outline happens to have, and a corner (a blade's tip, its root) stays a node.
 */
const panelRun = (
  y: readonly number[],
  z: readonly number[],
  along: readonly number[],
  target: number,
  nodeY: number[],
  nodeZ: number[],
  start: number[],
): void => {
  const points = y.length
  // A run that does not reach below the surface lies along it: its double body has no thickness and it carries nothing.
  let deepest = 0
  for (const zk of z) deepest = max(deepest, -zk)
  if (points < 2 || deepest <= 0) return
  nodeY.push(y[0] ?? 0)
  nodeZ.push(z[0] ?? 0)
  let from = 0
  for (let k = 1; k < points; k += 1) {
    if (k < points - 1) {
      const inY = (y[k] ?? 0) - (y[k - 1] ?? 0)
      const inZ = (z[k] ?? 0) - (z[k - 1] ?? 0)
      const outY = (y[k + 1] ?? 0) - (y[k] ?? 0)
      const outZ = (z[k + 1] ?? 0) - (z[k] ?? 0)
      const turnCosine = (inY * outY + inZ * outZ) / sqrt((inY * inY + inZ * inZ) * (outY * outY + outZ * outZ))
      if (turnCosine >= CORNER_COSINE) continue
    }
    const s0 = along[from] ?? 0
    const arc = (along[k] ?? 0) - s0
    // A run with no corner is cut into two panels at least: as one it would be a chord from surface to surface, lying
    // on its own image, where the solve has no answer (a sliver shallower than a panel beside a deep chain).
    const fewest = from === 0 && k === points - 1 ? 2 : 1
    const pieces = max(fewest, round(arc / target))
    let segment = from
    for (let m = 1; m <= pieces; m += 1) {
      const s = s0 + (arc * m) / pieces
      while (segment < k - 1 && (along[segment + 1] ?? 0) < s) segment += 1
      const a0 = along[segment] ?? 0
      const f = m === pieces ? 1 : (s - a0) / ((along[segment + 1] ?? 0) - a0)
      start.push(nodeY.length - 1)
      nodeY.push((y[segment] ?? 0) + ((y[segment + 1] ?? 0) - (y[segment] ?? 0)) * f)
      nodeZ.push((z[segment] ?? 0) + ((z[segment + 1] ?? 0) - (z[segment] ?? 0)) * f)
    }
    from = k
  }
}

/**
 * Added masses of the immersed outline. Each chain is a run of [y, z] points under the surface z = level, in the order
 * of a counter-clockwise section outline (so the body lies to the left of the direction of travel); a chain that is a
 * whole submerged outline repeats its first point at its end. swayZ is in the frame of the points.
 */
export const sectionAddedMass = (chains: readonly Float64Array[], level: number): SectionAddedMass => {
  let length = 0
  for (const chain of chains) {
    for (let k = 2; k + 1 < chain.length; k += 2) {
      const dy = (chain[k] ?? 0) - (chain[k - 2] ?? 0)
      const dz = (chain[k + 1] ?? 0) - (chain[k - 1] ?? 0)
      length += sqrt(dy * dy + dz * dz)
    }
  }
  if (length <= SHORTEST_EDGE) return dryAddedMass(level)
  const target = length / PANELS

  // Nodes, with z measured up from the surface; panel p runs from node start[p] to node start[p] + 1. A chain is split
  // where an edge lies on the surface (a deck awash): that face is inside the double body, which is the immersed shape
  // and its mirror joined there, so it is no boundary; and a panel on its own image has no solution. A point within
  // SHORTEST_EDGE of the surface is on it: a table level meant at a deck lands a rounding error off it.
  const nodeY: number[] = []
  const nodeZ: number[] = []
  const start: number[] = []
  for (const chain of chains) {
    let y: number[] = []
    let z: number[] = []
    let along: number[] = []
    for (let k = 0; k + 1 < chain.length; k += 2) {
      const yk = chain[k] ?? 0
      const below = (chain[k + 1] ?? 0) - level
      const zk = below > -SHORTEST_EDGE ? 0 : below
      const last = y.length - 1
      const step =
        last < 0
          ? 0
          : sqrt((yk - (y[last] ?? 0)) * (yk - (y[last] ?? 0)) + (zk - (z[last] ?? 0)) * (zk - (z[last] ?? 0)))
      if (last >= 0 && step <= SHORTEST_EDGE) continue
      if (last >= 0 && zk === 0 && z[last] === 0) {
        panelRun(y, z, along, target, nodeY, nodeZ, start)
        y = []
        z = []
        along = []
      }
      const first = y.length === 0
      y.push(yk)
      z.push(zk)
      along.push(first ? 0 : (along[last] ?? 0) + step)
    }
    panelRun(y, z, along, target, nodeY, nodeZ, start)
  }
  const n = start.length
  if (n === 0) return dryAddedMass(level)

  const panelLength = new Float64Array(n)
  const ty = new Float64Array(n)
  const tz = new Float64Array(n)
  const midY = new Float64Array(n)
  const midZ = new Float64Array(n)
  for (let p = 0; p < n; p += 1) {
    const a = start[p] ?? 0
    const dy = (nodeY[a + 1] ?? 0) - (nodeY[a] ?? 0)
    const dz = (nodeZ[a + 1] ?? 0) - (nodeZ[a] ?? 0)
    const l = sqrt(dy * dy + dz * dz)
    panelLength[p] = l
    ty[p] = dy / l
    tz[p] = dz / l
    midY[p] = (nodeY[a] ?? 0) + 0.5 * dy
    midZ[p] = (nodeZ[a] ?? 0) + 0.5 * dz
  }

  const nodes = nodeY.length
  const logReal = new Float64Array(nodes)
  const logImage = new Float64Array(nodes)
  const sway = new Float64Array(n * n)
  const heave = new Float64Array(n * n)
  const swayRhs = new Float64Array(n)
  const heaveRhs = new Float64Array(n)
  const inv2pi = 1 / (2 * PI)

  for (let i = 0; i < n; i += 1) {
    const py = midY[i] ?? 0
    const pz = midZ[i] ?? 0
    for (let k = 0; k < nodes; k += 1) {
      const dy = (nodeY[k] ?? 0) - py
      const dz = (nodeZ[k] ?? 0) - pz
      const dzImage = -(nodeZ[k] ?? 0) - pz
      logReal[k] = 0.5 * log(dy * dy + dz * dz)
      logImage[k] = 0.5 * log(dy * dy + dzImage * dzImage)
    }
    let swaySum = 0
    let heaveSum = 0
    for (let j = 0; j < n; j += 1) {
      const a = start[j] ?? 0
      const l = panelLength[j] ?? 0
      const tyj = ty[j] ?? 0
      const tzj = tz[j] ?? 0
      // Outward normal of a counter-clockwise outline: the tangent turned clockwise.
      const ny = tzj
      const nz = -tyj
      const ay = (nodeY[a] ?? 0) - py
      const az = (nodeZ[a] ?? 0) - pz
      const by = (nodeY[a + 1] ?? 0) - py
      const bz = (nodeZ[a + 1] ?? 0) - pz

      let g: number
      let h: number
      if (i === j) {
        // The principal value: the panel subtends no angle at its own midpoint, and the 0.5 jump is on the diagonal.
        g = l * (log(0.5 * l) - 1)
        h = 0
      } else {
        h = atan2(ay * bz - az * by, ay * by + az * bz)
        const u1 = ay * tyj + az * tzj
        const u2 = by * tyj + bz * tzj
        const eta = -(ay * ny + az * nz)
        g = u2 * (logReal[a + 1] ?? 0) - u1 * (logReal[a] ?? 0) - l - eta * h
      }

      // The image panel runs from the mirror of b to the mirror of a, so the doubled outline stays counter-clockwise;
      // its tangent is (-ty, tz) and its outward normal (tz, ty).
      const sy = by
      const sz = -(nodeZ[a + 1] ?? 0) - pz
      const ey = ay
      const ez = -(nodeZ[a] ?? 0) - pz
      const hImage = atan2(sy * ez - sz * ey, sy * ey + sz * ez)
      const u1Image = -sy * tyj + sz * tzj
      const u2Image = -ey * tyj + ez * tzj
      const etaImage = -(sy * tzj + sz * tyj)
      const gImage = u2Image * (logImage[a] ?? 0) - u1Image * (logImage[a + 1] ?? 0) - l - etaImage * hImage

      const diagonal = i === j ? 0.5 : 0
      sway[i * n + j] = diagonal + inv2pi * (h + hImage)
      heave[i * n + j] = diagonal + inv2pi * (h - hImage)
      swaySum += (g + gImage) * ny
      heaveSum += (g - gImage) * nz
    }
    swayRhs[i] = inv2pi * swaySum
    heaveRhs[i] = inv2pi * heaveSum
  }

  solveInPlace(sway, swayRhs, n)
  solveInPlace(heave, heaveRhs, n)

  let swayMass = 0
  let heaveMass = 0
  let rollMoment = 0
  for (let p = 0; p < n; p += 1) {
    const l = panelLength[p] ?? 0
    const ny = tz[p] ?? 0
    const nz = -(ty[p] ?? 0)
    const phiSway = swayRhs[p] ?? 0
    swayMass -= phiSway * ny * l
    heaveMass -= (heaveRhs[p] ?? 0) * nz * l
    rollMoment -= phiSway * ((midY[p] ?? 0) * nz - (midZ[p] ?? 0) * ny) * l
  }
  // A sideways force at height z has the roll moment -z times itself about the surface point, so the roll moment over
  // the sway added mass is the height at which it acts (the vertical force sway brings on a heeled shape included).
  const swayZ = swayMass > 0 ? level - rollMoment / swayMass : level
  return { sway: max(0, swayMass), swayZ, heave: max(0, heaveMass) }
}
