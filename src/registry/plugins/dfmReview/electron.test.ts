import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ElectronPluginContext } from '@src/registry/pluginIpc'
import { register } from '@src/registry/plugins/dfmReview/electron'
import {
  DFM_CANCEL_CHANNEL,
  DFM_REVIEW_PLUGIN_ID,
  DFM_RUN_CHANNEL,
} from '@src/registry/plugins/dfmReview/ipc'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('node:child_process', async () => {
  const original = await vi.importActual('node:child_process')
  const spawn = vi.fn()
  return { ...original, default: { ...original, spawn }, spawn }
})

const archive = Buffer.from('3DM fixture')
const request = { requestId: 'review', archive: archive.toString('base64') }
const runner = join(tmpdir(), 'run-cnc-reports')
const uuid = '8af384ee-9bef-5531-8abc-169c93ad8e54'
const faces = [{ occt_face_id: 1, source_face_index: 0, uuid }]
const featureReport = { features: [] }
const dfmReport = { findings: [] }
const spawnRunner = vi.mocked(spawn)

class Sender extends EventEmitter {
  destroyed = false

  isDestroyed() {
    return this.destroyed
  }

  destroy() {
    this.destroyed = true
    this.emit('destroyed')
  }
}

function getHandlers(executable: string | undefined = runner) {
  vi.stubEnv('VITE_ZDS_DFM_RUNNER', executable)
  const handlePluginInvoke =
    vi.fn<ElectronPluginContext['handlePluginInvoke']>()
  register({ handlePluginInvoke })
  return handlePluginInvoke.mock.calls
}

function invokeHandlers() {
  const handlers = getHandlers()
  return (channel: string, sender: Sender, payload: unknown) => {
    const entry = handlers.find(([, name]) => name === channel)
    if (!entry) {
      throw new Error(`Plugin handler missing for ${channel}`)
    }
    expect(entry[0]).toBe(DFM_REVIEW_PLUGIN_ID)
    return entry[2]({ sender } as unknown as IpcMainInvokeEvent, payload)
  }
}

class RunnerProcess extends EventEmitter {
  stderr = new PassThrough()
  kill = vi.fn(() => true)

  install(publish?: (output: string) => void) {
    spawnRunner.mockImplementation((_runner, args) => {
      const [input, output] = args ?? []
      expect(input).toBe(join(dirname(input), 'input.3dm'))
      expect(output).toBe(join(dirname(input), 'reports'))
      expect(readFileSync(input)).toEqual(archive)
      if (publish) {
        publish(output)
        queueMicrotask(() => this.emit('close', 0, null))
      }
      return this as unknown as ReturnType<typeof spawn>
    })
  }
}

function hash(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

function writeBundle(
  output: string,
  {
    editManifest,
    editProvenance,
    replaceDfm,
  }: {
    editManifest?: Record<string, unknown>
    editProvenance?: Record<string, unknown>
    replaceDfm?: string
  } = {}
) {
  const brep = 'canonical B-rep'
  const features = JSON.stringify(featureReport)
  const dfm = JSON.stringify(dfmReport)
  const provenance = JSON.stringify({
    schema: 'fruit-loops.face-provenance',
    schema_version: 1,
    indexing: 'occt_top_exp_one_based',
    archive_sha256: hash(archive),
    analyzed_brep_sha256: hash(brep),
    feature_report_sha256: hash(features),
    dfm_report_sha256: hash(dfm),
    faces,
    ...editProvenance,
  })
  mkdirSync(output)
  writeFileSync(
    join(output, 'manifest.json'),
    JSON.stringify({
      schema: 'fruit-loops.cnc-export',
      schema_version: 1,
      input: { format: '3dm', sha256: hash(archive) },
      analysis_situs_revision: '5b6230509b48eb3fcee955a667a0cab47f1eb1fa',
      sha256: {
        'part.brep': hash(brep),
        'feature-report.json': hash(features),
        'dfm-report.json': hash(dfm),
      },
      face_provenance_sha256: hash(provenance),
      ...editManifest,
    })
  )
  writeFileSync(join(output, 'part.brep'), brep)
  writeFileSync(join(output, 'feature-report.json'), features)
  writeFileSync(join(output, 'dfm-report.json'), replaceDfm ?? dfm)
  writeFileSync(join(output, 'face-provenance.json'), provenance)
}

afterEach(() => {
  vi.unstubAllEnvs()
  spawnRunner.mockReset()
})

test('registers no handlers for a relative runner path', () => {
  expect(getHandlers('run-cnc-reports')).toEqual([])
})

test('rejects noncanonical base64 before spawning the runner', async () => {
  const invoke = invokeHandlers()
  await expect(
    invoke(DFM_RUN_CHANNEL, new Sender(), { ...request, archive: 'YQ' })
  ).resolves.toMatchObject({ ok: false })
  expect(spawnRunner).not.toHaveBeenCalled()
})

test('returns the validated reports and removes the private workspace', async () => {
  const child = new RunnerProcess()
  child.install(writeBundle)
  const invoke = invokeHandlers()
  const sender = new Sender()
  await expect(
    invoke(DFM_RUN_CHANNEL, sender, { ...request, cutterDiameterMm: 1.5 })
  ).resolves.toEqual({
    ok: true,
    featureReport,
    dfmReport,
    faceProvenance: { faces },
    archiveSha256: hash(archive),
  })
  expect(spawnRunner).toHaveBeenCalledWith(
    runner,
    [expect.any(String), expect.any(String), '--cutter-diameter-mm=1.5'],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
    }
  )
  const [input] = spawnRunner.mock.calls[0][1] ?? []
  expect(existsSync(dirname(input))).toBe(false)
  expect(sender.listenerCount('destroyed')).toBe(0)
})

test.each([
  [
    'a different native revision',
    'DfM analysis used the wrong Analysis Situs revision.',
    { editManifest: { analysis_situs_revision: 'wrong' } },
  ],
  [
    'a different archive',
    'Invalid DfM report manifest for this part.',
    {
      editManifest: { input: { format: '3dm', sha256: hash('another part') } },
    },
  ],
  [
    'a tampered report',
    'DfM report contents differ from the manifest.',
    { replaceDfm: '{}' },
  ],
  [
    'provenance tied to another B-rep',
    'Face provenance does not match the DfM reports.',
    { editProvenance: { analyzed_brep_sha256: hash('different') } },
  ],
  [
    'duplicate face UUIDs with different casing',
    'Invalid face correspondence in DfM reports.',
    {
      editProvenance: {
        faces: [
          faces[0],
          { occt_face_id: 2, source_face_index: 1, uuid: uuid.toUpperCase() },
        ],
      },
    },
  ],
] as const)('rejects %s', async (_label, error, bundle) => {
  const child = new RunnerProcess()
  child.install((output) => writeBundle(output, bundle))
  const invoke = invokeHandlers()
  await expect(invoke(DFM_RUN_CHANNEL, new Sender(), request)).resolves.toEqual(
    { ok: false, error }
  )
  const [input] = spawnRunner.mock.calls[0][1] ?? []
  expect(existsSync(dirname(input))).toBe(false)
})

test.each(['cancel', 'destroy'] as const)(
  'keeps work private until an owned %s stops the runner',
  async (action) => {
    const child = new RunnerProcess()
    child.install()
    const sender = new Sender()
    const invoke = invokeHandlers()
    const run = invoke(DFM_RUN_CHANNEL, sender, request)
    await vi.waitFor(() => expect(spawnRunner).toHaveBeenCalledOnce())
    const [input] = spawnRunner.mock.calls[0][1] ?? []
    const work = dirname(input)
    invoke(DFM_CANCEL_CHANNEL, new Sender(), { requestId: request.requestId })
    invoke(DFM_CANCEL_CHANNEL, sender, { requestId: 'another request' })
    expect(child.kill).not.toHaveBeenCalled()
    expect(existsSync(work)).toBe(true)
    if (action === 'cancel') {
      invoke(DFM_CANCEL_CHANNEL, sender, { requestId: request.requestId })
    } else {
      sender.destroy()
    }
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGTERM')
    expect(existsSync(work)).toBe(true)
    child.emit('close', null, 'SIGTERM')
    await expect(run).resolves.toEqual({
      ok: false,
      error: 'DfM analysis canceled.',
    })
    expect(existsSync(work)).toBe(false)
    expect(sender.listenerCount('destroyed')).toBe(0)
  }
)
