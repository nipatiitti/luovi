import { exp, floor, log, max, min, PI, pow, sin, sqrt } from '@luovi/core/math'

// The radiated-wave memory of a section moving vertically (ADR 0014; reference model.js fitRadiation, result note
// v2-radiation.md). The classical two-dimensional heave radiation damping of a section of waterline breadth B and mean
// draft Tm, b(w) = rho g^2 Abar^2 / w^3 with Abar = 2 sin(min(k B / 2, pi / 2)) exp(-k Tm) and k = w^2 / g, is written
// without dimensions as b = rho sqrt(g) B^1.5 2^-1.5 bh(Om; tau), Om = w sqrt(B / 2g), tau = Tm / B,
// bh = 4 sin^2(min(Om^2, pi / 2)) exp(-4 tau Om^2) / Om^3. For each tau on a grid it is fitted once by a sum of passive
// blocks K(s) = kap s / (s^2 + a s + Om0^2), a spring, a damper and a mass in series, whose real part is never negative:
// K(0) = 0 (a steady flow feels no radiation force) and K(inf) = 0 (the impact-limit added mass stays whole in the
// momentum term). No frequency is supplied anywhere; the fit is the same for every boat.

/** Blocks per section: two reach the fit errors of v2-radiation.md (8 to 16% rms over the band); one leaves 30%. */
export const MEMORY_BLOCKS = 2

/** Mean draft over breadth at the grid's ends: from a flat plate on the surface to a section twice as deep as wide. */
const TAU_LOW = 0.004
const TAU_HIGH = 2
const TAU_COUNT = 25
/**
 * Rows the grid position is held below the last row by, so the row interpolated from always has a row after it in the
 * table: a section at or past TAU_HIGH is read a thousandth of a row short of the end, far inside the fit's own error.
 */
const LAST_ROW_MARGIN = 1.001

/** The band the fit matches, in Om: 0.04 to 4 covers the waves that radiate from any section, 100 points. */
const OMEGA_STEP = 0.04
const OMEGA_COUNT = 100

/** Nelder-Mead settings: the first simplex's edge in log parameters, the iteration cap and the relative stopping spread. */
const SIMPLEX_EDGE = 0.3
const SIMPLEX_ITERATIONS = 4000
const SIMPLEX_SPREAD = 1e-12
const SIMPLEX_RESTARTS = 3

/** Starting bands of block centre frequencies, in Om: several starts spread over the band; the best fit is kept. */
const START_BANDS: readonly (readonly [number, number])[] = [
  [0.3, 1.2],
  [0.5, 1.6],
  [0.2, 0.9],
  [0.7, 2.2],
]

/** A block's starting stiffness and damping as multiples of its centre frequency. */
const START_STIFFNESS = 1.5
const START_DAMPING = 0.9

/** The fitted blocks: per tau row, per block, log of (kap, a, Om0) without dimensions. */
export interface RadiationFit {
  readonly blocks: number
  readonly tauLow: number
  readonly tauHigh: number
  readonly rows: number
  readonly logTauLow: number
  readonly logTauStep: number
  readonly table: Float64Array
}

const radiationTarget = (om: number, tau: number): number => {
  const s = sin(min(om * om, PI / 2))
  return (4 * s * s * exp(-4 * tau * om * om)) / (om * om * om)
}

const blocksDamping = (p: readonly number[], blocks: number, om: number): number => {
  let b = 0
  for (let j = 0; j < blocks; j += 1) {
    const kap = exp(p[3 * j] ?? 0)
    const a = exp(p[3 * j + 1] ?? 0)
    const o2 = exp(2 * (p[3 * j + 2] ?? 0))
    const d = o2 - om * om
    b += (kap * a * om * om) / (d * d + a * a * om * om)
  }
  return b
}

/** Nelder-Mead from x0, as the reference: reflection, expansion, inside and outside contraction, shrink. */
const nelderMead = (cost: (x: readonly number[]) => number, x0: readonly number[]): number[] => {
  const n = x0.length
  let simplex: number[][] = [[...x0]]
  for (let i = 0; i < n; i += 1) {
    const y = [...x0]
    y[i] = (y[i] ?? 0) + SIMPLEX_EDGE
    simplex.push(y)
  }
  let costs = simplex.map(cost)
  const at = (k: number): number[] => simplex[k] ?? []
  for (let it = 0; it < SIMPLEX_ITERATIONS; it += 1) {
    const order = costs.map((_, i) => i).sort((a, b) => (costs[a] ?? 0) - (costs[b] ?? 0))
    simplex = order.map((i) => at(i))
    costs = order.map((i) => costs[i] ?? 0)
    const best = costs[0] ?? 0
    const worst = costs[n] ?? 0
    if (worst - best < SIMPLEX_SPREAD * (1e-9 + best)) break
    const centre = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i += 1) for (let k = 0; k < n; k += 1) centre[k] = (centre[k] ?? 0) + (at(i)[k] ?? 0) / n
    const along = (t: number): number[] => centre.map((c, k) => c + t * ((at(n)[k] ?? 0) - c))
    const reflected = along(-1)
    const fr = cost(reflected)
    if (fr < best) {
      const expanded = along(-2)
      const fe = cost(expanded)
      simplex[n] = fe < fr ? expanded : reflected
      costs[n] = fe < fr ? fe : fr
    } else if (fr < (costs[n - 1] ?? 0)) {
      simplex[n] = reflected
      costs[n] = fr
    } else {
      const contracted = along(fr < worst ? -0.5 : 0.5)
      const fc = cost(contracted)
      if (fc < min(fr, worst)) {
        simplex[n] = contracted
        costs[n] = fc
      } else {
        const first = at(0)
        for (let i = 1; i <= n; i += 1) {
          simplex[i] = at(i).map((v, k) => (first[k] ?? 0) + 0.5 * (v - (first[k] ?? 0)))
          costs[i] = cost(at(i))
        }
      }
    }
  }
  return at(0)
}

/** Fits the memory blocks over the tau grid. Deterministic; a few hundred milliseconds. */
export const fitRadiation = (blocks: number = MEMORY_BLOCKS): RadiationFit => {
  const taus = Array.from({ length: TAU_COUNT }, (_, i) => TAU_LOW * pow(TAU_HIGH / TAU_LOW, i / (TAU_COUNT - 1)))
  const omegas = Array.from({ length: OMEGA_COUNT }, (_, i) => OMEGA_STEP * (i + 1))
  const table = new Float64Array(TAU_COUNT * 3 * blocks)
  let previous: number[] | null = null
  taus.forEach((tau, row) => {
    const target = omegas.map((om) => radiationTarget(om, tau))
    const norm = target.reduce((s, v) => s + v * v, 0)
    const cost = (q: readonly number[]): number => {
      let e = 0
      omegas.forEach((om, i) => {
        const d = blocksDamping(q, blocks, om) - (target[i] ?? 0)
        e += d * d
      })
      return e / norm
    }
    // The previous tau's answer first, so neighbouring rows land on the same branch of the fit.
    const starts: number[][] = previous === null ? [] : [previous]
    for (const [lo, hi] of START_BANDS) {
      const q: number[] = []
      for (let j = 0; j < blocks; j += 1) {
        const o = blocks > 1 ? lo * pow(hi / lo, j / (blocks - 1)) : sqrt(lo * hi)
        q.push(log(START_STIFFNESS * o), log(START_DAMPING * o), log(o))
      }
      starts.push(q)
    }
    let best = Infinity
    let chosen: number[] = starts[0] ?? []
    for (const start of starts) {
      let q = start
      for (let r = 0; r < SIMPLEX_RESTARTS; r += 1) q = nelderMead(cost, q)
      const c = cost(q)
      if (c < best) {
        best = c
        chosen = q
      }
    }
    // Blocks in order of centre frequency, so that interpolating between rows is smooth.
    const ordered = Array.from({ length: blocks }, (_, j) => chosen.slice(3 * j, 3 * j + 3)).sort(
      (x, y) => (x[2] ?? 0) - (y[2] ?? 0),
    )
    previous = ordered.flat()
    table.set(previous, row * 3 * blocks)
  })
  return {
    blocks,
    tauLow: TAU_LOW,
    tauHigh: TAU_HIGH,
    rows: TAU_COUNT,
    logTauLow: log(TAU_LOW),
    logTauStep: log((taus[1] ?? TAU_HIGH) / TAU_LOW),
    table,
  }
}

/**
 * One station's blocks for this step, scaled to its section: writes each block's stiffness (folded with the strip's
 * length, so its square root times the block's first state is a force in N), damping and frequency (1/s) into out at
 * offset, three per block. breadth and meanDraft are the immersed section's, length the strip's.
 */
export const blockParameters = (
  fit: RadiationFit,
  breadth: number,
  meanDraft: number,
  length: number,
  density: number,
  gravity: number,
  out: Float64Array,
  offset: number,
): void => {
  // tau = Tm / B as the fit is made; the reference read its rows at Tm in metres instead (see verticalForces).
  const tau = min(fit.tauHigh, max(fit.tauLow, meanDraft / breadth))
  const ft = min(fit.rows - LAST_ROW_MARGIN, max(0, (log(tau) - fit.logTauLow) / fit.logTauStep))
  const row = floor(ft)
  const fr = ft - row
  const timeScale = sqrt(breadth / (2 * gravity))
  // rho sqrt(g) B^1.5 2^-1.5 per unit length, over the time scale that turns Om back into a frequency.
  const scale = (density * sqrt(gravity) * breadth * sqrt(breadth) * length) / (2 * sqrt(2) * timeScale)
  const stride = 3 * fit.blocks
  const a0 = row * stride
  const { table } = fit
  for (let k = 0; k < stride; k += 1) {
    const v0 = table[a0 + k] ?? 0
    const v = exp(v0 + fr * ((table[a0 + stride + k] ?? 0) - v0))
    out[offset + k] = k % 3 === 0 ? scale * v : v / timeScale
  }
}
