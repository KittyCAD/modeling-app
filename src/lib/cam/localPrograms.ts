import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { CamProgram, CamRun } from '@src/lib/cam/types'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'

export function isCamPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 4_096 &&
    path.isAbsolute(value) &&
    !value.includes('\0') &&
    !/[\r\n]/.test(value)
  )
}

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
  const readMetadata = async (name: string) =>
    entries.some((entry) => entry.isFile() && entry.name === name)
      ? (
          await readFile(path.join(directory, name), 'utf8').catch(
            (error: unknown) => {
              if (isMissing(error)) return ''
              return Promise.reject(error)
            }
          )
        ).replace(/[\r\n]+$/, '')
      : ''
  const names = entries
    .filter((entry) => entry.isFile() && /\.nc$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  const reportNames = ['cam-report.txt', 'machining-time.txt'].filter((name) =>
    entries.some((entry) => entry.isFile() && entry.name === name)
  )
  const label = entries.some(
    (entry) => entry.isFile() && entry.name === 'run-label.txt'
  )
    ? (await readFile(path.join(directory, 'run-label.txt'), 'utf8')).trim()
    : ''
  const completedFeatures = entries.some(
    (entry) => entry.isFile() && entry.name === 'completed-features.txt'
  )
    ? Number(
        (
          await readFile(path.join(directory, 'completed-features.txt'), 'utf8')
        ).trim()
      )
    : undefined
  const [sourcePath, projectPath] = await Promise.all([
    readMetadata('source-path.txt'),
    readMetadata('project-path.txt'),
  ])
  const setups = new Map<
    string,
    Pick<CamProgram, 'rotateX' | 'rotateY' | 'label'>
  >()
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
      const [name, x, y, label] = line.split('\t')
      if (
        x?.trim() &&
        y?.trim() &&
        Number.isFinite(Number(x)) &&
        Number.isFinite(Number(y))
      ) {
        setups.set(name, {
          rotateX: Number(x),
          rotateY: Number(y),
          ...(label?.trim() ? { label: label.trim() } : {}),
        })
      }
    }
  }
  return {
    directory,
    ...(entries.some(
      (entry) => entry.isFile() && entry.name === 'setup-operations.tsv'
    )
      ? { hasFaceTargets: true }
      : {}),
    ...(label ? { label } : {}),
    ...(completedFeatures !== undefined &&
    Number.isSafeInteger(completedFeatures) &&
    completedFeatures > 0
      ? { completedFeatures }
      : {}),
    ...(sourcePath ? { sourcePath } : {}),
    ...(projectPath ? { projectPath } : {}),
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
  outputDirectory: string,
  projectPath: string
): Promise<CamRun[]> {
  if (!isCamPath(projectPath)) return []
  const project = path.resolve(projectPath)
  const projectMarkers = new Map<string, Promise<boolean>>()
  async function belongsToProject(run: CamRun) {
    if (run.projectPath) {
      return (
        isCamPath(run.projectPath) && path.resolve(run.projectPath) === project
      )
    }
    if (!isCamPath(run.sourcePath)) return false
    const file = path.resolve(run.sourcePath)
    const relative = path.relative(project, file)
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
      return false

    const sourceFolder = path.dirname(file)
    for (let folder = sourceFolder; ; folder = path.dirname(folder)) {
      let marker = projectMarkers.get(folder)
      if (!marker) {
        marker = stat(path.join(folder, PROJECT_SETTINGS_FILE_NAME)).then(
          (entry) => entry.isFile(),
          (error: unknown) => (isMissing(error) ? false : Promise.reject(error))
        )
        projectMarkers.set(folder, marker)
      }
      if (await marker) return folder === project
      if (folder === path.dirname(folder)) return sourceFolder === project
    }
  }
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
      const visible = run.programs.length > 0 && (await belongsToProject(run))
      const modified = visible
        ? await stat(directory)
            .then((info) => info.mtimeMs)
            .catch(() => 0)
        : 0
      return { run, modified, visible }
    })
  )
  return runs
    .filter(({ visible }) => visible)
    .sort(
      (a, b) =>
        b.modified - a.modified ||
        a.run.directory.localeCompare(b.run.directory)
    )
    .map(({ run }) => run)
}
