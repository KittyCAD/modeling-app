import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { Editor } from '@src/lib/editors/registry/contract'
import { createProjectSources } from '@src/lib/projectSession/next/sources'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { effect, signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import { createExecutor } from '@src/lib/executors/executor'
import { createKclExecution } from '@src/lib/kcl/execution/executor'
import { createKclViewExecution } from '@src/lib/kcl/modeling/viewExecution'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { emptyExecState } from '@src/lang/wasm'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import { assert, beforeAll, expect, it, onTestFinished, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
function createSession() {
  const execute = vi.fn<KclSession['execute']>(async () => ({
    result: emptyExecState(),
  }))
  return {
    execute,
    dispose: vi.fn(),
    latestRequest: () => {
      const call = execute.mock.calls.at(-1)
      assert(call, 'Expected a native execution request')
      const [sources, signal, configuration] = call
      return { sources, signal, configuration }
    },
  }
}

function readFile(sources: Parameters<KclSession['execute']>[0], path: string) {
  const contents = sources.files.get(path)
  assert(contents, `Expected captured source for ${path}`)
  return new TextDecoder().decode(contents)
}

function createModelingViews(automatic = false) {
  const source = createEditorDocument('original')
  const editor = {
    ...source.document,
    id: Symbol(),
    src: signal('/main.kcl'),
    classification: signal({ languageId: 'kcl' }),
    readOnly: signal(false),
  }
  const imported = signal('original import')
  const enabled = signal(automatic)
  const settings = signal(1)
  const layout = signal<string | undefined>(undefined)
  const capture = vi.fn(
    async (text: string): Promise<KclSourceSnapshot> => ({
      src: '/main.kcl',
      files: new Map([
        ['/main.kcl', new TextEncoder().encode(text)],
        ['/import.kcl', new TextEncoder().encode(imported.peek())],
      ]),
    })
  )
  const execution = createKclExecution((text) => capture(text), imported)
  const owned = createExecutor(editor, signal([execution.capability]), () => {})
  const views = Array.from({ length: 2 }, () => {
    const machineFailure = signal<{
      error: Error
      failedSources: KclSourceSnapshot
    }>()
    const session = createSession()
    const view = createKclViewExecution(
      owned.executor,
      execution.capability,
      session,
      () => settings.value,
      () => ({ unit: settings.peek(), layout: layout.peek() }),
      () => machineFailure.value
    )
    const release = acquireKclExecutionPolicy(
      owned.executor,
      execution.capability,
      view,
      () => enabled.value,
      () => settings.value
    )
    onTestFinished(() => {
      release()
      view.dispose()
    })
    return { ...view, session, machineFailure }
  })
  onTestFinished(() => {
    owned.dispose()
    source.dispose()
  })
  return {
    ...owned,
    views,
    firstView: views[0],
    secondView: views[1],
    imported,
    enabled,
    settings,
    layout,
    capture,
    capability: execution.capability,
    edit: (text: string) =>
      source.document.dispatch({
        changes: {
          from: 0,
          to: source.document.state.doc.length,
          insert: text,
        },
      }),
  }
}

it('waits for the native result of the exact captured edit', async () => {
  const model = createModelingViews(false)
  const view = model.firstView
  await vi.waitFor(() => expect(view.state.peek().result).toBeDefined())
  const native =
    Promise.withResolvers<Awaited<ReturnType<KclSession['execute']>>>()
  view.session.execute.mockImplementationOnce(() => native.promise)
  model.edit('edited')
  await model.executor.run(model.capability)
  await vi.waitFor(() => expect(view.session.execute).toHaveBeenCalledTimes(2))
  const sources = model.executor.result(model.capability).peek().data?.sources
  assert(sources)
  let settled = false
  const pending = view
    .waitFor(sources, new AbortController().signal)
    .then((result) => {
      settled = true
      return result
    })
  await Promise.resolve()
  expect(settled).toBe(false)
  native.resolve({ result: emptyExecState() })
  expect(await pending).toBeUndefined()
})

it('returns native execution failures for a committed edit', async () => {
  const model = createModelingViews(false)
  const view = model.firstView
  await vi.waitFor(() => expect(view.state.peek().result).toBeDefined())
  const failure = new Error('Native geometry failed')
  view.session.execute.mockResolvedValueOnce(failure)
  model.edit('broken')
  await model.executor.run(model.capability)
  const sources = model.executor.result(model.capability).peek().data?.sources
  assert(sources)
  expect(await view.waitFor(sources, new AbortController().signal)).toBe(
    failure
  )
})

it('releases a pending command when its scene execution is cancelled', async () => {
  const model = createModelingViews(false)
  const view = model.firstView
  await vi.waitFor(() => expect(view.state.peek().result).toBeDefined())
  view.session.execute.mockImplementationOnce(() => new Promise(() => {}))
  model.edit('cancelled edit')
  await model.executor.run(model.capability)
  await vi.waitFor(() => expect(view.session.execute).toHaveBeenCalledTimes(2))
  const sources = model.executor.result(model.capability).peek().data?.sources
  assert(sources)
  const pending = view.waitFor(sources, new AbortController().signal)
  expect(view.cancelPending()).toBe(true)
  expect((await pending)?.message).toBe('KCL execution was cancelled.')
})

it('keeps the sketch configuration across pane changes and picks up new execution settings', async () => {
  const model = createModelingViews()
  const { session, state } = model.firstView
  await vi.waitFor(() => expect(state.peek().result).toBeDefined())
  const initial = session.latestRequest().configuration
  model.layout.value = 'Feature Tree'
  model.edit('sketch edit')
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(readFile(session.latestRequest().sources, '/main.kcl')).toBe(
      'sketch edit'
    )
  )
  expect(session.latestRequest().configuration).toEqual(initial)
  model.settings.value = 2
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(session.latestRequest().configuration).toMatchObject({ unit: 2 })
  )
})

it('renders the initial model with automation off, retaining stale geometry until an explicit request', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.views.every((view) => view.state.peek().result)).toBe(true)
  )
  expect(model.capture).toHaveBeenCalledOnce()
  const retained = model.views.map((view) => ({
    view,
    result: view.state.peek().result,
  }))
  model.edit('changed')
  model.imported.value = 'changed import'
  model.settings.value = 2
  await Promise.resolve()
  for (const { view, result } of retained) {
    expect(view.state.peek()).toMatchObject({
      stale: true,
      running: false,
      result,
    })
    expect(view.session.execute).toHaveBeenCalledOnce()
  }
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(model.views.every((view) => !view.state.peek().stale)).toBe(true)
  )
  expect(model.capture).toHaveBeenCalledTimes(2)
  for (const { session } of model.views) {
    const { sources, configuration } = session.latestRequest()
    expect(readFile(sources, '/main.kcl')).toBe('changed')
    expect(readFile(sources, '/import.kcl')).toBe('changed import')
    expect(configuration).toEqual({ unit: 2 })
  }
})

it('replays retained source and settings on recovery while automatic rendering is off', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.firstView.state.peek().result).toBeDefined()
  )
  const originalRequest = model.firstView.session.latestRequest()
  model.edit('unrequested')
  model.settings.value = 2
  model.firstView.refresh()
  await vi.waitFor(() =>
    expect(model.firstView.session.execute).toHaveBeenCalledTimes(2)
  )
  const recoveredRequest = model.firstView.session.latestRequest()
  expect(recoveredRequest.sources).toBe(originalRequest.sources)
  expect(recoveredRequest.configuration).toEqual({ unit: 1 })
  expect(model.secondView.session.execute).toHaveBeenCalledOnce()
  expect(model.capture).toHaveBeenCalledOnce()
  expect(model.firstView.state.peek().stale).toBe(true)
})

it('catches up once when automatic rendering is enabled and stops scheduling when disabled', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.secondView.state.peek().result).toBeDefined()
  )
  model.edit('latest')
  model.settings.value = 2
  model.enabled.value = true
  await vi.waitFor(() => {
    for (const view of model.views)
      expect(view.state.peek()).toMatchObject({ stale: false, running: false })
  })
  expect(model.capture).toHaveBeenCalledTimes(2)
  for (const { session } of model.views)
    expect(session.execute).toHaveBeenCalledTimes(2)
  model.enabled.value = false
  model.edit('off again')
  await Promise.resolve()
  expect(model.capture).toHaveBeenCalledTimes(2)
  expect(model.firstView.state.peek().stale).toBe(true)
})

it('cancels a queued sketch preview before it can replace a newer native edit', async () => {
  const model = createModelingViews(true)
  const { session, state } = model.firstView
  await vi.waitFor(() => expect(state.peek().result).toBeDefined())
  const pending =
    Promise.withResolvers<Awaited<ReturnType<KclSession['execute']>>>()
  session.execute.mockReturnValueOnce(pending.promise)
  model.edit('draft points')
  await vi.waitFor(() => expect(session.execute).toHaveBeenCalledTimes(2))
  const draft = session.latestRequest()

  model.edit('draft arc')
  expect(draft.signal.aborted).toBe(true)
  await vi.waitFor(() => {
    expect(readFile(session.latestRequest().sources, '/main.kcl')).toBe(
      'draft arc'
    )
    expect(state.peek()).toMatchObject({ running: false, stale: false })
  })
  const latest = state.peek().result
  pending.resolve(new Error('cancelled preview'))
  await pending.promise
  expect(state.peek().result).toBe(latest)
  expect(state.peek().error).toBeUndefined()
})

it('can render a cancelled capture again if the edit is immediately reverted', async () => {
  const model = createModelingViews(true)
  const { session, state } = model.firstView
  await vi.waitFor(() => expect(state.peek().result).toBeDefined())
  const pending =
    Promise.withResolvers<Awaited<ReturnType<KclSession['execute']>>>()
  session.execute.mockReturnValueOnce(pending.promise)
  model.edit('arc')
  await vi.waitFor(() => expect(session.execute).toHaveBeenCalledTimes(2))
  model.edit('temporary change')
  model.edit('arc')
  pending.resolve(new Error('cancelled preview'))
  await vi.waitFor(() => {
    expect(state.peek()).toMatchObject({ running: false, stale: false })
    expect(readFile(session.latestRequest().sources, '/main.kcl')).toBe('arc')
    expect(session.latestRequest().signal.aborted).toBe(false)
  })
})

it('lets native work finish against captured input when the source changes with automation off', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.secondView.state.peek().result).toBeDefined()
  )
  const pending =
    Promise.withResolvers<Awaited<ReturnType<KclSession['execute']>>>()
  model.firstView.session.execute.mockReturnValueOnce(pending.promise)
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(model.firstView.session.execute).toHaveBeenCalledTimes(2)
  )
  const { signal } = model.firstView.session.latestRequest()
  model.edit('newer')
  expect(signal.aborted).toBe(false)
  const result = emptyExecState()
  pending.resolve({ result })
  await vi.waitFor(() =>
    expect(model.firstView.state.peek()).toMatchObject({
      result,
      stale: true,
      running: false,
    })
  )
})

it('retains older geometry as stale when an explicit replacement fails', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.firstView.state.peek().result).toBeDefined()
  )
  const retained = model.firstView.state.peek().result
  model.edit('invalid')
  model.firstView.session.execute.mockResolvedValueOnce(
    new Error('Invalid KCL')
  )
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(model.firstView.state.peek()).toMatchObject({
      result: retained,
      stale: true,
      error: new Error('Invalid KCL'),
      running: false,
    })
  )
})

it('keeps the requested settings when source preparation finishes after a preference change', async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.views.every((view) => view.state.peek().result)).toBe(true)
  )
  const initialSources = model.firstView.session.latestRequest().sources
  const pending = Promise.withResolvers<typeof initialSources>()
  model.capture.mockReturnValueOnce(pending.promise)
  const requested = model.executor.run(model.capability)
  model.settings.value = 2
  pending.resolve(initialSources)
  await requested
  await vi.waitFor(() => {
    for (const { session } of model.views)
      expect(session.execute).toHaveBeenCalledTimes(2)
  })
  for (const view of model.views) {
    expect(view.session.latestRequest().configuration).toEqual({ unit: 1 })
    expect(view.state.peek().stale).toBe(true)
  }
})

it("keeps a newer request's settings while the previous native execution finishes", async () => {
  const model = createModelingViews()
  await vi.waitFor(() =>
    expect(model.views.every((view) => view.state.peek().result)).toBe(true)
  )
  const pending =
    Promise.withResolvers<Awaited<ReturnType<KclSession['execute']>>>()
  model.firstView.session.execute.mockReturnValueOnce(pending.promise)
  await model.executor.run(model.capability)
  await vi.waitFor(() =>
    expect(model.firstView.session.execute).toHaveBeenCalledTimes(2)
  )
  model.settings.value = 2
  await model.executor.run(model.capability)
  model.settings.value = 3
  pending.resolve({ result: emptyExecState() })
  await vi.waitFor(() =>
    expect(model.firstView.session.execute).toHaveBeenCalledTimes(3)
  )
  expect(model.firstView.session.latestRequest().configuration).toEqual({
    unit: 2,
  })
  expect(model.firstView.state.peek().stale).toBe(true)
})

it.each([false, true])(
  'opening an unchanged imported buffer preserves model freshness (automatic: %s)',
  async (automatic) => {
    const encode = (text: string) => new TextEncoder().encode(text)
    const projects = createProjectSessionService({
      readFile: async () =>
        encode('@settings(kclVersion = 3.0)\nexport width = 10'),
      writeFile: async () => {},
    })
    projects.openProject({
      contents: {
        name: 'Model',
        path: '/model',
        children: ['main.kcl', 'module.kcl'].map((name) => ({
          name,
          path: `/model/${name}`,
          children: null,
        })),
      },
      metadata: { title: 'Model', readWriteAccess: true },
    })
    const document = createEditorDocument(
      '@settings(kclVersion = 3.0)\nimport width from "module.kcl"\nanswer = width'
    )
    const editor = {
      ...document.document,
      id: Symbol(),
      src: signal('/model/main.kcl'),
      classification: signal({ languageId: 'kcl' }),
      readOnly: signal(false),
    }
    const documents = signal<readonly Pick<Editor, 'src' | 'contents'>[]>([
      editor,
    ])
    const sources = createProjectSources(
      () => projects,
      () => documents.value
    )
    const execution = createKclExecution(
      (contents, context) =>
        sources.capture({
          document: { src: context.src, contents },
          unnamedPath: 'main.kcl',
          signal: context.signal,
        }),
      sources.revision
    )
    const owned = createExecutor(
      editor,
      signal([execution.capability]),
      () => {}
    )
    const session = createSession()
    const view = createKclViewExecution(
      owned.executor,
      execution.capability,
      session
    )
    const release = acquireKclExecutionPolicy(
      owned.executor,
      execution.capability,
      view,
      () => automatic,
      () => undefined
    )
    const freshness: boolean[] = []
    let stop = () => {}
    try {
      await vi.waitFor(() =>
        expect(view.state.peek()).toMatchObject({
          running: false,
          stale: false,
        })
      )
      expect(session.execute).toHaveBeenCalledOnce()
      stop = effect(() => {
        freshness.push(view.state.value.stale)
      })
      const imported = signal('@settings(kclVersion = 3.0)\nexport width = 10')
      documents.value = [
        editor,
        { src: signal('/model/module.kcl'), contents: imported },
      ]
      expect(view.state.peek().stale).toBe(false)
      expect(freshness).not.toContain(true)
      await Promise.resolve()
      expect(session.execute).toHaveBeenCalledOnce()
      imported.value = '@settings(kclVersion = 3.0)\nexport width = 20'
      expect(view.state.peek().stale).toBe(true)
      if (!automatic) {
        expect(session.execute).toHaveBeenCalledOnce()
        await owned.executor.run(execution.capability)
      }
      await vi.waitFor(() => {
        expect(session.execute).toHaveBeenCalledTimes(2)
        expect(view.state.peek()).toMatchObject({
          running: false,
          stale: false,
        })
      })
      expect(
        readFile(session.latestRequest().sources, '/model/module.kcl')
      ).toContain('width = 20')
    } finally {
      stop()
      release()
      view.dispose()
      owned.dispose()
      document.dispose()
      projects.closeProject()
    }
  }
)

it('shows a command failure even with automatic rendering off, scoped to the source and scene', async () => {
  const model = createModelingViews(false)
  const { state, machineFailure } = model.firstView
  await vi.waitFor(() => expect(state.peek().result).toBeDefined())
  model.edit('bad chamfer')
  const failedSources = await model.capture('bad chamfer')
  const error = new Error('Chamfer too large')
  machineFailure.value = { failedSources, error }
  expect(state.peek()).toMatchObject({
    error,
    failedSources,
    stale: true,
    running: false,
  })
  expect(model.secondView.state.peek().error).toBeUndefined()
  model.edit('fixed')
  expect(state.peek().error).toBeUndefined()
})
