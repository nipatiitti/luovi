import { abs, PI, sqrt } from '@luovi/core/math'

// The vortex lattice of the sail flow (ADR 0015): one horseshoe per strip of cloth, its bound vortex on the strip's
// quarter chord and its two legs trailing downwind for ever, mirrored in the plane of the deck so that no air crosses it. These are the Biot-Savart integrals of those pieces and the dense solve that ties the strips together.

const FOUR_PI = 4 * PI

/**
 * Adds to out[o..o+2] the velocity at p of a straight vortex of unit circulation from a to b (Katz and Plotkin, Low
 * Speed Aerodynamics, eq. 10.115). `core` is a length, m: inside it the singular line is smoothed, so a point on the
 * vortex reads zero instead of infinity.
 */
const addSegment = (
  out: Float64Array,
  o: number,
  scale: number,
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  core: number,
): void => {
  const r1x = px - ax
  const r1y = py - ay
  const r1z = pz - az
  const r2x = px - bx
  const r2y = py - by
  const r2z = pz - bz
  const n1 = sqrt(r1x * r1x + r1y * r1y + r1z * r1z)
  const n2 = sqrt(r2x * r2x + r2y * r2y + r2z * r2z)
  const dot = r1x * r2x + r1y * r2y + r1z * r2z
  const core2 = core * core
  const k = (scale * (n1 + n2)) / (FOUR_PI * (n1 * n2 * (n1 * n2 + dot) + core2 * core2))
  out[o] = (out[o] ?? 0) + k * (r1y * r2z - r1z * r2y)
  out[o + 1] = (out[o + 1] ?? 0) + k * (r1z * r2x - r1x * r2z)
  out[o + 2] = (out[o + 2] ?? 0) + k * (r1x * r2y - r1y * r2x)
}

/** Adds the velocity at p of a vortex of unit circulation that starts at a and runs for ever along the unit vector d */
const addRay = (
  out: Float64Array,
  o: number,
  scale: number,
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
  core: number,
): void => {
  const rx = px - ax
  const ry = py - ay
  const rz = pz - az
  const n = sqrt(rx * rx + ry * ry + rz * rz)
  const along = rx * dx + ry * dy + rz * dz
  const k = scale / (FOUR_PI * (n * (n - along) + core * core))
  out[o] = (out[o] ?? 0) + k * (dy * rz - dz * ry)
  out[o + 1] = (out[o + 1] ?? 0) + k * (dz * rx - dx * rz)
  out[o + 2] = (out[o + 2] ?? 0) + k * (dx * ry - dy * rx)
}

/**
 * One strip's horseshoe: the bound vortex from q0 to q1 and the unit direction its legs trail along. Twelve numbers per
 * strip in `shoes`: q0, q1, the leg direction, then the core length and two unused slots.
 */
export const HORSESHOE_STRIDE = 12

const addHorseshoeOnce = (
  out: Float64Array,
  o: number,
  scale: number,
  px: number,
  py: number,
  pz: number,
  shoes: Float64Array,
  j: number,
): void => {
  const s = j * HORSESHOE_STRIDE
  const ax = shoes[s] ?? 0
  const ay = shoes[s + 1] ?? 0
  const az = shoes[s + 2] ?? 0
  const bx = shoes[s + 3] ?? 0
  const by = shoes[s + 4] ?? 0
  const bz = shoes[s + 5] ?? 0
  const dx = shoes[s + 6] ?? 0
  const dy = shoes[s + 7] ?? 0
  const dz = shoes[s + 8] ?? 0
  const core = shoes[s + 9] ?? 0
  addSegment(out, o, scale, px, py, pz, ax, ay, az, bx, by, bz, core)
  // The line comes in from far downwind to q0, crosses to q1 and leaves again: the leg at q0 runs against d.
  addRay(out, o, scale, px, py, pz, bx, by, bz, dx, dy, dz, core)
  addRay(out, o, -scale, px, py, pz, ax, ay, az, dx, dy, dz, core)
}

/**
 * Adds to out[o..o+2] the velocity at p, per unit of circulation, of horseshoe j and of its image under the plane
 * n . x = d, given as `plane` = [nx, ny, nz, d] with n a unit vector. The image's field at p is the mirror of the
 * horseshoe's own field at the mirrored point, which makes the two together carry no flow through the plane.
 */
export const addHorseshoe = (
  out: Float64Array,
  o: number,
  scale: number,
  px: number,
  py: number,
  pz: number,
  shoes: Float64Array,
  j: number,
  plane: Float64Array,
): void => {
  const nx = plane[0] ?? 0
  const ny = plane[1] ?? 0
  const nz = plane[2] ?? 0
  const off = 2 * (nx * px + ny * py + nz * pz - (plane[3] ?? 0))
  addHorseshoeOnce(out, o, scale, px, py, pz, shoes, j)
  const ownX = out[o] ?? 0
  const ownY = out[o + 1] ?? 0
  const ownZ = out[o + 2] ?? 0
  out[o] = 0
  out[o + 1] = 0
  out[o + 2] = 0
  addHorseshoeOnce(out, o, scale, px - off * nx, py - off * ny, pz - off * nz, shoes, j)
  const ix = out[o] ?? 0
  const iy = out[o + 1] ?? 0
  const iz = out[o + 2] ?? 0
  // The image's field keeps its part along the plane and turns its part through the plane around.
  const through = 2 * (ix * nx + iy * ny + iz * nz)
  out[o] = ownX + ix - through * nx
  out[o + 1] = ownY + iy - through * ny
  out[o + 2] = ownZ + iz - through * nz
}

/**
 * Factors the n by n matrix in place (row major) into L and U with partial pivoting, the row order in `pivot`. Returns
 * false when a pivot is zero, which a flow matrix never has because every row keeps a share of its own diagonal.
 */
export const luFactor = (matrix: Float64Array, n: number, pivot: Int32Array): boolean => {
  for (let i = 0; i < n; i += 1) pivot[i] = i
  for (let col = 0; col < n; col += 1) {
    let best = col
    let bestSize = abs(matrix[col * n + col] ?? 0)
    for (let row = col + 1; row < n; row += 1) {
      const size = abs(matrix[row * n + col] ?? 0)
      if (size > bestSize) {
        best = row
        bestSize = size
      }
    }
    if (!(bestSize > 0)) return false
    if (best !== col) {
      for (let k = 0; k < n; k += 1) {
        const held = matrix[col * n + k] ?? 0
        matrix[col * n + k] = matrix[best * n + k] ?? 0
        matrix[best * n + k] = held
      }
      const heldRow = pivot[col] ?? 0
      pivot[col] = pivot[best] ?? 0
      pivot[best] = heldRow
    }
    const diagonal = matrix[col * n + col] ?? 0
    for (let row = col + 1; row < n; row += 1) {
      const factor = (matrix[row * n + col] ?? 0) / diagonal
      matrix[row * n + col] = factor
      if (factor !== 0) {
        for (let k = col + 1; k < n; k += 1) {
          matrix[row * n + k] = (matrix[row * n + k] ?? 0) - factor * (matrix[col * n + k] ?? 0)
        }
      }
    }
  }
  return true
}

/** Solves the factored system for `rhs` into `out`; `rhs` is left as it was. */
export const luSolve = (
  matrix: Float64Array,
  n: number,
  pivot: Int32Array,
  rhs: Float64Array,
  out: Float64Array,
): void => {
  for (let i = 0; i < n; i += 1) {
    let sum = rhs[pivot[i] ?? 0] ?? 0
    for (let k = 0; k < i; k += 1) sum -= (matrix[i * n + k] ?? 0) * (out[k] ?? 0)
    out[i] = sum
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = out[i] ?? 0
    for (let k = i + 1; k < n; k += 1) sum -= (matrix[i * n + k] ?? 0) * (out[k] ?? 0)
    out[i] = sum / (matrix[i * n + i] ?? 1)
  }
}
