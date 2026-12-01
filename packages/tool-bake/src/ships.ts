import { access, readdir, readFile } from 'node:fs/promises'

// Where the bake finds ships and writes them (ADR 0009): a ship is a directory under packages/data/src/ships with an
// authored source, authored/ship.ts, and the bake writes baked.ts beside it and the ships index above them. Node only,
// no other package: reindex.ts runs this from source before anything is compiled.

const SHIPS = new URL('../../data/src/ships/', import.meta.url)
export const INDEX = new URL('index.ts', SHIPS)

export const authoredUrl = (id: string): URL => new URL(`${id}/authored/ship.ts`, SHIPS)
export const bakedUrl = (id: string): URL => new URL(`${id}/baked.ts`, SHIPS)

const exists = async (url: URL): Promise<boolean> => {
  try {
    await access(url)
    return true
  } catch {
    return false
  }
}

/** A file's text, or null when there is none. */
export const current = async (url: URL): Promise<string | null> => {
  try {
    return await readFile(url, 'utf8')
  } catch {
    return null
  }
}

/** The ids of the ship directories that hold the file `url` names for an id, sorted by code unit. */
const idsWith = async (url: (id: string) => URL): Promise<string[]> => {
  const entries = await readdir(SHIPS, { withFileTypes: true })
  const ids: string[] = []
  for (const entry of entries) if (entry.isDirectory() && (await exists(url(entry.name)))) ids.push(entry.name)
  return ids.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** The ships: the directories that hold an authored source. */
export const shipIds = async (): Promise<string[]> => idsWith(authoredUrl)

/** The directories that hold a baked module, with or without an authored source beside it. */
export const bakedIds = async (): Promise<string[]> => idsWith(bakedUrl)
