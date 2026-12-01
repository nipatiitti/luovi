import { abs, atan, cos, log, max, min, PI, round, sin, sqrt } from '@luovi/core/math'

// The body-exact water slice of the slice wave method (ADR 0014; model A of w2-slicewaves.md, slice.py's march on the
// archive branch claude/project-thread-mqnuze). A transverse slice of water, fixed in the water, sees the canoe body's
// section appear, swell and shrink as the hull passes at speed U. Its flow is a two-dimensional potential solved with
// boundary elements at every time step on the exact immersed section, with the free surface linearised outside it and
// marched in time; what the slice is left with once the hull has gone is the wave the hull made in it. Every length is
// in the slice's own frame: y outboard from the centreplane, z up from the level waterline, mirrored in the centreplane.
//
// The numerical settings are slice.py's, the ones ADR 0014's evidence for the method was taken at, and none was fitted.
// They are not converged: where a comment gives what a change does, it is to the H-boat's table from Froude 0.25 to 0.60
// (49 stations), and together they move it by 5 to 14% (w2-slicewaves.md, section 6), which is the method's own
// numerical uncertainty beside its error against the tanks.

/**
 * Time steps over the hull's passage. The shortest wave the sum reads from the slice (kL = 150) gets 123 Fn steps a
 * period, 18 at the table's lowest Froude number, well inside the explicit march's limit of pi; 480 steps lower the
 * table by 2 to 5%.
 */
const TIME_STEPS = 240

/**
 * Lengths of the hull, the free surface's finest panel: the shortest wave the sum reads (kL = 150) spans ten panels.
 * Panels of 0.0025 L lower the table by 14% at Froude 0.25, 9% at 0.30 and under 3% from 0.35 up.
 */
const FINEST_PANEL = 0.004

/**
 * Lengths of the hull out to which the free surface keeps its finest panels: the shortest wave read moves out at its
 * group speed 0.5 sqrt(g / k), at most 0.04 / Fn lengths over the hull's whole passage (0.27 at Froude 0.15).
 */
const UNIFORM_REACH = 0.36

/** The finest panels, out to the uniform reach. */
const UNIFORM_PANELS = round(UNIFORM_REACH / FINEST_PANEL)

/**
 * Lengths of the hull to the slice's wall. The longest wave the sum reads (k0) moves out at its group speed U / 2, half
 * a length while the hull passes whatever the speed, far short of the wall and back.
 */
const SURFACE_REACH = 2.6

/** Each panel beyond the uniform part this much longer than the last: the outer panels still hold about twenty to the
 * longest wave read at Froude 0.75. */
const STRETCH = 1.08

/** Lengths of the hull to the slice's flat bottom: deep water to every wave read, tanh(k0 D) > 0.998 at Froude 0.75. */
const TANK_DEPTH = 2

/** Panels on the wall and on the bottom. The potential there is smooth and nearly still, so a few panels close the slice. */
const WALL_PANELS = 10
const BOTTOM_PANELS = 13

/**
 * The fourth-difference smoothing on the uniform part of the free surface per step: it removes grid-scale ripple (the
 * two-panel wave loses 6% a step) and takes under 0.06% a step from the shortest wave read. A quarter of it raises the
 * table by 1 to 4%.
 */
const SMOOTHING = 0.004

/** The five-point smoothing runs on an open uniform stretch of at least this many panels, so it changes three or more. */
const SMOOTHED_FEWEST = 7

/**
 * Panels the water a moving waterline leaves or covers is spread over: the water standing above the calm level where the
 * waterline sweeps is kept, pushed outward as the section widens and spread inward as it narrows, the volume-conserving
 * rule of w2-slicewaves.md (section 5). It is the least converged setting: two panels move the table by -4 to +11%,
 * five by +6 to +12%.
 */
const WATERLINE_SPREAD = 3

/** A waterline closer to the next panel edge than this share of the panel joins the next panel, so no sliver is solved. */
const SLIVER = 0.3

/** Below these shares of the length a section has no breadth or no depth and the slice is open water. */
const NO_BREADTH = 1e-5
const NO_DEPTH = 1e-6

/** A body panel shorter than this share of the length repeats a node and is dropped. */
const NO_PANEL = 1e-9

/** A collocation point this close to a panel's line, relative to the panel, lies on it: the angle terms vanish. */
const ON_LINE = 1e-12

/** The numerical settings, named in the table's source so a table records how it was made. */
export const marchSettings = `${String(TIME_STEPS)} time steps, free surface panels of ${String(FINEST_PANEL)} L to ${String(UNIFORM_REACH)} L growing by ${String(STRETCH)} to ${String(SURFACE_REACH)} L, smoothing ${String(SMOOTHING)}, the waterline's water spread over ${String(WATERLINE_SPREAD)} panels`

/** The canoe body as the slice sees it: sections bow first, each the same count of nodes from the waterline to the keel. */
export interface SliceStack {
  /** m, from the waterline's forward end to its after end. */
  readonly length: number
  /** m aft of the waterline's forward end, rising, one per section. */
  readonly along: Float64Array
  /** Nodes per section. */
  readonly nodes: number
  /** Section-major [y, z] node pairs, m: node 0 on the waterline, the last on the centreplane at the keel. */
  readonly outline: Float64Array
}

/** What the slice is left with: the free surface on its fixed panels when the hull has gone. */
export interface SliceSurface {
  /** m, panel centres. */
  readonly centre: Float64Array
  /** m, elevation. */
  readonly elevation: Float64Array
  /** m^2/s, velocity potential. */
  readonly potential: Float64Array
}

/** The free surface's panel edges for a hull of the given length, m: uniform near the hull, stretching to the wall. */
const surfaceEdges = (length: number): Float64Array => {
  const edges: number[] = []
  for (let k = 0; k <= UNIFORM_PANELS; k += 1) edges.push(k * FINEST_PANEL)
  let panel = FINEST_PANEL
  let last = edges[UNIFORM_PANELS] ?? 0
  while (last < SURFACE_REACH) {
    panel *= STRETCH
    last += panel
    edges.push(last)
  }
  return Float64Array.from(edges, (edge) => edge * length)
}

/** A straight panel from (ay, az) to (by, bz); its normal (t_z, -t_y) points out of the water. */
interface Panel {
  ay: number
  az: number
  by: number
  bz: number
}

/** At a panel's own end u ln r vanishes; below this |u| the square underflows and the logarithm would not. */
const UNDERFLOW = 1e-300

/**
 * Adds to out[0] the integral over a panel of ln r / 2 pi at one point and to out[1] that of its normal derivative,
 * constant strength, exactly.
 */
const addInfluence = (py: number, pz: number, panel: Panel, out: Float64Array): void => {
  const ty0 = panel.by - panel.ay
  const tz0 = panel.bz - panel.az
  const l = sqrt(ty0 * ty0 + tz0 * tz0)
  const ty = ty0 / l
  const tz = tz0 / l
  const ry = py - panel.ay
  const rz = pz - panel.az
  const xi = ry * ty + rz * tz
  const d = ry * tz - rz * ty
  const u1 = -xi
  const u2 = l - xi
  const onLine = abs(d) < ON_LINE * (1 + l)
  const a1 = onLine ? 0 : atan(u1 / d)
  const a2 = onLine ? 0 : atan(u2 / d)
  const d2 = d * d
  const f1 = (abs(u1) < UNDERFLOW ? 0 : 0.5 * u1 * log(u1 * u1 + d2)) - u1
  const f2 = (abs(u2) < UNDERFLOW ? 0 : 0.5 * u2 * log(u2 * u2 + d2)) - u2
  out[0] = (out[0] ?? 0) + (f2 - f1 + d * (a2 - a1)) / (2 * PI)
  out[1] = (out[1] ?? 0) - (a2 - a1) / (2 * PI)
}

/** G and H of a panel at a point and at its mirror in the centreplane, into out: the slice is symmetric about the hull. */
const influence = (py: number, pz: number, panel: Panel, out: Float64Array): void => {
  out[0] = 0
  out[1] = 0
  addInfluence(py, pz, panel, out)
  addInfluence(-py, pz, panel, out)
}

/** Gaussian elimination with partial pivoting in place, the n-by-n matrix row-major: the same operations on every engine. */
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

/** The section's nodes at distance along aft of the waterline's forward end, linear between sections, held at the ends. */
const sectionAt = (stack: SliceStack, along: number, out: Float64Array): void => {
  const { along: s, nodes, outline } = stack
  const last = s.length - 1
  let i = 0
  while (i < last - 1 && (s[i + 1] ?? 0) < along) i += 1
  const s0 = s[i] ?? 0
  const s1 = s[i + 1] ?? s0
  const f = min(1, max(0, s1 > s0 ? (along - s0) / (s1 - s0) : 0))
  for (let k = 0; k < 2 * nodes; k += 1) {
    const v0 = outline[2 * nodes * i + k] ?? 0
    out[k] = v0 + ((outline[2 * nodes * (i + 1) + k] ?? v0) - v0) * f
  }
}

/** The fourth-difference smoothing of values[from, to), from the values before the step (a Jacobi update). */
const smooth = (values: Float64Array, from: number, to: number, scratch: Float64Array): void => {
  for (let k = from; k < to; k += 1) scratch[k] = values[k] ?? 0
  for (let k = from + 2; k < to - 2; k += 1) {
    const fourth =
      (scratch[k - 2] ?? 0) -
      4 * (scratch[k - 1] ?? 0) +
      6 * (scratch[k] ?? 0) -
      4 * (scratch[k + 1] ?? 0) +
      (scratch[k + 2] ?? 0)
    values[k] = (scratch[k] ?? 0) - SMOOTHING * fourth
  }
}

/**
 * Marches one water slice through the passage of the hull at speed (m/s) and returns the free surface it is left with.
 * The slice is a wide deep tank with no flow through its wall and bottom. At each step the potential on the wall, the
 * bottom and the section (whose normal velocity is the section's own motion) and the surface's normal velocity are
 * solved together; the surface then rises by that velocity and its potential follows by the linear free-surface condition.
 */
export const marchSlice = (stack: SliceStack, speed: number, gravity: number): SliceSurface => {
  const { length, nodes } = stack
  const edges = surfaceEdges(length)
  const surfaceCount = edges.length - 1
  const centre = new Float64Array(surfaceCount)
  const width = new Float64Array(surfaceCount)
  for (let k = 0; k < surfaceCount; k += 1) {
    centre[k] = 0.5 * ((edges[k] ?? 0) + (edges[k + 1] ?? 0))
    width[k] = (edges[k + 1] ?? 0) - (edges[k] ?? 0)
  }
  const elevation = new Float64Array(surfaceCount)
  const potential = new Float64Array(surfaceCount)
  const covered = new Uint8Array(surfaceCount)
  const wasCovered = new Uint8Array(surfaceCount)

  // The closure: the wall at the surface's outer edge from the bottom up, then the bottom outward, as slice.py has them.
  const depth = TANK_DEPTH * length
  const wall = edges[surfaceCount] ?? 0
  const closure: Panel[] = []
  for (let k = 0; k < WALL_PANELS; k += 1) {
    closure.push({
      ay: wall,
      az: -depth + (depth * k) / WALL_PANELS,
      by: wall,
      bz: -depth + (depth * (k + 1)) / WALL_PANELS,
    })
  }
  for (let k = 0; k < BOTTOM_PANELS; k += 1) {
    closure.push({ ay: (wall * k) / BOTTOM_PANELS, az: -depth, by: (wall * (k + 1)) / BOTTOM_PANELS, bz: -depth })
  }
  const closureCount = closure.length
  // A free-surface panel runs outward to inward, so its normal points up out of the water.
  const surfacePanel = (k: number, inner: number): Panel => ({ ay: edges[k + 1] ?? 0, az: 0, by: inner, bz: 0 })

  // Influence among the fixed panels (closure and whole surface panels), computed once: only the section's panels and
  // the surface panel the waterline cuts move.
  const fixed: Panel[] = [...closure]
  for (let k = 0; k < surfaceCount; k += 1) fixed.push(surfacePanel(k, edges[k] ?? 0))
  const fixedCount = fixed.length
  const fixedG = new Float64Array(fixedCount * fixedCount)
  const fixedH = new Float64Array(fixedCount * fixedCount)
  const gh = new Float64Array(2)
  for (let i = 0; i < fixedCount; i += 1) {
    const p = fixed[i] ?? { ay: 0, az: 0, by: 0, bz: 0 }
    const py = 0.5 * (p.ay + p.by)
    const pz = 0.5 * (p.az + p.bz)
    for (let j = 0; j < fixedCount; j += 1) {
      influence(py, pz, fixed[j] ?? p, gh)
      fixedG[i * fixedCount + j] = gh[0] ?? 0
      fixedH[i * fixedCount + j] = gh[1] ?? 0
    }
  }

  const largest = closureCount + nodes - 1 + surfaceCount
  const matrix = new Float64Array(largest * largest)
  const rhs = new Float64Array(largest)
  const knownFlux = new Float64Array(largest)
  const panels: Panel[] = []
  const fixedIndex = new Int32Array(largest)
  const before = new Float64Array(2 * nodes)
  const after = new Float64Array(2 * nodes)
  const scratch = new Float64Array(surfaceCount)

  const step = length / speed / TIME_STEPS
  let waterlinePotential = 0
  let previousFirst = -1
  for (let n = 0; n < TIME_STEPS; n += 1) {
    sectionAt(stack, min(n * step * speed, length), before)
    sectionAt(stack, min((n + 1) * step * speed, length), after)
    const breadth0 = 0.5 * ((before[0] ?? 0) + (after[0] ?? 0))
    const draft = -0.5 * ((before[2 * nodes - 1] ?? 0) + (after[2 * nodes - 1] ?? 0))
    const body = breadth0 > NO_BREADTH * length && draft > NO_DEPTH * length
    const breadth = body ? breadth0 : 0

    // The first open surface panel: the one the waterline falls in, unless only a sliver of it is open.
    let first = 0
    while (first < surfaceCount - 1 && (edges[first + 1] ?? 0) <= breadth) first += 1
    if ((edges[first + 1] ?? 0) - breadth < SLIVER * (width[first] ?? 0)) first += 1

    wasCovered.set(covered)
    const from = previousFirst < 0 ? first : previousFirst
    if (from !== first) {
      // The water the waterline swept is kept: its volume spreads over the open panels near the new waterline.
      const lo = min(from, first)
      const hi = min(max(from, first) + WATERLINE_SPREAD, surfaceCount)
      let volume = 0
      let open = 0
      for (let k = lo; k < hi; k += 1) {
        if (wasCovered[k] === 0) volume += (elevation[k] ?? 0) * (width[k] ?? 0)
        if (k >= first) open += width[k] ?? 0
      }
      for (let k = lo; k < hi; k += 1) elevation[k] = k >= first ? volume / open : 0
      // Water the narrowing section uncovers starts with the potential the section's waterline had.
      for (let k = first; k < surfaceCount; k += 1) if (wasCovered[k] === 1) potential[k] = waterlinePotential
    }
    previousFirst = first
    covered.fill(1, 0, first)
    covered.fill(0, first)

    // Panels in solve order: closure, section, open surface; flux known on the first two, potential on the last.
    panels.length = 0
    for (let k = 0; k < closureCount; k += 1) {
      panels.push(closure[k] ?? { ay: 0, az: 0, by: 0, bz: 0 })
      fixedIndex[k] = k
      knownFlux[k] = 0
    }
    if (body) {
      for (let k = 0; k + 1 < nodes; k += 1) {
        const ay = 0.5 * ((before[2 * k] ?? 0) + (after[2 * k] ?? 0))
        const az = 0.5 * ((before[2 * k + 1] ?? 0) + (after[2 * k + 1] ?? 0))
        const by = 0.5 * ((before[2 * k + 2] ?? 0) + (after[2 * k + 2] ?? 0))
        const bz = 0.5 * ((before[2 * k + 3] ?? 0) + (after[2 * k + 3] ?? 0))
        const l = sqrt((by - ay) * (by - ay) + (bz - az) * (bz - az))
        if (l <= NO_PANEL * length) continue
        // The section's normal velocity at the panel: the mean of its two nodes' velocities on the panel's normal.
        const vy =
          ((after[2 * k] ?? 0) - (before[2 * k] ?? 0) + (after[2 * k + 2] ?? 0) - (before[2 * k + 2] ?? 0)) / (2 * step)
        const vz =
          ((after[2 * k + 1] ?? 0) - (before[2 * k + 1] ?? 0) + (after[2 * k + 3] ?? 0) - (before[2 * k + 3] ?? 0)) /
          (2 * step)
        fixedIndex[panels.length] = -1
        knownFlux[panels.length] = (vy * (bz - az) - vz * (by - ay)) / l
        panels.push({ ay, az, by, bz })
      }
    }
    const knownCount = panels.length
    for (let k = first; k < surfaceCount; k += 1) {
      fixedIndex[panels.length] = k === first ? -1 : closureCount + k
      panels.push(k === first ? surfacePanel(k, breadth) : (fixed[closureCount + k] ?? surfacePanel(k, edges[k] ?? 0)))
    }
    const count = panels.length

    // 0.5 phi_i + sum_j H_ij phi_j = sum_j G_ij q_j at every panel's centre, each unknown taken to the left.
    rhs.fill(0, 0, count)
    for (let i = 0; i < count; i += 1) {
      const p = panels[i] ?? { ay: 0, az: 0, by: 0, bz: 0 }
      const py = 0.5 * (p.ay + p.by)
      const pz = 0.5 * (p.az + p.bz)
      const fi = fixedIndex[i] ?? -1
      const row = i * count
      let sum = 0
      for (let j = 0; j < count; j += 1) {
        const fj = fixedIndex[j] ?? -1
        let g: number
        let h: number
        if (fi >= 0 && fj >= 0) {
          g = fixedG[fi * fixedCount + fj] ?? 0
          h = fixedH[fi * fixedCount + fj] ?? 0
        } else {
          influence(py, pz, panels[j] ?? p, gh)
          g = gh[0] ?? 0
          h = gh[1] ?? 0
        }
        if (i === j) h -= 0.5
        if (j < knownCount) {
          matrix[row + j] = h
          sum += g * (knownFlux[j] ?? 0)
        } else {
          matrix[row + j] = -g
          sum -= h * (potential[first + j - knownCount] ?? 0)
        }
      }
      rhs[i] = sum
    }
    solveInPlace(matrix, rhs, count)
    if (body) waterlinePotential = rhs[closureCount] ?? 0

    for (let k = first; k < surfaceCount; k += 1) {
      elevation[k] = (elevation[k] ?? 0) + step * (rhs[knownCount + k - first] ?? 0)
      potential[k] = (potential[k] ?? 0) - step * gravity * (elevation[k] ?? 0)
    }
    const uniformEnd = min(UNIFORM_PANELS, surfaceCount)
    if (uniformEnd - first >= SMOOTHED_FEWEST) {
      smooth(elevation, first, uniformEnd, scratch)
      smooth(potential, first, uniformEnd, scratch)
    }
  }

  // Water still under the section at the end (a transom, or the last step's half section) is released as at a
  // narrowing waterline.
  const coveredCount = covered.reduce((sum, c) => sum + c, 0)
  if (coveredCount > 0) {
    let volume = 0
    let spread = 0
    for (let k = coveredCount; k < min(coveredCount + WATERLINE_SPREAD, surfaceCount); k += 1) {
      volume += (elevation[k] ?? 0) * (width[k] ?? 0)
    }
    for (let k = 0; k < min(coveredCount + WATERLINE_SPREAD, surfaceCount); k += 1) spread += width[k] ?? 0
    for (let k = 0; k < coveredCount; k += 1) potential[k] = waterlinePotential
    for (let k = 0; k < min(coveredCount + WATERLINE_SPREAD, surfaceCount); k += 1) elevation[k] = volume / spread
  }
  return { centre, elevation, potential }
}

/** Share of the surface's outer edge over which its readout tapers to zero, so the wall's cut makes no spurious wave. */
const READOUT_TAPER = 0.25

/**
 * The square of the amplitude the slice is left with in its free mode of wavenumber k (1/m), as a function of k: the
 * cosine transform of its surface, piecewise linear between panel centres and integrated exactly, the elevation its real
 * part and the potential times omega / g its imaginary part. The phase the mode has turned through since the bow
 * reached the slice has no effect on the square.
 */
export const leftWaves = (surface: SliceSurface, gravity: number): ((k: number) => number) => {
  const { centre, elevation, potential } = surface
  const count = centre.length
  const outer = centre[count - 1] ?? 0
  const eta = new Float64Array(count)
  const phi = new Float64Array(count)
  for (let j = 0; j < count; j += 1) {
    const ramp = min(1, max(0, (outer - (centre[j] ?? 0)) / (READOUT_TAPER * outer)))
    const taper = sin(0.5 * PI * ramp)
    eta[j] = (elevation[j] ?? 0) * taper * taper
    phi[j] = (potential[j] ?? 0) * taper * taper
  }
  return (k) => {
    let real = 0
    let imaginary = 0
    let cosine0 = cos(k * (centre[0] ?? 0))
    for (let j = 1; j < count; j += 1) {
      const y = centre[j] ?? 0
      const cosine = cos(k * y)
      const slope = (cosine - cosine0) / (k * k * (y - (centre[j - 1] ?? 0)))
      real += slope * ((eta[j] ?? 0) - (eta[j - 1] ?? 0))
      imaginary += slope * ((phi[j] ?? 0) - (phi[j - 1] ?? 0))
      cosine0 = cosine
    }
    return real * real + (k / gravity) * imaginary * imaginary
  }
}
