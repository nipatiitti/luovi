import type { CitedValue } from '@luovi/core'

// What the Folkboat's class figures give beyond her lines, for benchmarks to form coefficients on and to log. Her
// lines are a reference model's estimate with no overhangs, so her length overall and her displacement are not figures
// the lofted hull can reproduce and are not bake checks.

export interface FolkboatReference {
  /** m, the length Froude numbers and coefficients are formed on: her lines span exactly this. */
  readonly waterlineLength: CitedValue
  /** m. */
  readonly lengthOverall: CitedValue
  /** m, the keel's lowest point below the waterline. */
  readonly draft: CitedValue
  /** kg, the boat without crew. */
  readonly displacement: CitedValue
}

export const folkboatReference: FolkboatReference = {
  waterlineLength: { value: 6.03, src: 'GOB: waterline length 19.78 ft' },
  lengthOverall: { value: 7.85, src: 'GOB: length overall 25.75 ft' },
  draft: { value: 1.21, src: 'GOB: draft 3.97 ft' },
  displacement: { value: 2150, src: 'GOB: displacement 4740 lb' },
}
