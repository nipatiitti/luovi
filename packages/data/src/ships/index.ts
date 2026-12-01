// Written by tool-bake (pnpm bake). Do not edit: pnpm bake:check fails on any change to this file.
// Every baked ship by its id, the name of the directory it is authored in.
import type { ShipDefinition } from '@luovi/core'
import { ship as delftSysser20 } from './delft-sysser-20/baked.ts'
import { ship as delftSysser33 } from './delft-sysser-33/baked.ts'
import { ship as delftSysser6 } from './delft-sysser-6/baked.ts'
import { ship as folkboat } from './folkboat/baked.ts'
import { ship as hboat } from './hboat/baked.ts'

export const ships = {
  'delft-sysser-20': delftSysser20,
  'delft-sysser-33': delftSysser33,
  'delft-sysser-6': delftSysser6,
  folkboat,
  hboat,
} satisfies Readonly<Record<string, ShipDefinition>>
