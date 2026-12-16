import { execFile } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import linkMacro from '@root/scripts/link-cam-faces.FCMacro?raw'
import type { CamFaceLink } from '@src/lib/cam/types'
import { isArray, isRecord } from '@src/lib/utils'

const execFileAsync = promisify(execFile)

export async function linkCamFaces(
  directory: unknown,
  archive: unknown,
  { freecad, outputDirectory }: { freecad?: string; outputDirectory: string },
  pocketFloorIds: unknown = []
): Promise<Record<string, CamFaceLink[]>> {
  if (
    typeof directory !== 'string' ||
    typeof archive !== 'string' ||
    !isArray(pocketFloorIds) ||
    pocketFloorIds.length > 4_096 ||
    !pocketFloorIds.every(
      (id) =>
        typeof id === 'string' &&
        /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)
    ) ||
    archive.length > 96 * 1024 * 1024 ||
    !freecad ||
    !path.isAbsolute(freecad)
  ) {
    return Promise.reject(
      new Error('Feature links require a CAM run and a reviewed 3DM archive.')
    )
  }
  const [root, gcode] = await Promise.all([
    realpath(outputDirectory),
    realpath(directory),
  ])
  if (!/^run-[\w-]+\/gcode$/.test(path.relative(root, gcode))) {
    return Promise.reject(
      new Error('Feature links require a saved local CAM export.')
    )
  }
  const step = path.join(path.dirname(gcode), 'model.step')
  const setup = path.join(gcode, 'setup-operations.tsv')
  if ((await realpath(step)) !== step || (await realpath(setup)) !== setup) {
    return Promise.reject(
      new Error('CAM input files no longer belong to the selected run.')
    )
  }
  const bytes = Buffer.from(archive, 'base64')
  if (!bytes.length || bytes.toString('base64') !== archive) {
    return Promise.reject(
      new Error('Feature links require a base64-encoded 3DM archive.')
    )
  }

  const temp = await mkdtemp(path.join(os.tmpdir(), 'zds-cam-links-'))
  try {
    const input = path.join(temp, 'review.3dm')
    const macro = path.join(temp, 'link-cam-faces.FCMacro')
    const output = path.join(temp, 'links.json')
    const floors = path.join(temp, 'pocket-floors.json')
    await Promise.all([
      writeFile(input, bytes),
      writeFile(macro, linkMacro),
      writeFile(floors, JSON.stringify(pocketFloorIds)),
    ])
    const args = ['-c', macro, '--', step, input, setup, output, floors]
    await execFileAsync(freecad, args, { cwd: temp, timeout: 60_000 }).catch(
      (cause: unknown) => {
        const stderr =
          cause &&
          typeof cause === 'object' &&
          'stderr' in cause &&
          typeof cause.stderr === 'string'
            ? cause.stderr.trim()
            : ''
        return Promise.reject(
          new Error(stderr || 'Could not match the CAM faces to this review.', {
            cause,
          })
        )
      }
    )
    const links: unknown = JSON.parse(await readFile(output, 'utf8'))
    if (
      !isRecord(links) ||
      !Object.values(links).every(
        (value) => isArray(value) && value.every(isFaceLink)
      )
    ) {
      return Promise.reject(new Error('The CAM face links were invalid.'))
    }
    return links as Record<string, CamFaceLink[]>
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

function isFaceLink(value: unknown): value is CamFaceLink {
  return (
    isRecord(value) &&
    typeof value.stepFace === 'number' &&
    Number.isSafeInteger(value.stepFace) &&
    value.stepFace > 0 &&
    (value.faceId === undefined || typeof value.faceId === 'string') &&
    (value.role === 'depth-target' ||
      value.role === 'drill-wall' ||
      (value.role === 'pocket-overlap' &&
        typeof value.cutZ === 'number' &&
        Number.isFinite(value.cutZ)))
  )
}
