import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import {
  access,
  appendFile,
  mkdir,
  mkdtemp,
  rename,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import featureCamMacro from '@root/scripts/feature-cam.FCMacro?raw'
import { isCamPath, readCamRun } from '@src/lib/cam/localPrograms'
import {
  type CamParameters,
  type CamParameter,
  camParameterDefinitions,
  describeCamParameters,
  parseCamParameters,
} from '@src/lib/cam/parameters'
import type { CamFeature, CamFeatureRequest, CamRun } from '@src/lib/cam/types'
import { isArray, isRecord } from '@src/lib/utils'

const execFileAsync = promisify(execFile)
const archiveUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const maxArchiveBase64Length = 96 * 1024 * 1024

type CamOptions = { script?: string; freecad?: string; outputDirectory: string }

function validBore(bore: unknown) {
  return (
    isRecord(bore) &&
    isArray(bore.entry) &&
    bore.entry.length === 3 &&
    bore.entry.every(
      (value) => typeof value === 'number' && Number.isFinite(value)
    ) &&
    typeof bore.depth === 'number' &&
    Number.isFinite(bore.depth) &&
    bore.depth > 0 &&
    typeof bore.diameter === 'number' &&
    Number.isFinite(bore.diameter) &&
    bore.diameter > 0
  )
}

function validPocket(pocket: unknown) {
  return (
    pocket === undefined ||
    (isRecord(pocket) &&
      (pocket.parentId === undefined ||
        (typeof pocket.parentId === 'string' &&
          pocket.parentId.length <= 160)) &&
      (pocket.cutterLimit === undefined ||
        (typeof pocket.cutterLimit === 'number' &&
          Number.isFinite(pocket.cutterLimit) &&
          pocket.cutterLimit > 0)))
  )
}

function validFeature(value: unknown): value is CamFeature {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    value.id.length <= 160 &&
    (value.kind === 'pocket' ||
      value.kind === 'blind-hole' ||
      value.kind === 'through-hole') &&
    isArray(value.faceIds) &&
    value.faceIds.length <= 4096 &&
    value.faceIds.every(
      (id) => typeof id === 'string' && archiveUuid.test(id)
    ) &&
    isArray(value.targetIds) &&
    value.targetIds.length > 0 &&
    value.targetIds.every(
      (id) => isArray(value.faceIds) && value.faceIds.includes(id)
    ) &&
    isArray(value.approach) &&
    value.approach.length === 3 &&
    value.approach.every((part) => part === -1 || part === 0 || part === 1) &&
    value.approach.filter((part) => part !== 0).length === 1 &&
    (value.kind === 'pocket'
      ? validPocket(value.pocket)
      : validBore(value.bore))
  )
}

function validFeatureRequest(value: unknown): value is CamFeatureRequest {
  return (
    isRecord(value) &&
    typeof value.archive === 'string' &&
    value.archive.length <= maxArchiveBase64Length &&
    typeof value.label === 'string' &&
    value.label.length > 0 &&
    value.label.length <= 100 &&
    !/[\r\n]/.test(value.label) &&
    typeof value.sourcePath === 'string' &&
    !/[\r\n]/.test(value.sourcePath) &&
    (value.projectPath === undefined || isCamPath(value.projectPath)) &&
    isArray(value.features) &&
    value.features.length > 0 &&
    value.features.length <= 256 &&
    value.features.every(validFeature) &&
    new Set(value.features.map(({ id }) => id)).size === value.features.length
  )
}

async function createRunDirectory(outputDirectory: string) {
  const pendingDirectory = path.join(outputDirectory, '.pending')
  await mkdir(pendingDirectory, { recursive: true })
  return mkdtemp(path.join(pendingDirectory, 'run-'))
}

async function publishRun(
  runDirectory: string,
  outputDirectory: string,
  sourcePath?: string,
  projectPath?: string,
  parameters?: CamParameters
) {
  const gcodeDirectory = path.join(runDirectory, 'gcode')
  const run = await readCamRun(gcodeDirectory)
  if (run.programs.length === 0) {
    return Promise.reject(
      new Error(`No CAM programs were generated. See ${gcodeDirectory}.`)
    )
  }
  if (sourcePath) {
    await writeFile(path.join(gcodeDirectory, 'source-path.txt'), sourcePath)
  }
  if (projectPath) {
    await writeFile(path.join(gcodeDirectory, 'project-path.txt'), projectPath)
  }
  const settings = parameters && describeCamParameters(parameters)
  if (settings?.length) {
    await appendFile(
      path.join(gcodeDirectory, 'cam-report.txt'),
      `\nRequested CAM parameters\n${settings.join('\n')}\n`
    )
    const label = [run.label ?? 'CAM', ...settings].join(' · ')
    await writeFile(path.join(gcodeDirectory, 'run-label.txt'), label)
  }
  const completedDirectory = path.join(
    outputDirectory,
    path.basename(runDirectory)
  )
  await rename(runDirectory, completedDirectory)
  return readCamRun(path.join(completedDirectory, 'gcode'))
}

export async function runLocalCam(
  step: unknown,
  { script, freecad, outputDirectory }: CamOptions,
  sourcePath?: unknown,
  projectPath?: string,
  requestedParameters?: unknown
): Promise<CamRun> {
  if (!(step instanceof Uint8Array) || step.byteLength === 0) {
    return Promise.reject(new Error('CAM requires a nonempty STEP export.'))
  }
  const parameters = parseCamParameters(requestedParameters)
  if (parameters instanceof Error) return Promise.reject(parameters)
  const overrides = Object.fromEntries(
    Object.entries(parameters ?? {}).map(([key, value]) => [
      camParameterDefinitions[key as CamParameter].env,
      String(value),
    ])
  )
  if (
    sourcePath !== undefined &&
    (typeof sourcePath !== 'string' ||
      sourcePath.length > 4_096 ||
      /[\r\n]/.test(sourcePath))
  ) {
    return Promise.reject(new Error('CAM received an invalid model path.'))
  }
  if (
    !script ||
    !path.isAbsolute(script) ||
    !freecad ||
    !path.isAbsolute(freecad)
  ) {
    return Promise.reject(
      new Error('CAM requires absolute paths to its script and executable.')
    )
  }
  await access(script, constants.R_OK).catch((cause: unknown) =>
    Promise.reject(
      new Error(`CAM script is not readable: ${script}`, { cause })
    )
  )
  await access(freecad, constants.X_OK).catch((cause: unknown) =>
    Promise.reject(
      new Error('The configured CAM executable could not be started.', {
        cause,
      })
    )
  )

  const runDirectory = await createRunDirectory(outputDirectory)
  const stepPath = path.join(runDirectory, 'model.step')
  const gcodeDirectory = path.join(runDirectory, 'gcode')
  await writeFile(stepPath, step)

  const stockTop = '1'
  const stockSide = '1'
  const stockBottom = '1'
  const drillBreakthrough = '1.5'
  try {
    await execFileAsync(
      '/bin/bash',
      [
        script,
        stepPath,
        gcodeDirectory,
        stockTop,
        stockSide,
        stockBottom,
        drillBreakthrough,
      ],
      {
        cwd: runDirectory,
        env: {
          ...process.env,
          ...overrides,
          FREECAD: freecad,
          CAM_PLAN_ONLY: '0',
        },
      }
    )
  } catch (cause) {
    const stderr =
      cause && typeof cause === 'object' && 'stderr' in cause
        ? cause.stderr
        : undefined
    const detail =
      typeof stderr === 'string'
        ? stderr.trim().split(/\r?\n/).at(-1)
        : undefined
    return Promise.reject(
      new Error(detail || `CAM generation failed. See ${runDirectory}.`, {
        cause,
      })
    )
  }

  return publishRun(
    runDirectory,
    outputDirectory,
    sourcePath,
    projectPath,
    parameters
  )
}

export async function runFeatureCam(
  request: unknown,
  { script, freecad, outputDirectory }: CamOptions
): Promise<CamRun> {
  if (!validFeatureRequest(request)) {
    return Promise.reject(
      new Error('CAM requires a valid 3DM feature selection.')
    )
  }
  if (!freecad || !path.isAbsolute(freecad)) {
    return Promise.reject(
      new Error('Feature CAM requires an absolute path to the CAM executable.')
    )
  }
  const { archive, parameters: requestedParameters, ...selection } = request
  const parameters = parseCamParameters(requestedParameters)
  if (parameters instanceof Error) return Promise.reject(parameters)
  const bytes = Buffer.from(archive, 'base64')
  if (!bytes.length || bytes.toString('base64') !== archive) {
    return Promise.reject(
      new Error('CAM requires a base64-encoded 3DM archive.')
    )
  }
  await access(freecad, constants.X_OK).catch((cause: unknown) =>
    Promise.reject(
      new Error('The configured CAM executable could not be started.', {
        cause,
      })
    )
  )
  const runDirectory = await createRunDirectory(outputDirectory)
  const input = path.join(runDirectory, 'model.3dm')
  const runner = path.join(runDirectory, 'feature-cam.FCMacro')
  const output = path.join(runDirectory, 'gcode')
  const manifest = path.join(output, 'feature-selection.json')
  await mkdir(output)
  await writeFile(input, bytes)
  await writeFile(runner, featureCamMacro)
  await writeFile(manifest, JSON.stringify({ ...selection, parameters }))
  await writeFile(path.join(output, 'run-label.txt'), selection.label)
  try {
    await execFileAsync(
      freecad,
      ['-c', runner, '--', input, output, manifest],
      { cwd: runDirectory }
    )
  } catch (cause) {
    return Promise.reject(
      new Error(`Feature CAM failed. See ${output}/cam-report.txt.`, { cause })
    )
  }
  if (script) {
    await execFileAsync('/bin/bash', [script, '--report', output], {
      cwd: runDirectory,
    }).catch((error: unknown) => {
      console.error('Could not estimate feature CAM time.', error)
    })
  }
  return publishRun(
    runDirectory,
    outputDirectory,
    selection.sourcePath,
    selection.projectPath,
    parameters
  )
}
