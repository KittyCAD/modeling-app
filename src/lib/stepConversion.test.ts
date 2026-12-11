import { decode, encode } from '@msgpack/msgpack'
import {
  type ConversionStorage,
  canClearStepConversion,
  canRemoveStepConversion,
  conversionStorage,
  runStepConversion,
  StepCancellationUnconfirmedError,
  type StepConversion,
  StepConversionQueue,
  validateConversionFiles,
} from '@src/lib/stepConversion'
import { IDBFactory } from 'fake-indexeddb'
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
    get: vi.fn(async (id, owner) => {
      const item = saved.get(id)
      return item?.ownerId === owner ? item : undefined
    }),
    load: vi.fn(async (owner) =>
      [...saved.values()].filter((item) => item.ownerId === owner)
    ),
    put: vi.fn(async (item, create, expected) => {
      const current = saved.get(item.id)
      if (!create && current?.ownerId !== item.ownerId) {
        return false
      }
      if (
        expected &&
        (expected.status !== current?.status ||
          (expected.revision ?? 0) !== (current?.revision ?? 0))
      ) {
        return false
      }
      saved.set(item.id, item)
      return true
    }),
    clear: vi.fn(async (item, removeWaiting) => {
      const current = saved.get(item.id)
      if (!current) {
        return
      }
      if (
        current.ownerId !== item.ownerId ||
        current.status !== item.status ||
        current.attempts !== item.attempts ||
        !(removeWaiting
          ? canRemoveStepConversion(current)
          : canClearStepConversion(current))
      ) {
        throw new Error('This conversion has changed and could not be cleared.')
      }
      saved.delete(item.id)
    }),
  }
}

describe('application-owned STEP conversion queue', () => {
  test('reconciles a cancellation received while another window is loading its older snapshot', async () => {
    const running = { ...job('running'), worker: 'active-window', attempts: 1 }
    const storage = memory([running])
    const loaded = deferred<StepConversion[]>()
    let changed: ((id: string) => void) | undefined
    storage.connect = async (_owner, listener) => {
      changed = listener
      return {
        id: 'observing-window',
        liveWorkers: async () => new Set([running.worker, 'observing-window']),
        waitForClose: async () => {},
        notify: () => {},
        close: () => {},
      }
    }
    vi.mocked(storage.load).mockReturnValueOnce(loaded.promise)
    const runner = vi.fn()
    const queue = new StepConversionQueue(storage, runner)
    const configuring = queue.configure('owner', 'token')
    await vi.waitFor(() => expect(storage.load).toHaveBeenCalledOnce())
    const stopped = { ...running, status: 'canceled' as const, revision: 2 }
    await storage.put(stopped, false, running)
    changed?.(running.id)
    loaded.resolve([running])
    await configuring
    expect(queue.getSnapshot()).toEqual([stopped])
    expect(runner).not.toHaveBeenCalled()
  })
  test.each(['remove', 'cancel', 'unconfirmed'] as const)(
    'retains previously generated KCL when stopping verification: %s',
    async (action) => {
      const previous = {
        ...job('completed'),
        attempts: 1,
        backend: 'cascade' as const,
        allowFallback: true,
        files: result.files,
        savedPath: '/original/converted/main.kcl',
      }
      const storage = memory([previous])
      const active = deferred<typeof result>()
      const runner = vi.fn().mockReturnValue(active.promise)
      const queue = new StepConversionQueue(storage, runner)
      await queue.configure('owner', 'token')
      if (action === 'remove') {
        await queue.enqueue('/other', source())
      }
      await queue.verifyNative(previous.id)
      if (action === 'remove') {
        expect((await storage.get(previous.id, 'owner'))?.status).toBe('queued')
        await queue.remove(previous.id)
        active.resolve(result)
      } else {
        await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce())
        await queue.cancel(previous.id)
        expect((await storage.get(previous.id, 'owner'))?.files).toEqual(
          result.files
        )
        if (action === 'unconfirmed') {
          active.reject(
            new StepCancellationUnconfirmedError('Check the original run.')
          )
        } else {
          active.resolve(result)
        }
      }
      await vi.waitFor(() =>
        expect(
          queue.getSnapshot().find((item) => item.id === previous.id)?.status
        ).toBe('completed')
      )
      expect(await storage.get(previous.id, 'owner')).toMatchObject({
        files: previous.files,
        savedPath: previous.savedPath,
        verifyNativeOnly: false,
        error: action === 'unconfirmed' ? 'Check the original run.' : undefined,
      })
      expect(runner).toHaveBeenCalledOnce()
    }
  )
  test.each([false, true])(
    'another window can remove queued work and track a live cancellation, worker closes: %s',
    async (closed) => {
      vi.stubGlobal('indexedDB', new IDBFactory())
      const windows = new Map<
        string,
        {
          owner: string
          change: (id: string) => void
          closed: ReturnType<typeof deferred<undefined>>
        }
      >()
      const storage: ConversionStorage = {
        ...conversionStorage,
        connect: async (owner, change) => {
          const id = crypto.randomUUID()
          const lifetime = deferred<undefined>()
          windows.set(id, { owner, change, closed: lifetime })
          return {
            id,
            liveWorkers: async () => new Set(windows.keys()),
            async waitForClose(worker) {
              await windows.get(worker)?.closed.promise
            },
            notify(jobId) {
              for (const [key, target] of windows) {
                if (key !== id && owner === target.owner) {
                  target.change(jobId)
                }
              }
            },
            close() {
              windows.delete(id)
              lifetime.resolve(undefined)
            },
          }
        },
      }
      const active = deferred<typeof result>()
      const runner = vi.fn().mockReturnValue(active.promise)
      const owner = new StepConversionQueue(storage, runner)
      const observerRunner = vi.fn()
      const observer = new StepConversionQueue(storage, observerRunner)
      try {
        await owner.configure('owner', 'token-A')
        await owner.enqueue('/first', source())
        await owner.enqueue('/second', source())
        await observer.configure('owner', 'token-B')
        const [first, second] = owner.getSnapshot()
        expect(
          observer
            .getSnapshot()
            .map((item) => item.status)
            .sort()
        ).toEqual(['queued', 'running'])
        await observer.remove(second.id)
        await observer.cancel(first.id)
        const signal = runner.mock.calls[0][2] as AbortSignal
        await vi.waitFor(() => expect(signal.aborted).toBe(true))
        expect(await storage.get(second.id, 'owner')).toBeUndefined()
        expect(
          observer.getSnapshot().find((item) => item.id === first.id)?.status
        ).toBe('canceling')
        if (closed) {
          await owner.configure('', '')
        } else {
          active.resolve(result)
        }
        await vi.waitFor(() =>
          expect(
            observer.getSnapshot().find((item) => item.id === first.id)?.status
          ).toBe('canceled')
        )
        const finished = await storage.get(first.id, 'owner')
        expect(finished?.error).toEqual(
          closed
            ? expect.stringContaining('before the stop was confirmed')
            : undefined
        )
        expect(observerRunner).not.toHaveBeenCalled()
        await observer.clear(first.id)
        active.resolve(result)
        expect(await storage.load('owner')).toEqual([])
        expect(runner).toHaveBeenCalledTimes(1)
      } finally {
        await observer.configure('', '')
        await owner.configure('', '')
        vi.unstubAllGlobals()
      }
    }
  )
  test('a transient failure to persist acknowledged cancellation can still be cleared', async () => {
    const active = deferred<typeof result>()
    const runner = vi.fn().mockReturnValue(active.promise)
    const storage = memory()
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    await queue.enqueue('/first', source())
    const { id } = queue.getSnapshot()[0]
    await queue.cancel(id)
    vi.mocked(storage.put)
      .mockRejectedValueOnce(new Error('Disk busy'))
      .mockRejectedValueOnce(new Error('Disk busy'))
    active.resolve(result)
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('canceled')
    )
    expect((await storage.get(id, 'owner'))?.status).toBe('canceling')
    await queue.clear(id)
    expect(await storage.get(id, 'owner')).toBeUndefined()
  })
  test('removes queued work before dispatch and an approval request before charging', async () => {
    const active = deferred<typeof result>()
    const runner = vi
      .fn()
      .mockReturnValueOnce(active.promise)
      .mockResolvedValue(result)
    const storage = memory([job('needs-credits')])
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    await queue.enqueue('/first', source())
    await queue.enqueue('/waiting', source())
    const [approval, running, waiting] = queue.getSnapshot()
    await queue.cancel(waiting.id)
    await queue.remove(running.id)
    expect((runner.mock.calls[0][2] as AbortSignal).aborted).toBe(false)
    const gate = deferred<undefined>()
    const clear = storage.clear
    storage.clear = async (item, remove) => {
      await gate.promise
      await clear(item, remove)
    }
    const deleting = Promise.all([
      queue.remove(waiting.id),
      queue.remove(approval.id),
    ])
    const approve = queue.approveFallback(approval.id)
    active.resolve(result)
    await vi.waitFor(() =>
      expect(
        queue.getSnapshot().find((item) => item.id === running.id)?.status
      ).toBe('completed')
    )
    gate.resolve(undefined)
    await Promise.all([deleting, approve])
    expect((await storage.load('owner')).map((item) => item.id)).toEqual([
      running.id,
    ])
    expect(runner).toHaveBeenCalledTimes(1)
  })
  test.each([false, true])(
    'persists cancellation, waits for the runner and captures uncertainty %s',
    async (unconfirmed) => {
      const active = deferred<typeof result>()
      const runner = vi
        .fn()
        .mockReturnValueOnce(active.promise)
        .mockResolvedValue(result)
      const storage = memory()
      const queue = new StepConversionQueue(storage, runner)
      await queue.configure('owner', 'token')
      await queue.enqueue('/first', source())
      await queue.enqueue('/second', source())
      const [first, second] = queue.getSnapshot()
      const signal = runner.mock.calls[0][2] as AbortSignal
      vi.mocked(storage.put).mockRejectedValueOnce(new Error('Storage busy'))
      await expect(queue.cancel(first.id)).rejects.toThrow('Storage busy')
      expect(signal.aborted).toBe(false)
      await queue.cancel(first.id)
      expect(signal.aborted).toBe(true)
      expect((await storage.get(first.id, 'owner'))?.status).toBe('canceling')
      await queue.clear(first.id)
      expect(runner).toHaveBeenCalledTimes(1)
      if (unconfirmed) {
        active.reject(
          new StepCancellationUnconfirmedError('Check the original run.')
        )
      } else {
        active.resolve(result)
      }
      await vi.waitFor(() =>
        expect(
          queue.getSnapshot().find((item) => item.id === second.id)?.status
        ).toBe('completed')
      )
      const canceled = await storage.get(first.id, 'owner')
      expect(canceled?.status).toBe('canceled')
      expect(canceled?.files).toBeUndefined()
      expect(canceled?.error).toBe(
        unconfirmed ? 'Check the original run.' : undefined
      )
      expect(runner).toHaveBeenCalledTimes(2)
      await queue.clear(first.id)
      expect(await storage.get(first.id, 'owner')).toBeUndefined()
    }
  )
  test('recovers an orphaned cancel request as unconfirmed and keeps canceled history on restart', async () => {
    const storage = memory([
      job('canceling'),
      { ...job('canceled'), id: 'finished', error: 'Check your run.' },
    ])
    const runner = vi.fn()
    const queue = new StepConversionQueue(storage, runner)
    await queue.configure('owner', 'token')
    expect(await storage.get('job', 'owner')).toMatchObject({
      status: 'canceled',
      error: expect.stringContaining('before the stop was confirmed'),
    })
    expect(queue.getSnapshot()[1].error).toBe('Check your run.')
    expect(runner).not.toHaveBeenCalled()
  })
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
    for (const item of [verified, failed, verify, waiting, other]) {
      await queue.clear(item.id)
    }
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
  test('persists the in-memory paid result when disk space becomes available again', async () => {
    const storage = memory()
    const queue = new StepConversionQueue(storage, async () => {
      vi.mocked(storage.put).mockRejectedValueOnce(new Error('Storage full'))
      return result
    })
    await queue.configure('owner', 'token')
    await queue.enqueue('/project', source())
    await vi.waitFor(() =>
      expect(queue.getSnapshot()[0].status).toBe('completed')
    )
    const { id } = queue.getSnapshot()[0]
    expect((await storage.get(id, 'owner'))?.status).toBe('running')
    await queue.savePath(id, '/project/converted/main.kcl')
    expect(await storage.get(id, 'owner')).toMatchObject({
      status: 'completed',
      savedPath: '/project/converted/main.kcl',
      ...result,
    })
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
  test('retains ownership until the desktop worker actually stops after accepting cancellation', async () => {
    const worker = deferred<typeof result>()
    const run = vi.fn(() => worker.promise)
    const cancel = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('electron', { stepCascade: { run, cancel } })
    const controller = new AbortController()
    const pending = runStepConversion(
      { ...job(), backend: 'cascade' },
      'token',
      controller.signal
    )
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    controller.abort()
    expect(cancel).toHaveBeenCalledWith('job')
    const stopped = expect(pending).rejects.toThrow(
      'STEP conversion interrupted.'
    )
    worker.reject(
      new Error(
        "Error invoking remote method 'step-cascade.run': Error: STEP conversion interrupted."
      )
    )
    await stopped
  })
  test.each(['unreachable', 'timeout', 'kill failure'])(
    'reports unconfirmed cancellation on desktop %s',
    async (failure) => {
      vi.useFakeTimers()
      const worker = deferred<typeof result>()
      const run = vi.fn(() => worker.promise)
      const cancel = vi.fn(async () => {
        if (failure === 'unreachable') {
          throw new Error('IPC disconnected')
        }
      })
      vi.stubGlobal('electron', { stepCascade: { run, cancel } })
      const controller = new AbortController()
      const pending = runStepConversion(
        { ...job(), backend: 'cascade' },
        'token',
        controller.signal
      )
      await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
      const rejected = expect(pending).rejects.toBeInstanceOf(
        StepCancellationUnconfirmedError
      )
      controller.abort()
      if (failure === 'timeout') {
        await vi.advanceTimersByTimeAsync(15000)
      }
      if (failure === 'kill failure') {
        worker.reject(
          new Error(
            'Could not confirm that all STEP conversion processes stopped.'
          )
        )
      }
      await rejected
    }
  )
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
    socket.message({ info: { text: 'Message canceled by user.' } })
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
  test('canceling before submission never sends the STEP, even on a late assignment', async () => {
    const { pending, socket, controller } = await start(false)
    const rejected = expect(pending).rejects.toThrow('interrupted')
    controller.abort()
    socket.onopen?.()
    socket.message({ conversation_id: { conversation_id: 'late' } })
    await rejected
    expect(socket.sent.map((item) => item.type)).toEqual(['headers'])
  })
  test('waits for the hosted cancellation acknowledgment and ignores late outputs', async () => {
    const { pending, socket, controller } = await start()
    const rejected = expect(pending).rejects.toThrow('interrupted')
    controller.abort()
    expect(socket.sent.at(-1)).toEqual({ type: 'system', command: 'cancel' })
    expect(socket.readyState).toBe(FakeSocket.OPEN)
    socket.message({ info: { text: 'Unrelated status' } })
    socket.message({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: result.files,
        },
      },
    })
    expect(socket.readyState).toBe(FakeSocket.OPEN)
    socket.message({ info: { text: 'Message canceled by user.' } }, true)
    await rejected
    expect(socket.readyState).toBe(3)
  })
  test('settles after losing the hosted cancellation acknowledgment', async () => {
    vi.useFakeTimers()
    const { pending, socket, controller } = await start()
    const rejected = expect(pending).rejects.toThrow(
      'did not confirm cancellation'
    )
    controller.abort()
    await vi.advanceTimersByTimeAsync(5000)
    await rejected
    expect(socket.readyState).toBe(3)
  })
  test('settles even if the socket rejects the cancel frame', async () => {
    const { pending, socket, controller } = await start()
    vi.spyOn(socket, 'send').mockImplementationOnce(() => {
      throw new Error('closing')
    })
    const rejected = expect(pending).rejects.toThrow(
      'did not confirm cancellation'
    )
    controller.abort()
    await rejected
    expect(socket.readyState).toBe(3)
  })
})
