// Every dressed ship's dressing by its id, the name of the directory it is authored in. A ship that is not here is
// drawn as her hull and rig alone. An entry apart from the package's index, so that nothing a simulation package
// imports reaches a dressing (.dependency-cruiser.cjs: dressing-is-render-only).
import type { DressingInput } from '@luovi/core'
import { dressing as hboat } from './ships/hboat/dressing/index.ts'

export const dressings = { hboat } satisfies Readonly<Record<string, DressingInput>>
