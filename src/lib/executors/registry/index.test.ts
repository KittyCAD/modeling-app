import { signal } from '@preact/signals-core'
import { contribute, Registry, slot } from 'plankton'
import { createEditorDocument } from '@src/lib/editors/document'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
  executorsService,
  type Executor,
  type ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

let registry: Registry
let capabilities: ReturnType<typeof slot>
let cleanup: (() => void)[]
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
beforeEach(async () => {
  registry = new Registry()
  capabilities = slot([])
  cleanup = []
  await registry.configure([executorsExtension, capabilities])
})
afterEach(async () => {
  await registry.dispose()
  cleanup.forEach((dispose) => dispose())
})
function openEditor(contents = 'original') {
  const backing = createEditorDocument(contents)
  cleanup.push(backing.dispose)
  const editor = {
    ...backing.document,
    get state() {
      return backing.document.state
    },
    id: Symbol(),
    src: signal('notes.md'),
    classification: signal(undefined),
    readOnly: signal(false),
  }
  return {
    editor,
    close: backing.dispose,
    edit: (text: string) =>
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: text },
      }),
  }
}
const install = (...values: ExecutorCapability[]) =>
  registry.replace(
    capabilities,
    values.map((capability) =>
      contribute(executorCapabilityFacet, () => capability)
    )
  )
const create = (editor: ReturnType<typeof openEditor>['editor']) =>
  requireSuccess(registry.required(executorsService).createExecutor(editor))

it('does no work until requested, retaining completed data when text or dependencies change', async () => {
  const revision = signal(1)
  const execute = vi.fn((contents: string) => ({
    contents,
    dependency: revision.peek(),
  }))
  const capability = defineExecutorCapability({
    id: 'analysis',
    matches: '*',
    revision,
    execute,
  })
  await install(capability)
  const source = openEditor()
  const executor = create(source.editor)
  expect(executor.result(capability).value).toMatchObject({
    running: false,
    stale: true,
    data: undefined,
  })
  expect(execute).not.toHaveBeenCalled()
  await executor.run(capability)
  expect(executor.result(capability).value).toMatchObject({
    running: false,
    stale: false,
    data: { contents: 'original', dependency: 1 },
  })
  source.edit('changed')
  revision.value = 2
  expect(executor.result(capability).value).toMatchObject({
    stale: true,
    data: { contents: 'original', dependency: 1 },
  })
  expect(execute).toHaveBeenCalledOnce()
  await executor.run(capability)
  expect(executor.result(capability).value).toMatchObject({
    stale: false,
    data: { contents: 'changed', dependency: 2 },
  })
})

it('lets a requested run finish against captured inputs after edits and renames', async () => {
  const pending = Promise.withResolvers<{ contents: string }>()
  let captured: { src: string; signal: AbortSignal } | undefined
  const capability = defineExecutorCapability({
    id: 'analysis',
    matches: '*',
    execute: (_contents, context) => {
      captured = context
      return pending.promise
    },
  })
  await install(capability)
  const source = openEditor()
  const executor = create(source.editor)
  const run = executor.run(capability)
  source.edit('newer')
  source.editor.src.value = 'renamed.kcl'
  expect(captured?.signal.aborted).toBe(false)
  expect(captured?.src).toBe('notes.md')
  pending.resolve({ contents: 'original' })
  await run
  expect(executor.result(capability).value).toMatchObject({
    stale: true,
    running: false,
    input: { src: 'notes.md', contents: 'original' },
    data: { contents: 'original' },
  })
})

it('supersedes only the requested capability and ignores late replies', async () => {
  const first = Promise.withResolvers<{ text: string }>()
  const second = Promise.withResolvers<{ text: string }>()
  const contexts: AbortSignal[] = []
  const analysis = defineExecutorCapability({
    id: 'analysis',
    matches: '*',
    execute: (_contents, context) => {
      contexts.push(context.signal)
      return contexts.length === 1 ? first.promise : second.promise
    },
  })
  const preview = defineExecutorCapability({
    id: 'preview',
    matches: '*',
    execute: (text) => ({ html: text }),
  })
  await install(analysis, preview)
  const executor = create(openEditor().editor)
  await executor.run(preview)
  const retained = executor.result(preview).value
  const old = executor.run(analysis)
  const latest = executor.run(analysis)
  expect(contexts[0].aborted).toBe(true)
  expect(contexts[1].aborted).toBe(false)
  expect(executor.result(preview).value).toEqual(retained)
  second.resolve({ text: 'latest' })
  await latest
  first.resolve({ text: 'obsolete' })
  await old
  expect(executor.output.value.get(analysis)).toEqual({ text: 'latest' })
  expect(executor.output.value.get(preview)).toEqual({ html: 'original' })
})

it('retains previous data while its replacement runs', async () => {
  const pending = Promise.withResolvers<{ text: string }>()
  let initial = true
  const capability = defineExecutorCapability({
    id: 'analysis',
    matches: '*',
    execute: () => (initial ? { text: 'first' } : pending.promise),
  })
  await install(capability)
  const source = openEditor()
  const executor = create(source.editor)
  await executor.run(capability)
  initial = false
  source.edit('second')
  const run = executor.run(capability)
  expect(executor.result(capability).value).toMatchObject({
    running: true,
    stale: true,
    data: { text: 'first' },
  })
  pending.resolve({ text: 'second' })
  await run
  expect(executor.result(capability).value).toMatchObject({
    running: false,
    stale: false,
    data: { text: 'second' },
  })
})

it('keeps failures separate and permits retrying unchanged input', async () => {
  const failed = new Error('failed')
  const capability = defineExecutorCapability({
    id: 'failure',
    matches: '*',
    execute: vi
      .fn()
      .mockRejectedValueOnce(failed)
      .mockReturnValue({ ok: true }),
  })
  const success = defineExecutorCapability({
    id: 'success',
    matches: '*',
    execute: () => ({ ok: true }),
  })
  await install(capability, success)
  const executor = create(openEditor().editor)
  await Promise.all([executor.run(capability), executor.run(success)])
  expect(executor.output.value.errors.failure).toBe(failed)
  expect(executor.output.value.get(success)).toEqual({ ok: true })
  await executor.run(capability)
  expect(executor.output.value.errors).toEqual({})
  expect(executor.result(capability).value.stale).toBe(false)
})

it('withdraws a capability and cancels its work without confusing a replacement with the same ID', async () => {
  const pending = Promise.withResolvers<{ html: string }>()
  let signal: AbortSignal | undefined
  const first = defineExecutorCapability({
    id: 'preview',
    matches: '*',
    execute: (_text, context) => {
      signal = context.signal
      return pending.promise
    },
  })
  const replacement = defineExecutorCapability({
    id: 'preview',
    matches: '*',
    execute: () => ({ count: 42 }),
  })
  await install(first)
  const executor = create(openEditor().editor)
  const run = executor.run(first)
  await install(replacement)
  expect(signal?.aborted).toBe(true)
  await executor.run(replacement)
  pending.resolve({ html: 'obsolete' })
  await run
  expect(executor.output.value.get(first)).toBeUndefined()
  expect(executor.output.value.get(replacement)).toEqual({ count: 42 })
})

it('shares leased executors but leaves explicitly created ones independent', async () => {
  const capability = defineExecutorCapability({
    id: 'echo',
    matches: '*',
    execute: (text) => ({ text }),
  })
  await install(capability)
  const source = openEditor()
  const service = registry.required(executorsService)
  const first = requireSuccess(service.acquireExecutor(source.editor))
  const second = requireSuccess(service.acquireExecutor(source.editor))
  const independent = create(source.editor)
  expect(first.executor).toBe(second.executor)
  await independent.run(capability)
  expect(first.executor.output.value.get(capability)).toBeUndefined()
  first.release()
  expect(service.executors.value).toContain(second.executor)
  second.release()
  expect(service.executors.value).toEqual([independent])
  source.close()
  expect(service.executors.value).toEqual([])
})

it.each(['createExecutor', 'acquireExecutor'] as const)(
  'rejects %s for a closed editor',
  (method) => {
    const source = openEditor()
    source.close()
    expect(registry.required(executorsService)[method](source.editor)).toEqual(
      new Error('The editor is closed')
    )
    expect(registry.required(executorsService).executors.value).toEqual([])
  }
)

it.each(['executor', 'editor', 'registry'])(
  'cancels requested work when its %s closes',
  async (owner) => {
    const pending = Promise.withResolvers<{ ready: boolean }>()
    let signal: AbortSignal | undefined
    const capability = defineExecutorCapability({
      id: 'pending',
      matches: '*',
      execute: (_text, context) => {
        signal = context.signal
        return pending.promise
      },
    })
    await install(capability)
    const source = openEditor()
    const executor = create(source.editor)
    const run = executor.run(capability)
    if (owner === 'executor')
      registry.required(executorsService).closeExecutor(executor.id)
    if (owner === 'editor') source.close()
    if (owner === 'registry') await registry.dispose()
    expect(signal?.aborted).toBe(true)
    const output = executor.output.value
    pending.resolve({ ready: true })
    await run
    expect(executor.output.value).toBe(output)
    await executor.run(capability)
    expect(executor.output.value.get(capability)).toBeUndefined()
  }
)

it('shares a typed request and releases only the withdrawn reader', async () => {
  const pending = Promise.withResolvers<{ count: number }>()
  const execute = vi.fn(() => pending.promise)
  const source = defineExecutorCapability({
    id: 'source',
    matches: '*',
    execute,
  })
  const reader = (id: string) =>
    defineExecutorCapability({
      id,
      matches: '*',
      async execute(_, { requireResult }) {
        const result = await requireResult(source)
        return result instanceof Error ? result : { doubled: result.count * 2 }
      },
    })
  const a = reader('a')
  const b = reader('b')
  await install(source, a, b)
  const executor = create(openEditor().editor)
  const first = executor.run(a)
  const second = executor.run(b)
  await install(source, b)
  await first
  expect(executor.result(source).peek().running).toBe(true)
  pending.resolve({ count: 21 })
  await second
  expect(executor.result(b).peek().data).toEqual({ doubled: 42 })
  await executor.run(b)
  expect(execute).toHaveBeenCalledOnce()
  expect(executor.result(a).peek().data).toBeUndefined()
})

it.each([true, false])(
  'only cancels work owned by the last reader (explicit run: %s)',
  async (explicit) => {
    const pending = Promise.withResolvers<{ ready: boolean }>()
    let request: AbortSignal | undefined
    const source = defineExecutorCapability({
      id: 'source',
      matches: '*',
      execute(_, { signal }) {
        request = signal
        return pending.promise
      },
    })
    const reader = defineExecutorCapability({
      id: 'reader',
      matches: '*',
      execute: (_, { requireResult }) => requireResult(source),
    })
    await install(source, reader)
    const executor = create(openEditor().editor)
    const run = explicit ? executor.run(source) : undefined
    const read = executor.run(reader)
    await install(source)
    await read
    expect(request?.aborted).toBe(!explicit)
    pending.resolve({ ready: true })
    await run
    expect(executor.result(source).peek().data?.ready).toBe(
      explicit ? true : undefined
    )
  }
)

it('rejects an indirect cycle before either computation can deadlock', async () => {
  const a: ExecutorCapability = {
    id: 'a',
    matches: '*',
    execute: (_, ctx) => ctx.requireResult(b),
  }
  const b: ExecutorCapability = {
    id: 'b',
    matches: '*',
    execute: (_, ctx) => ctx.requireResult(a),
  }
  await install(a, b)
  const executor = create(openEditor().editor)
  await executor.run(a)
  expect(executor.result(a).peek().error?.message).toContain('Cyclic')
  expect(executor.output.peek().running).toBe(false)
})

it('rejects a dependency that changed while the reader waited', async () => {
  const pending = Promise.withResolvers<{ count: number }>()
  const revision = signal(0)
  const source = defineExecutorCapability({
    id: 'source',
    matches: '*',
    revision,
    execute: () => pending.promise,
  })
  const reader = defineExecutorCapability({
    id: 'reader',
    matches: '*',
    revision,
    execute: (_, ctx) => ctx.requireResult(source),
  })
  await install(source, reader)
  const executor = create(openEditor().editor)
  const read = executor.run(reader)
  revision.value++
  pending.resolve({ count: 1 })
  await read
  expect(executor.result(reader).peek().error?.message).toContain(
    'no longer current'
  )
  expect(executor.result(reader).peek().stale).toBe(true)
})

function testResource() {
  const dispose = vi.fn()
  const acquire = vi.fn(
    (
      _executor: Executor,
      onDispose: (close: () => void) => void
    ): { identity: symbol } | Error => {
      onDispose(dispose)
      return { identity: Symbol() }
    }
  )
  const capability = defineExecutorCapability({
    id: 'live',
    matches: '*',
    acquire,
    execute: () => ({ count: 1 }),
  })
  return { capability, acquire, dispose }
}

it.each([0, 1])(
  'shares on demand until the last release (first reader %i)',
  async (first) => {
    const { capability, acquire, dispose } = testResource()
    await install(capability)
    const editor = openEditor().editor
    const service = registry.required(executorsService)
    const a = requireSuccess(service.acquireExecutor(editor))
    const b = requireSuccess(service.acquireExecutor(editor))
    a.executor.input(capability).peek()
    b.executor.result(capability).peek()
    expect(a.executor.currentResource(capability)).toBeUndefined()
    expect(acquire).not.toHaveBeenCalled()
    const readers = [a, b].map(({ executor }) =>
      requireSuccess(executor.retain(capability))
    )
    expect(readers[0].resource.identity).toBe(readers[1].resource.identity)
    expect(acquire).toHaveBeenCalledOnce()
    readers[first].release()
    readers[first].release()
    expect(dispose).not.toHaveBeenCalled()
    readers[1 - first].release()
    expect(dispose).toHaveBeenCalledOnce()
    a.release()
    b.release()
    expect(dispose).toHaveBeenCalledOnce()
  }
)

it.each([true, false])(
  'an operation holds its own resource through completion (mounted: %s)',
  async (mounted) => {
    const { capability, acquire, dispose } = testResource()
    const pending = Promise.withResolvers<number>()
    const reader = defineExecutorCapability({
      id: 'consumer',
      matches: '*',
      async execute(_, ctx) {
        const live = ctx.borrow(capability)
        if (live instanceof Error) return live
        const data = await ctx.requireResult(capability)
        if (data instanceof Error) return data
        return { count: data.count + (await pending.promise) }
      },
    })
    await install(capability, reader)
    const executor = create(openEditor().editor)
    const owner = mounted && requireSuccess(executor.retain(capability))
    const request = executor.run(reader)
    if (owner) owner.release()
    expect(acquire).toHaveBeenCalledOnce()
    expect(dispose).not.toHaveBeenCalled()
    pending.resolve(2)
    await request
    expect(executor.result(reader).peek().data?.count).toBe(3)
    expect(dispose).toHaveBeenCalledOnce()
    expect(executor.currentResource(capability)).toBeUndefined()
  }
)

it('isolates independent executors and reopened paths', async () => {
  const { capability, dispose } = testResource()
  await install(capability)
  const doc = openEditor()
  const a = create(doc.editor)
  const b = create(doc.editor)
  const first = requireSuccess(a.retain(capability))
  const second = requireSuccess(b.retain(capability))
  expect(first.resource).not.toBe(second.resource)
  doc.close()
  expect(dispose).toHaveBeenCalledTimes(2)
  const reopened = create(openEditor().editor)
  const next = requireSuccess(reopened.retain(capability))
  first.release()
  second.release()
  expect(reopened.currentResource(capability)).toBe(next.resource)
  expect(a.retain(capability)).toBeInstanceOf(Error)
  next.release()
  expect(dispose).toHaveBeenCalledTimes(3)
})

it.each(['throw', 'return'])(
  'rolls back partial acquisition on %s and allows retry',
  async (failure) => {
    const { capability, acquire, dispose } = testResource()
    acquire.mockImplementationOnce((_, onDispose) => {
      onDispose(dispose)
      const error = new Error('setup failed')
      if (failure === 'throw') throw error
      return error
    })
    await install(capability)
    const executor = create(openEditor().editor)
    expect(executor.retain(capability)).toEqual(new Error('setup failed'))
    expect(dispose).toHaveBeenCalledOnce()
    requireSuccess(executor.retain(capability)).release()
    expect(dispose).toHaveBeenCalledTimes(2)
  }
)

it.each(['withdrawal', 'editor', 'registry'])(
  'cancels borrowers on %s and ignores late work',
  async (owner) => {
    const { capability, dispose } = testResource()
    const pending = Promise.withResolvers<{ count: number }>()
    let signal: AbortSignal | undefined
    const reader = defineExecutorCapability({
      id: 'consumer',
      matches: '*',
      execute(_, ctx) {
        signal = ctx.signal
        const live = ctx.borrow(capability)
        return live instanceof Error ? live : pending.promise
      },
    })
    await install(capability, reader)
    const doc = openEditor()
    const executor = create(doc.editor)
    const area = requireSuccess(executor.retain(capability))
    const request = executor.run(reader)
    if (owner === 'withdrawal') await install(testResource().capability, reader)
    if (owner === 'editor') doc.close()
    if (owner === 'registry') await registry.dispose()
    await request
    expect(signal?.aborted).toBe(true)
    expect(dispose).toHaveBeenCalledOnce()
    area.release()
    pending.resolve({ count: 42 })
    await pending.promise
    expect(executor.result(reader).peek().data).toBeUndefined()
    expect(dispose).toHaveBeenCalledOnce()
  }
)

it('shares one failure and retries it once on subsequent demand', async () => {
  const failure = new Error('temporary')
  const execute = vi
    .fn<() => Error | { ready: boolean }>(() => ({ ready: true }))
    .mockReturnValueOnce(failure)
  const source = defineExecutorCapability({
    id: 'source',
    matches: '*',
    execute,
  })
  const reader = (id: string) =>
    defineExecutorCapability({
      id,
      matches: '*',
      execute: (_, ctx) => ctx.requireResult(source),
    })
  const a = reader('a')
  const b = reader('b')
  await install(source, a, b)
  const executor = create(openEditor().editor)
  await Promise.all([executor.run(a), executor.run(b)])
  expect(execute).toHaveBeenCalledOnce()
  expect(executor.result(a).peek().error).toBe(failure)
  expect(executor.result(b).peek().error).toBe(failure)
  await Promise.all([executor.run(a), executor.run(b)])
  expect(execute).toHaveBeenCalledTimes(2)
  expect(executor.result(a).peek().data?.ready).toBe(true)
  expect(executor.result(b).peek().data?.ready).toBe(true)
})

it('settles waiting readers when an upstream contribution is withdrawn and replaced', async () => {
  const pending = Promise.withResolvers<{ count: number }>()
  const original = defineExecutorCapability({
    id: 'source',
    matches: '*',
    execute: () => pending.promise,
  })
  const replacement = defineExecutorCapability({
    id: 'source',
    matches: '*',
    execute: () => ({ count: 2 }),
  })
  const reader = defineExecutorCapability({
    id: 'reader',
    matches: '*',
    execute: (_, ctx) => ctx.requireResult(original),
  })
  await install(original, reader)
  const executor = create(openEditor().editor)
  const read = executor.run(reader)
  await install(replacement, reader)
  await read
  expect(executor.result(reader).peek().error?.message).toContain('source')
  await executor.run(replacement)
  pending.resolve({ count: 1 })
  await executor.run(reader)
  expect(executor.result(reader).peek().error?.message).toContain(
    'Cannot request source'
  )
  expect(executor.result(replacement).peek().data?.count).toBe(2)
})
