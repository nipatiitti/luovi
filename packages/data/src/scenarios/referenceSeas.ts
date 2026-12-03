import type { ScenarioInput } from '@luovi/core'
import { archipelago } from './reference-seas/archipelago.ts'
import { gulf } from './reference-seas/gulf.ts'
import { sailingDay } from './reference-seas/sailingDay.ts'
import { storm } from './reference-seas/storm.ts'

// The four measured Baltic reference seas (ADR 0005, 2026-11-15 amendment): the one copy the ocean benchmarks gate and
// the scenario tool opens on.

export type ReferenceSea = 'archipelago' | 'sailingDay' | 'gulf' | 'storm'

/** Shortest waves first. */
export const referenceSeas: Readonly<Record<ReferenceSea, ScenarioInput>> = { archipelago, sailingDay, gulf, storm }
