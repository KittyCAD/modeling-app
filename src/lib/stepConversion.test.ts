import { decode, encode } from '@msgpack/msgpack'
import { IDBFactory } from 'fake-indexeddb'
import {
  type ConversionStorage,
  canClearStepConversion,
  conversionStorage,
  runStepConversion,
  type StepConversion,
  StepConversionQueue,
  validateConversionFiles,
} from '@src/lib/stepConversion'
import { afterEach, describe, expect, test, vi } from 'vitest'

// The unit job deliberately has no built WASM. Real parser coverage is in .spec.ts.
vi.mock('@src/lib/wasm_lib_wrapper', () => ({
  parse_wasm: () => [{ body: [] }, []],
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const source = () => new File(['ISO-10303-21;'], 'part.step')
const result = {
  files: { 'main.kcl': 'diameter = 4mm' },
  summary: 'Check the bore.',
}
const job = (status: StepConversion['status'] = 'queued'): StepConversion => ({
  id: 'job',
  ownerId: 'owner',
  projectPath: '/project',
  source: source(),
  status,
  attempts: 0,
})
function memory(initial: StepConversion[] = []): ConversionStorage {
  const saved = new Map(initial.map((item) => [item.id, item]))
  return {
    load: vi.fn(async (owner) =>
      [...saved.values()].filter((item) => item.ownerId === owner)
    ),
    put: vi.fn(async (item, create) => {
      if (!create && saved.get(item.id)?.ownerId !== item.ownerId) return false
      saved.set(item.id, item)
      return true
    }),
    clear: vi.fn(async (item) => {
      const current = saved.get(item.id)
      if (!current) return
      if (
        current.ownerId !== item.ownerId ||
        current.status !== item.status ||
        current.attempts !== item.attempts ||
        !canClearStepConversion(current)
      )
        throw new Error('This conversion has changed and could not be cleared.')
      saved.delete(item.id)
    }),
  }
}

describe('application-owned STEP conversion queue', () => {
  test('clears finished history durably without affecting another account or jobs awaiting approval', async () => {
    const verified = {
      ...job('completed'),
      id: 'finished',
      savedPath: '/project/converted/main.kcl',
    }
    const failed = { ...job('failed'), id: 'failed' }
    const verify = { ...job('completed'), id: 'verify', allowFallback: true }
    const waiting = { ...job('needs-credits'), id: 'waiting' }
    const other = { ...job('failed'), id: 'other', ownerId: 'someone-else' }
    const storage = memory([verified, failed, verify, waiting, other])
    const queue = new StepConversionQueue(storage, vi.fn())
    await queue.configure('owner', 'token')
    for (const item of [verified, failed, verify, waiting, other])
      await queue.clear(item.id)
    expect(queue.getSnapshot()).toEqual([verify, waiting])
    const reopened = new StepConversionQueue(storage, vi.fn())
    await reopened.configure('owner', 'token')
    expect(reopened.getSnapshot()).toEqual([verify, waiting])
    expect(await storage.load(other.ownerId)).toEqual([other])
  })
  test('an unsuccessful clear keeps the result available and can be retried', async () => {
    const storage = memory([job('completed')])
    vi.mocked(storage.clear).mockRejectedValueOnce(new Error('Disk busy'))
    const queue = new StepConversionQueue(storage, vi.fn())
    await queue.configure('owner', 'token')
    await expect(queue.clear('job')).rejects.toThrow('Disk busy')
    expect(queue.getSnapshot()).toHaveLength(1)
    await queue.clear('job')
    expect(queue.getSnapshot()).toEqual([])
  })
  test('pending clear wins over a retry and late save, including a switch back to the account', async () => {
    const storage = memory([job('failed')])
    const deletion = deferred<undefined>()
    const remove = storage.clear
    storage.clear = async (item) => {
      await deletion.promise
      await remove(item)
    }
    const runner = vi.fn()
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    const clearing = queue.clear('job')
    const retry = queue.retry('job')
    const saving = queue.savePath('job', '/project/converted/main.kcl')
    await queue.configure('', '')
    const reopening = queue.configure('owner', 'new-token')
    deletion.resolve(undefined)
    await Promise.all([clearing, retry, saving, reopening])
    expect(queue.getSnapshot()).toEqual([])
    expect(await storage.load('owner')).toEqual([])
    expect(runner).not.toHaveBeenCalled()
  })
  test('a save that started before clearing cannot restore a finished job', async () => {
    const storage = memory([job('completed')])
    const write = deferred<undefined>()
    const put = storage.put
    storage.put = async (item) => {
      await write.promise
      return put(item)
    }
    const queue = new StepConversionQueue(storage, vi.fn())
    await queue.configure('owner', 'token')
    const saving = queue.savePath('job', '/project/converted/main.kcl')
    await queue.clear('job')
    write.resolve(undefined)
    await saving
    expect(queue.getSnapshot()).toEqual([])
    expect(await storage.load('owner')).toEqual([])
  })
  test('IndexedDB rejects clearing another window’s active attempt and never recreates a cleared row on update', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    try {
      const finished = job('failed')
      await conversionStorage.put(finished, true)
      await expect(
        conversionStorage.clear({ ...finished, ownerId: 'someone-else' })
      ).rejects.toThrow()
      await conversionStorage.put({ ...finished, status: 'queued' })
      await expect(conversionStorage.clear(finished)).rejects.toThrow()
      expect((await conversionStorage.load('owner'))[0].status).toBe('queued')
      await conversionStorage.put(finished)
      await conversionStorage.clear(finished)
      expect(
        await conversionStorage.put({ ...finished, savedPath: '/stale' })
      ).toBe(false)
      expect(await conversionStorage.load('owner')).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test.each(['failed', 'needs-credits', 'completed'] as const)(
    'retries a saved %s desktop conversion from the original STEP only on explicit hosted approval',
    async (status) => {
      const previous = {
        ...job(status),
        attempts: 2,
        backend: 'cascade' as const,
        allowFallback: true,
        allowAutoRepair: true,
        files: { 'main.kcl': 'oldCut = 3mm' },
        savedPath: '/project/converted-old/main.kcl',
      }
      const runner = vi.fn().mockResolvedValue(result)
      const queue = new StepConversionQueue(memory([previous]), runner)
      await queue.configure('owner', 'token')
      await queue.retry(previous.id)
      expect(runner).not.toHaveBeenCalled()
      await queue.retryWithZookeeper(previous.id)
      await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce())
      await vi.waitFor(() =>
        expect(queue.getSnapshot()[0].status).toBe('completed')
      )
      expect(runner).toHaveBeenCalledTimes(1)
      const [newJob, token] = runner.mock.calls[0]
      expect(token).toBe('token')
      expect(newJob).toMatchObject({
        id: previous.id,
        ownerId: previous.ownerId,
        projectPath: previous.projectPath,
        backend: 'hosted',
        attempts: 3,
        allowAutoRepair: false,
        allowFallback: false,
      })
      expect(newJob.source).toBe(previous.source)
      expect(newJob.files).toBeUndefined()
      expect(newJob.savedPath).toBeUndefined()
      expect(queue.getSnapshot()).toHaveLength(1)
      expect(queue.getSnapshot()[0].files).toEqual(result.files)
    }
  )
  test('keeps an unverifiable source and a different account’s conversion out of hosted retry', async () => {
    const runner = vi.fn()
    const blocked = {
      ...job('failed'),
      backend: 'cascade' as const,
      error:
        'STEP conversion returned no verified project (source_unverifiable).',
    }
    const other = {
      ...job('failed'),
      id: 'other',
      backend: 'cascade' as const,
      ownerId: 'another-owner',
    }
    const queue = new StepConversionQueue(memory([blocked, other]), runner)
    await queue.configure('owner', 'token')
    await queue.retryWithZookeeper(blocked.id)
    await queue.retryWithZookeeper(other.id)
    expect(queue.getSnapshot()).toEqual([blocked])
    expect(runner).not.toHaveBeenCalled()
  })
  test('an explicitly free verification of a saved result never starts a paid repair', async () => {
    vi.stubGlobal('electron', {
      stepCascade: {
        requiresNativeValidation: true,
        requiresDesktopValidation: true,
      },
    })
    try {
      const previous = {
        ...job('completed'),
        attempts: 1,
        backend: 'cascade' as const,
        allowFallback: true,
        allowAutoRepair: true,
        nativeVerified: true,
        files: result.files,
      }
      const runner = vi.fn().mockResolvedValue({
        repairState: 'available',
        error: 'Desktop interpreter failed',
      })
      const queue = new StepConversionQueue(memory([previous]), runner)
      await queue.configure('owner', 'token')
      await queue.verifyNative(previous.id)
      await vi.waitFor(() =>
        expect(queue.getSnapshot()[0].status).toBe('failed')
      )
      expect(runner).toHaveBeenCalledTimes(1)
      expect(queue.getSnapshot()[0].repairState).toBe('available')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('reopening an interrupted paid job checks its native failure without spending again', async () => {
    const inspect = vi.fn().mockResolvedValue({ repairState: 'available' })
    vi.stubGlobal('electron', { stepCascade: { run: inspect } })
    try {
      const interrupted = {
        ...job('running'),
        backend: 'cascade' as const,
        attempts: 1,
        allowFallback: true,
        allowAutoRepair: true,
      }
      const runner = vi.fn()
      const queue = new StepConversionQueue(memory([interrupted]), runner)
      await queue.configure('owner', 'token')
      expect(inspect).toHaveBeenCalledWith(
        'job',
        1,
        'check-native-repair',
        expect.any(Uint8Array)
      )
      expect(queue.getSnapshot()[0]).toMatchObject({
        status: 'failed',
        repairState: 'available',
        allowAutoRepair: false,
      })
      expect(runner).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('a fresh attempt opens the new geometry after an older saved project failed verification', async () => {
    const stale = {
      ...job('failed'),
      files: { 'main.kcl': 'oldCut = 3mm' },
      savedPath: '/project/converted-old/main.kcl',
      nativeVerified: true,
    }
    const queue = new StepConversionQueue(
      memory([stale]),
      vi.fn().mockResolvedValue({ ...result, nativeVerified: true })
    )
    await queue.configure('owner', 'token')
    await queue.retry('job')
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
    expect(queue.getSnapshot()[0].files).toEqual(result.files)
    expect(queue.getSnapshot()[0].savedPath).toBeUndefined()
  })
  test.each([true, false])(
    'keeps the repair on the same attempt with upfront authorization %s',
    async (authorize) => {
      const storage = memory([
        { ...job('needs-credits'), backend: 'cascade', attempts: 1 },
      ])
      const runner = vi
        .fn()
        .mockResolvedValueOnce({
          repairState: 'available',
          error: 'Cut failed',
        })
        .mockResolvedValueOnce({ ...result, nativeVerified: true })
      const queue = new StepConversionQueue(storage, runner)
      await queue.configure('owner', 'token')
      await queue.approveFallback('job', authorize)
      if (!authorize) {
        await vi.waitFor(() =>
          expect(queue.getSnapshot()[0].status).toBe('failed')
        )
        expect(runner).toHaveBeenCalledTimes(1)
        await queue.repairNative('job')
      }
      await vi.waitFor(() =>
        expect(queue.getSnapshot()[0].status).toBe('completed')
      )
      expect(runner).toHaveBeenCalledTimes(2)
      expect(runner.mock.calls[1][0]).toMatchObject({
        repairNative: true,
        attempts: 1,
        allowAutoRepair: false,
      })
      expect(queue.getSnapshot()[0].nativeVerified).toBe(true)
    }
  )
  test('resumes the same local attempt only after the user accepts the fallback', async () => {
    const storage = memory()
    const runner = vi
      .fn()
      .mockResolvedValueOnce({ needsCredits: true, fallbackInput: 'blank' })
      .mockResolvedValueOnce(result)
    const first = new StepConversionQueue(storage, runner)
    await first.configure('owner', 'token')
    await first.enqueue('/project', source())
    await vi.waitFor(() =>
      expect(first.getSnapshot()[0].status).toBe('needs-credits')
    )
    const reopened = new StepConversionQueue(storage, runner)
    await reopened.configure('owner', 'token')
    const pending = reopened.getSnapshot()[0]
    expect(pending.fallbackInput).toBe('blank')
    expect(runner).toHaveBeenCalledTimes(1)
    await reopened.approveFallback(pending.id)
    await vi.waitFor(() =>
      expect(reopened.getSnapshot()[0].status).toBe('completed')
    )
    expect(runner.mock.calls[1][0]).toMatchObject({
      id: pending.id,
      attempts: 1,
      allowFallback: true,
    })
  })
  test('recovery storage failure does not hide already saved results', async () => {
    const storage = memory([
      job('running'),
      { ...job('completed'), id: 'finished', files: result.files },
    ])
    vi.mocked(storage.put).mockRejectedValue(new Error('Storage unavailable'))
    const queue = new StepConversionQueue(storage, vi.fn())
    await queue.configure('owner', 'token')
    expect(queue.getSnapshot()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('storage'),
    })
    expect(queue.getSnapshot()[1]).toMatchObject({
      status: 'completed',
      files: result.files,
    })
    expect(storage.put).toHaveBeenCalledTimes(1)
  })
  test('a stale account load cannot overwrite recovered work', async () => {
    const oldLoad = deferred<StepConversion[]>()
    const storage = memory([job('completed')])
    vi.mocked(storage.load).mockReturnValueOnce(oldLoad.promise)
    const queue = new StepConversionQueue(storage, vi.fn())
    const pending = queue.configure('owner', 'token')
    await queue.configure('owner', 'token')
    oldLoad.resolve([job('running')])
    await pending
    expect(queue.getSnapshot()[0].status).toBe('completed')
    expect((await storage.load('owner'))[0].status).toBe('completed')
  })
  test('serializes jobs and completes even with no subscribed pane', async () => {
    const first = deferred<typeof result>()
    const runner = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(result)
    const storage = memory()
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'secret')
    const unsubscribe = queue.subscribe(vi.fn())
    await queue.enqueue('/original-project', source())
    await queue.enqueue('/second-project', source())
    unsubscribe()
    expect(queue.getSnapshot().map((item) => item.status)).toEqual([
      'running',
      'queued',
    ])
    expect(runner).toHaveBeenCalledTimes(1)
    first.resolve(result)
    await vi.waitFor(() =>
      expect(queue.getSnapshot().map((item) => item.status)).toEqual([
        'completed',
        'completed',
      ])
    )
    expect(queue.getSnapshot()[0]).toMatchObject({
      projectPath: '/original-project',
      attempts: 1,
      ...result,
    })
    expect(JSON.stringify(await storage.load('owner'))).not.toContain('secret')
  })

  test('reload preserves completed results and requires explicit retry after interruption', async () => {
    const storage = memory([
      job('running'),
      { ...job('completed'), id: 'finished', files: result.files },
    ])
    const runner = vi.fn().mockResolvedValue(result)
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    expect(queue.getSnapshot()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('interrupted'),
    })
    expect(queue.getSnapshot()[1]).toMatchObject({
      status: 'completed',
      files: result.files,
    })
    expect(runner).not.toHaveBeenCalled()
    await queue.retry('job')
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
    expect(runner).toHaveBeenCalledTimes(1)
  })

  test('failed attempts retain the source and retry only on request', async () => {
    const runner = vi
      .fn()
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValue(result)
    const queue = new StepConversionQueue(memory(), runner)
    await queue.configure('owner', 'token')
    await queue.enqueue('/project', source())
    await vi.waitFor(() => expect(queue.getSnapshot()[0].status).toBe('failed'))
    expect(queue.getSnapshot()[0].error).toBe('Connection lost')
    expect(runner).toHaveBeenCalledTimes(1)
    await queue.retry(queue.getSnapshot()[0].id)
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
    expect(queue.getSnapshot()[0].attempts).toBe(2)
  })

  test('signing out aborts the active attempt and hides the previous account', async () => {
    const completion = deferred<typeof result>()
    const runner = vi.fn().mockReturnValue(completion.promise)
    const queue = new StepConversionQueue(memory(), runner)
    await queue.configure('owner', 'token')
    await queue.enqueue('/project', source())
    await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce())
    const signal = runner.mock.calls[0][2] as AbortSignal
    await queue.configure('', '')
    expect(signal.aborted).toBe(true)
    completion.resolve(result)
    await vi.waitFor(() => expect(queue.getSnapshot()).toEqual([]))
    await queue.configure('different-owner', 'other-token')
    expect(queue.getSnapshot()).toEqual([])
  })

  test('a token refresh does not abort the current conversion', async () => {
    const completion = deferred<typeof result>()
    const runner = vi.fn().mockReturnValue(completion.promise)
    const queue = new StepConversionQueue(memory(), runner)
    await queue.configure('owner', 'token')
    await queue.enqueue('/project', source())
    await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce())
    await queue.configure('owner', 'new-token')
    expect((runner.mock.calls[0][2] as AbortSignal).aborted).toBe(false)
    completion.resolve(result)
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
  })

  test('does not spend credits if saving the source fails', async () => {
    const storage = memory()
    vi.mocked(storage.put).mockRejectedValue(new Error('Storage full'))
    const runner = vi.fn()
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    await expect(queue.enqueue('/project', source())).rejects.toThrow(
      'Storage full'
    )
    expect(runner).not.toHaveBeenCalled()
  })

  test('keeps the paid result available when persistent storage fills up', async () => {
    const storage = memory()
    const queue = new StepConversionQueue(storage, async () => {
      vi.mocked(storage.put).mockRejectedValue(new Error('Storage full'))
      return result
    })
    await queue.configure('owner', 'token')
    await queue.enqueue('/project', source())
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
    expect(queue.getSnapshot()[0]).toMatchObject({
      ...result,
      error: expect.stringContaining('Open KCL'),
    })
    await queue.savePath(queue.getSnapshot()[0].id, '/project/saved/main.kcl')
    expect(queue.getSnapshot()[0].savedPath).toBe('/project/saved/main.kcl')
  })
})

describe('conversion output boundary', () => {
  test.each([
    '../escape.kcl',
    '/absolute.kcl',
    'C:/absolute.kcl',
    'sub\\escape.kcl',
    'source.step',
    './main.kcl',
  ])('rejects %s', (path) => {
    expect(() =>
      validateConversionFiles({ ...result.files, [path]: 'x' })
    ).toThrow()
  })
  test('requires a nonempty entrypoint and permits nested native files', () => {
    expect(() => validateConversionFiles({ 'main.kcl': ' ' })).toThrow()
    expect(
      validateConversionFiles({
        ...result.files,
        'parts/bore.kcl': 'bore = 4mm',
      })
    ).toHaveProperty('parts/bore.kcl')
  })
})

class FakeSocket {
  static OPEN = 1
  static instances: FakeSocket[] = []
  readyState = 1
  binaryType = ''
  onopen?: () => void
  onclose?: () => void
  onerror?: () => void
  onmessage?: (event: { data: string | ArrayBuffer }) => void
  sent: Record<string, unknown>[] = []
  constructor() {
    FakeSocket.instances.push(this)
  }
  send(data: string | Uint8Array) {
    this.sent.push(
      typeof data === 'string'
        ? JSON.parse(data)
        : (decode(data) as Record<string, unknown>)
    )
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  message(data: unknown, binary = false) {
    const packed = encode(data)
    this.onmessage?.({
      data: binary ? packed.slice().buffer : JSON.stringify(data),
    })
  }
}

describe('conversion WebSocket lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    FakeSocket.instances = []
  })
  async function start(assignConversation = true) {
    vi.stubGlobal('WebSocket', FakeSocket)
    const controller = new AbortController()
    const pending = runStepConversion(job(), 'token', controller.signal)
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    const socket = FakeSocket.instances[0]
    socket.onopen?.()
    if (assignConversation) {
      socket.message({ conversation_id: { conversation_id: 'conversation' } })
    }
    return { pending, socket, controller }
  }
  test('a legacy hosted job keeps its route when the cascade preview is active', async () => {
    const run = vi.fn()
    vi.stubGlobal('electron', { stepCascade: { run } })
    const { pending, socket } = await start()
    socket.message({ error: { detail: 'stop' } })
    await expect(pending).rejects.toThrow('stop')
    expect(run).not.toHaveBeenCalled()
  })
  test('a saved local job cannot silently dispatch to hosted ZooKeeper', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    await expect(
      runStepConversion(
        { ...job(), backend: 'cascade' },
        'token',
        new AbortController().signal
      )
    ).rejects.toThrow('This attempt cannot resume')
    expect(FakeSocket.instances).toHaveLength(0)
  })
  test('waits for conversation assignment and submits exactly one prompt', async () => {
    const { pending, socket, controller } = await start(false)
    socket.message({ session_data: { api_call_id: 'call' } })
    socket.message({ modes_response: { default_mode: 'deep', modes: [] } })
    socket.message({ conversation_id: {} })
    socket.message({ end_of_stream: {} })
    expect(socket.sent).toHaveLength(1)
    const assigned = { conversation_id: { conversation_id: 'conversation' } }
    socket.message(assigned, true)
    socket.message(assigned)
    expect(socket.sent).toHaveLength(2)
    const rejected = expect(pending).rejects.toThrow('interrupted')
    controller.abort()
    await rejected
  })
  test.each(['edit_kcl_code', 'text_to_cad'])(
    'sends isolated source bytes and retains the final %s snapshot and notes',
    async (tool) => {
      const { pending, socket } = await start()
      expect(socket.sent[0]).toMatchObject({
        type: 'headers',
        headers: { Authorization: 'Bearer token' },
      })
      expect(socket.sent[1]).toMatchObject({
        type: 'user',
        project_id: 'local:step-conversion-job-0',
        correlation_id: expect.any(String),
        active_file: 'main.kcl',
        current_files: { 'main.kcl': [] },
        additional_files: [
          {
            name: 'part.step',
            mimetype: 'model/step',
            data: Array.from(new TextEncoder().encode('ISO-10303-21;')),
          },
        ],
      })
      expect(socket.sent[1]).not.toHaveProperty('mode')
      socket.message(
        {
          tool_output: {
            result: {
              type: tool,
              status_code: 200,
              outputs: result.files,
            },
          },
        },
        true
      )
      socket.message({ end_of_stream: { whole_response: result.summary } })
      await expect(pending).resolves.toEqual(result)
      expect(socket.readyState).toBe(3)
    }
  )
  test('a server shutdown interrupts the job before an end-of-stream response', async () => {
    const { pending, socket } = await start()
    const rejected = expect(pending).rejects.toThrow('disconnected')
    socket.message({ backend_shutdown: { reason: 'restart' } })
    await rejected
    expect(socket.readyState).toBe(3)
  })
  test('a dropped connection fails instead of treating partial output as complete', async () => {
    const { pending, socket } = await start()
    const rejected = expect(pending).rejects.toThrow('lost')
    socket.message({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: result.files,
        },
      },
    })
    socket.close()
    await rejected
  })
  test('an execution failure invalidates an earlier successful snapshot', async () => {
    const { pending, socket } = await start()
    const rejected = expect(pending).rejects.toThrow('without a KCL result')
    socket.message({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: result.files,
        },
      },
    })
    socket.message({
      tool_output: {
        result: { type: 'edit_kcl_code', status_code: 400, error: 'bad KCL' },
      },
    })
    socket.message({ end_of_stream: {} })
    await rejected
  })
  test('aborting sends cancellation and rejects the pending conversion', async () => {
    const { pending, socket, controller } = await start()
    const rejected = expect(pending).rejects.toThrow('interrupted')
    controller.abort()
    await rejected
    expect(socket.sent.at(-1)).toEqual({ type: 'system', command: 'cancel' })
  })
})
