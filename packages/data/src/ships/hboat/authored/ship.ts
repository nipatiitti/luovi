import type { AuthoredShip } from '@luovi/core'
import { controls } from './controls.ts'
import { checks, hull } from './hull.ts'
import { loadConditions } from './loads.ts'
import { massItems } from './mass.ts'
import { rig } from './rig.ts'
import { sources } from './sources.ts'
import { tunings } from './tunings.ts'

// The H-boat's authored source, the entry every ship directory has: tool-bake reads `ship` from here.

export const ship: AuthoredShip = { sources, hull, rig, massItems, loadConditions, tunings, controls, checks }
