import { FILE_EXT } from '@src/lib/constants'
import type { FileEntry } from '@src/lib/project'
import { resolveProjectEntrypoint } from '@src/lib/projectSession/next/fileTree'
import type { Project } from '@src/lib/projectSession/next/types'
import { isRecord } from '@src/lib/utils'
import { readTrack, type Track } from '@src/lib/play/rally/race'

const gameFiles = ['game.js', 'game.json'] as const
export type GameFile = (typeof gameFiles)[number]

export function gameFile(files: readonly FileEntry[]) {
  return gameFiles.find((name) =>
    files.some((file) => file.children === null && file.name === name)
  )
}

export function gameModel(project: Project) {
  const { metadata } = project
  // A non-KCL default (e.g. game.js) cannot provide the project's geometry.
  return resolveProjectEntrypoint(
    metadata.defaultFile &&
      !metadata.defaultFile.toLowerCase().endsWith(FILE_EXT)
      ? { ...project, metadata: { ...metadata, defaultFile: undefined } }
      : project
  )?.path
}

export function parseGame(
  file: GameFile,
  text: string
): { kind: 'script'; code: string } | { kind: 'rally'; track: Track } | Error {
  if (file === 'game.js') return { kind: 'script', code: text }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return new Error('Invalid game.json.')
  }
  if (isRecord(data)) {
    if (typeof data.script === 'string')
      return { kind: 'script', code: data.script }
    // Support projects saved by the original three-lane racing prototype.
    if ('rows' in data) {
      const track = readTrack(data)
      return track instanceof Error ? track : { kind: 'rally', track }
    }
  }
  return new Error('Provide game.js or a script string in game.json.')
}
