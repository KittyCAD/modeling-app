import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { CamProgram, CamRun } from '@src/lib/cam/types'

function isMissing(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}

async function readDirectory(directory: string) {
  return readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (isMissing(error)) return []
    return Promise.reject(error)
  })
}

function legacyProgramSetup(name: string) {
  // Older runs used these stage prefixes without a per-program setup manifest.
  if (/^07-front-/i.test(name)) return { rotateX: -90, rotateY: 0 }
  if (/^07-back-/i.test(name)) return { rotateX: 90, rotateY: 0 }
  if (/^07-right-/i.test(name)) return { rotateX: 0, rotateY: -90 }
  if (/^07-left-/i.test(name)) return { rotateX: 0, rotateY: 90 }
  if (/^(08-(bottom|underside)|09-bottom)-/i.test(name))
    return { rotateX: 180, rotateY: 0 }
  return { rotateX: 0, rotateY: 0 }
}

export async function readCamRun(directory: string): Promise<CamRun> {
  const entries = await readDirectory(directory)
  const names = entries
    .filter((entry) => entry.isFile() && /\.nc$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  const reportNames = ['cam-report.txt', 'machining-time.txt'].filter((name) =>
    entries.some((entry) => entry.isFile() && entry.name === name)
  )
  const sourcePath = entries.some(
    (entry) => entry.isFile() && entry.name === 'source-path.txt'
  )
    ? (
        await readFile(path.join(directory, 'source-path.txt'), 'utf8').catch(
          (error: unknown) => {
            if (isMissing(error)) return ''
            return Promise.reject(error)
          }
        )
      ).trim()
    : ''
  const setups = new Map<string, Pick<CamProgram, 'rotateX' | 'rotateY'>>()
  if (
    entries.some((entry) => entry.isFile() && entry.name === 'programs.tsv')
  ) {
    const manifest = await readFile(
      path.join(directory, 'programs.tsv'),
      'utf8'
    ).catch((error: unknown) => {
      if (isMissing(error)) return ''
      return Promise.reject(error)
    })
    for (const line of manifest.split(/\r?\n/)) {
      const [name, x, y] = line.split('\t')
      if (
        x?.trim() &&
        y?.trim() &&
        Number.isFinite(Number(x)) &&
        Number.isFinite(Number(y))
      ) {
        setups.set(name, { rotateX: Number(x), rotateY: Number(y) })
      }
    }
  }
  return {
    directory,
    ...(sourcePath ? { sourcePath } : {}),
    ...(reportNames.length
      ? { reportPaths: reportNames.map((name) => path.join(directory, name)) }
      : {}),
    programs: names.map((name) => ({
      name,
      ...(setups.get(name) ?? legacyProgramSetup(name)),
    })),
  }
}

export async function listLocalCamRuns(
  outputDirectory: string
): Promise<CamRun[]> {
  const entries = await readDirectory(outputDirectory)
  const folders = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async ({ name }) => {
        const directory = path.join(outputDirectory, name)
        const contents = await readDirectory(directory)
        return contents.some(
          (entry) => entry.isDirectory() && entry.name === 'gcode'
        )
          ? [directory, path.join(directory, 'gcode')]
          : [directory]
      })
  )
  const runs = await Promise.all(
    [outputDirectory, ...folders.flat()].map(async (directory) => {
      const run = await readCamRun(directory)
      const modified = run.programs.length
        ? await stat(directory)
            .then((info) => info.mtimeMs)
            .catch(() => 0)
        : 0
      return { run, modified }
    })
  )
  return runs
    .filter(({ run }) => run.programs.length > 0)
    .sort(
      (a, b) =>
        b.modified - a.modified ||
        a.run.directory.localeCompare(b.run.directory)
    )
    .map(({ run }) => run)
}
