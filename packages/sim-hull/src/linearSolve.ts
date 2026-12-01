import { abs } from '@luovi/core/math'

/**
 * Solves the n-by-n system in place by Gaussian elimination with partial pivoting, the matrix row-major, the solution
 * left in rhs: the same operations in the same order on every engine, so every solve the law makes is deterministic.
 */
export const solveInPlace = (matrix: Float64Array, rhs: Float64Array, n: number): void => {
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
