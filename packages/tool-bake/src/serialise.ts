import { canonical, type ShipDefinition } from '@luovi/core'

// The files tool-bake writes: a baked module, whose definition is core's canonical text of it (ADR 0009), and the ships
// index.

const HEADER = '// Written by tool-bake (pnpm bake). Do not edit: pnpm bake:check fails on any change to this file.'

/** A baked module: one ship definition, typed against the contract by a type-only import, as data imports core. */
export const bakedModule = (definition: ShipDefinition): string =>
  `${HEADER}\n// The ship authored in ./authored/.\nimport type { ShipDefinition } from '@luovi/core'\n\nexport const ship = ${canonical(definition)} satisfies ShipDefinition\n`

/** The identifier a ship's definition is imported as in the index: its id in camel case. */
const identifier = (id: string): string =>
  id.replace(/[^A-Za-z0-9]+([A-Za-z0-9])/g, (_, next: string) => next.toUpperCase())

/** The ships index, every baked definition by its id, laid out as prettier would. Ids in the order given. */
export const shipsIndex = (ids: readonly string[]): string => {
  const imports = ids.map((id) => `import { ship as ${identifier(id)} } from './${id}/baked.ts'`)
  const entries = ids.map((id) => {
    const name = identifier(id)
    return name === id ? `  ${id},` : `  '${id}': ${name},`
  })
  return [
    HEADER,
    '// Every baked ship by its id, the name of the directory it is authored in.',
    "import type { ShipDefinition } from '@luovi/core'",
    ...imports,
    '',
    'export const ships = {',
    ...entries,
    '} satisfies Readonly<Record<string, ShipDefinition>>',
    '',
  ].join('\n')
}
