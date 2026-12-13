import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { isArray, isRecord } from '@src/lib/utils'
import type { ElectronPluginContext } from '@src/registry/pluginIpc'
import {
  DFM_CANCEL_CHANNEL,
  DFM_REVIEW_PLUGIN_ID,
  DFM_RUN_CHANNEL,
  type DfmFaceProvenance,
  type DfmRunResult,
} from '@src/registry/plugins/dfmReview/ipc'
import type { WebContents } from 'electron'

const ANALYSIS_SITUS_REVISION =
  import.meta.env.VITE_ZDS_DFM_ANALYSIS_SITUS_REVISION ??
  '5b6230509b48eb3fcee955a667a0cab47f1eb1fa'
const BREP_FILE = 'part.brep'
const FEATURE_FILE = 'feature-report.json'
const DFM_FILE = 'dfm-report.json'
const PROVENANCE_FILE = 'face-provenance.json'
const MAX_STDERR_BYTES = 4096

function sha256(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

function parseJson(data: Buffer): unknown {
  return JSON.parse(data.toString('utf8'))
}

function readFaces(value: unknown): DfmFaceProvenance['faces'] | undefined {
  if (!isArray(value) || !value.length) {
    return undefined
  }
  const occtIds = new Set<number>()
  const sourceIndices = new Set<number>()
  const uuids = new Set<string>()
  const faces: DfmFaceProvenance['faces'] = []

  for (const row of value) {
    if (!isRecord(row)) {
      return undefined
    }
    const { occt_face_id, source_face_index, uuid } = row
    if (
      typeof occt_face_id !== 'number' ||
      !Number.isSafeInteger(occt_face_id) ||
      occt_face_id < 1 ||
      occt_face_id > value.length ||
      typeof source_face_index !== 'number' ||
      !Number.isSafeInteger(source_face_index) ||
      source_face_index < 0 ||
      source_face_index >= value.length ||
      typeof uuid !== 'string' ||
      !REGEXP_UUIDV4.test(uuid) ||
      uuid === '00000000-0000-0000-0000-000000000000'
    ) {
      return undefined
    }
    const canonicalUuid = uuid.toLowerCase()
    if (
      occtIds.has(occt_face_id) ||
      sourceIndices.has(source_face_index) ||
      uuids.has(canonicalUuid)
    ) {
      return undefined
    }
    occtIds.add(occt_face_id)
    sourceIndices.add(source_face_index)
    uuids.add(canonicalUuid)
    faces.push({ occt_face_id, source_face_index, uuid: canonicalUuid })
  }
  return faces
}

async function readReports(
  output: string,
  archiveDigest: string,
  signal: AbortSignal
): Promise<DfmRunResult> {
  const manifest = parseJson(
    await readFile(join(output, 'manifest.json'), { signal })
  )
  if (
    !isRecord(manifest) ||
    manifest.schema !== 'fruit-loops.cnc-export' ||
    manifest.schema_version !== 1 ||
    !isRecord(manifest.input) ||
    manifest.input.format !== '3dm' ||
    manifest.input.sha256 !== archiveDigest ||
    !isRecord(manifest.sha256)
  ) {
    return { ok: false, error: 'Invalid DfM report manifest for this part.' }
  }
  if (manifest.analysis_situs_revision !== ANALYSIS_SITUS_REVISION) {
    return {
      ok: false,
      error: 'DfM analysis used the wrong Analysis Situs revision.',
    }
  }

  const brep = createHash('sha256')
  for await (const chunk of createReadStream(join(output, BREP_FILE), {
    signal,
  })) {
    brep.update(chunk)
  }
  const brepDigest = brep.digest('hex')
  const featureReport = await readFile(join(output, FEATURE_FILE), { signal })
  const dfmReport = await readFile(join(output, DFM_FILE), { signal })
  const provenanceBytes = await readFile(join(output, PROVENANCE_FILE), {
    signal,
  })
  const featureDigest = sha256(featureReport)
  const dfmDigest = sha256(dfmReport)
  if (
    manifest.sha256[BREP_FILE] !== brepDigest ||
    manifest.sha256[FEATURE_FILE] !== featureDigest ||
    manifest.sha256[DFM_FILE] !== dfmDigest ||
    manifest.face_provenance_sha256 !== sha256(provenanceBytes)
  ) {
    return {
      ok: false,
      error: 'DfM report contents differ from the manifest.',
    }
  }

  const provenance = parseJson(provenanceBytes)
  if (
    !isRecord(provenance) ||
    provenance.schema !== 'fruit-loops.face-provenance' ||
    provenance.schema_version !== 1 ||
    provenance.indexing !== 'occt_top_exp_one_based' ||
    provenance.archive_sha256 !== archiveDigest ||
    provenance.analyzed_brep_sha256 !== brepDigest ||
    provenance.feature_report_sha256 !== featureDigest ||
    provenance.dfm_report_sha256 !== dfmDigest
  ) {
    return {
      ok: false,
      error: 'Face provenance does not match the DfM reports.',
    }
  }
  const faces = readFaces(provenance.faces)
  if (!faces) {
    return { ok: false, error: 'Invalid face correspondence in DfM reports.' }
  }
  return {
    ok: true,
    featureReport: parseJson(featureReport),
    dfmReport: parseJson(dfmReport),
    faceProvenance: { faces },
    archiveSha256: archiveDigest,
  }
}

function runNative(
  runner: string,
  input: string,
  output: string,
  signal: AbortSignal,
  cutterDiameterMm?: number
): Promise<Error | undefined> {
  return new Promise((resolve) => {
    const args = [input, output]
    if (cutterDiameterMm !== undefined) {
      args.push(`--cutter-diameter-mm=${cutterDiameterMm}`)
    }
    const child = spawn(runner, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const stderr = Buffer.alloc(MAX_STDERR_BYTES)
    let stderrLength = 0
    let spawnError: Error | undefined
    const terminate = () => child.kill('SIGTERM')
    signal.addEventListener('abort', terminate, { once: true })
    child.stderr.on('data', (chunk: Buffer) => {
      stderrLength += chunk.copy(
        stderr,
        stderrLength,
        0,
        MAX_STDERR_BYTES - stderrLength
      )
    })
    child.on('error', (error) => {
      spawnError = error
    })
    child.once('close', (code, exitSignal) => {
      signal.removeEventListener('abort', terminate)
      if (signal.aborted || (code === 0 && !spawnError)) {
        resolve(undefined)
        return
      }
      const status = spawnError
        ? 'could not start'
        : `exited with ${exitSignal ?? code}`
      console.error(
        'DfM runner failed:',
        spawnError ?? stderr.toString('utf8', 0, stderrLength).trim()
      )
      resolve(new Error(`DfM analysis ${status}.`))
    })
  })
}

async function runDfm(
  runner: string,
  encodedArchive: string,
  signal: AbortSignal,
  cutterDiameterMm?: number
): Promise<DfmRunResult> {
  let work: string | undefined
  let result: DfmRunResult
  try {
    const archive = Buffer.from(encodedArchive, 'base64')
    if (!archive.length || archive.toString('base64') !== encodedArchive) {
      return {
        ok: false,
        error: 'DfM analysis requires a base64-encoded 3DM archive.',
      }
    }
    work = await mkdtemp(join(tmpdir(), 'zds-dfm-'))
    const input = join(work, 'input.3dm')
    const output = join(work, 'reports')
    await writeFile(input, archive, { mode: 0o600, signal })
    signal.throwIfAborted()
    const failure = await runNative(
      runner,
      input,
      output,
      signal,
      cutterDiameterMm
    )
    signal.throwIfAborted()
    result = failure
      ? { ok: false, error: failure.message }
      : await readReports(output, sha256(archive), signal)
  } catch (error) {
    if (!signal.aborted) {
      console.error('DfM analysis failed:', error)
    }
    result = { ok: false, error: 'Could not prepare or read the DfM reports.' }
  } finally {
    if (work) {
      try {
        await rm(work, { recursive: true, force: true })
      } catch (error) {
        console.error('Could not remove DfM analysis files:', error)
        result = {
          ok: false,
          error: 'Could not remove temporary DfM analysis files.',
        }
      }
    }
  }
  return signal.aborted
    ? { ok: false, error: 'DfM analysis canceled.' }
    : result
}

function requestId(value: unknown): string | undefined {
  if (
    isRecord(value) &&
    typeof value.requestId === 'string' &&
    value.requestId
  ) {
    return value.requestId
  }
  return undefined
}

export function register({
  handlePluginInvoke,
}: Pick<ElectronPluginContext, 'handlePluginInvoke'>) {
  const runner: unknown = import.meta.env.VITE_ZDS_DFM_RUNNER
  if (typeof runner !== 'string' || !isAbsolute(runner)) {
    return
  }
  const activeSenders = new WeakMap<
    WebContents,
    { runs: Map<string, AbortController>; onDestroyed: () => void }
  >()

  handlePluginInvoke(
    DFM_REVIEW_PLUGIN_ID,
    DFM_CANCEL_CHANNEL,
    ({ sender }, request) => {
      const id = requestId(request)
      if (id) {
        activeSenders.get(sender)?.runs.get(id)?.abort()
      }
    }
  )
  handlePluginInvoke(
    DFM_REVIEW_PLUGIN_ID,
    DFM_RUN_CHANNEL,
    async ({ sender }, request): Promise<DfmRunResult> => {
      const id = requestId(request)
      if (!id || !isRecord(request) || typeof request.archive !== 'string') {
        return { ok: false, error: 'Invalid DfM analysis request.' }
      }
      const cutter = request.cutterDiameterMm
      if (
        cutter !== undefined &&
        (typeof cutter !== 'number' || !Number.isFinite(cutter) || cutter <= 0)
      ) {
        return {
          ok: false,
          error: 'Cutter diameter must be positive millimeters.',
        }
      }
      if (sender.isDestroyed()) {
        return { ok: false, error: 'DfM analysis canceled.' }
      }

      let active = activeSenders.get(sender)
      if (!active) {
        const runs = new Map<string, AbortController>()
        const onDestroyed = () => {
          for (const controller of runs.values()) {
            controller.abort()
          }
        }
        active = { runs, onDestroyed }
        activeSenders.set(sender, active)
        sender.once('destroyed', onDestroyed)
      }
      if (active.runs.has(id)) {
        return { ok: false, error: 'This DfM analysis is already running.' }
      }
      const controller = new AbortController()
      active.runs.set(id, controller)
      try {
        return await runDfm(runner, request.archive, controller.signal, cutter)
      } finally {
        active.runs.delete(id)
        if (!active.runs.size) {
          activeSenders.delete(sender)
          if (!sender.isDestroyed()) {
            sender.removeListener('destroyed', active.onDestroyed)
          }
        }
      }
    }
  )
}
