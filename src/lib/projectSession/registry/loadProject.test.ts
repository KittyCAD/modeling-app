import { projectSettingsService } from '@src/lib/settings/registry/contract'
import workspaceItems from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { tabScopeFacet } from '@src/lib/workspaces/registry/tabScopes'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import {
  chatDestination,
  type ChatProject,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { testNavigation } from '@src/test-setup/navigation'
import { restoreVisit, visitFor } from '@src/lib/navigation/visit'
import { entryFor } from '@src/lib/navigation/entry'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { routerService } from '@src/lib/navigation/registry/contract'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'
import { signal } from '@preact/signals-core'
import * as environmentModule from '@src/env'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { App } from '@src/lib/app'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { saveExtension } from '@src/lib/save/registry'
import {
  editorOnSaveFacet,
  editorSaveService,
} from '@src/lib/save/registry/contract'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import type * as FsZdsModule from '@src/lib/fs-zds'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { PATHS } from '@src/lib/navigation/paths'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import {
  getProjectContents,
  readProject,
} from '@src/lib/projectSession/next/utils'
import projectSessionExtension, {
  createProjectSessionExtension,
} from '@src/lib/projectSession/registry'
import { openProject } from '@src/lib/projectSession/registry/openProject'
import { loadProject } from '@src/lib/projectSession/registry/loadProject'
import * as canvas from '@src/lib/projectSession/next/projectViewLoader'
import { redirect } from '@src/lib/navigation/navigation'
import { loadAndValidateSettings } from '@src/lib/settings/settingsUtils'
import { contribute, factory, provide, Registry } from 'plankton'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

vi.mock('@src/lib/fs-zds', async (importOriginal) => ({
  ...(await importOriginal<typeof FsZdsModule>()),
  default: (await import('@chainner/node-path')).posix,
}))

// Transitive loader imports reach this wrapper even though redirects never use
// Wasm. Unit tests run without the generated Wasm JavaScript or binary.
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/projectSession/next/ProjectView', () => ({}))

// Keep application bootstrap and Wasm out of this route regression test.
vi.mock('@src/lib/app', () => ({
  App: class {
    static getDefaultSystems() {
      return {}
    }
    registry = {
      get: vi.fn(),
      required: vi.fn(),
      optional: vi.fn(),
    }
    settings = {
      actor: { send: vi.fn() },
      get: () => ({
        app: {
          libraries: {
            current: [],
          },
        },
      }),
    }
    closeProject = vi.fn()
    closeLegacyProject = vi.fn()
    projectLibraries = { refreshProjects: vi.fn(async () => undefined) }
    singletons = {
      kclManager: {
        wasmInstancePromise: Promise.resolve({}),
      },
    }
  },
}))
vi.mock('@src/lib/settings/settingsUtils', () => ({
  loadAndValidateSettings: vi.fn(() =>
    Promise.reject(new Error('Unexpected project lookup for a legacy bookmark'))
  ),
}))
vi.mock('@src/lib/projectSession/next/utils', () => ({
  getProjectContents: vi.fn(),
  readProject: vi.fn(),
}))
const prepareSettings = vi.fn(
  async (_target: ProjectSettingsTarget, _signal: AbortSignal) => ({
    applyToSession: vi.fn(
      (_lifetime: AbortSignal): Error | undefined => undefined
    ),
  })
)
describe('local directory loader', () => {
  let registry: Registry
  beforeAll(async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
  })
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => registry?.dispose())
  async function setup(withSaving = false, onSave?: () => Promise<undefined>) {
    const app = new App(App.getDefaultSystems())
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      ...(withSaving ? [saveExtension] : []),
      ...(onSave
        ? [
            contribute(editorOnSaveFacet, () => ({
              id: 'persist',
              matches: '*' as const,
              onSave,
            })),
          ]
        : []),
      projectSessionExtension,
      provide(projectSettingsService, { prepare: prepareSettings }),
    ])
    const projectSession = registry.required(projectSessionService)
    const openProject = vi.fn(projectSession.openProject)
    const sessions = {
      ...projectSession,
      openProject,
    }
    const operations = {
      readFile: vi.fn(async () => new TextEncoder().encode('file contents')),
    }
    vi.spyOn(app.registry, 'optional').mockImplementation((token) =>
      Object.is(token, projectSessionService)
        ? sessions
        : registry.optional(token)
    )
    const required = vi
      .spyOn(app.registry, 'required')
      .mockImplementation(registry.required.bind(registry))
      .mockReturnValueOnce(operations)
      .mockReturnValueOnce(sessions)
    const data: Project = {
      contents: {
        name: 'empty',
        path: '/projects/empty',
        children: [],
      },
      metadata: {
        title: 'Empty',
        readWriteAccess: false,
      },
    }
    const closeProject = vi.spyOn(app, 'closeProject')
    return {
      app,
      openProject,
      closeProject,
      data,
      operations,
      required,
      sessions,
      editors: registry.required(editorsService),
    }
  }
  it('reopens the edited buffer while its local save is still pending', async () => {
    const pending = Promise.withResolvers<undefined>()
    const persist = vi.fn(() => pending.promise)
    const { app, data, sessions, operations, editors } = await setup(
      true,
      persist
    )
    const { path } = data.contents
    const file = { name: 'main.kcl', path: path + '/main.kcl', children: null }
    data.contents.children = [file]
    const session = sessions.openProject(data)
    const release = sessions.retain(session)
    if (release instanceof Error) throw release
    onTestFinished(release)
    const editor = editors.openEditor(file.path, 'width = 1', session)
    if (editor instanceof Error) throw editor
    editor.dispatch({ changes: { from: 8, to: 9, insert: '2' } })
    const saving = registry.required(editorSaveService)
    const write = saving.save(editor)
    try {
      await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce())
      const returning = openProject(app, {
        source: { type: 'local', path },
        target: { kind: 'file', path: file.name },
        signal: new AbortController().signal,
      })
      await vi.waitFor(() =>
        expect(editors.areaGroups.peek()[0]?.editor).toBe(editor)
      )
      await expect(returning).resolves.toBe(session)
      expect(saving.state(editor).peek().saving).toBe(true)
      expect(editor.contents.peek()).toBe('width = 2')
      expect(operations.readFile).not.toHaveBeenCalled()
    } finally {
      pending.resolve(undefined)
      await expect(write).resolves.toBeUndefined()
    }
    expect(saving.state(editor).peek().dirty).toBe(false)
  })
  it('adopts a background edit at the same path while returning to a saved chat', async () => {
    const { app, data, sessions, operations, editors } = await setup(true)
    const { path } = data.contents
    const file = { name: 'main.kcl', path: path + '/main.kcl', children: null }
    data.contents.children = [file]
    const retained = sessions.openProject(data)
    const release = sessions.retain(retained)
    if (release instanceof Error) throw release
    onTestFinished(release)
    sessions.suspend()
    vi.mocked(getProjectContents).mockResolvedValueOnce(data.contents)
    const saving = registry.required(editorSaveService)
    let disk = 'width = 1'
    const background = openingEdits(
      retained,
      {
        applyEdits: async () => {
          disk = 'width = 2'
        },
      },
      editors,
      saving
    )
    const reading = Promise.withResolvers<undefined>()
    const resume = Promise.withResolvers<undefined>()
    operations.readFile.mockImplementationOnce(async () => {
      const contents = new TextEncoder().encode(disk)
      reading.resolve(undefined)
      await resume.promise
      return contents
    })
    const returning = openProject(app, {
      source: { type: 'local', path },
      target: { kind: 'entrypoint' },
      signal: new AbortController().signal,
    })
    await reading.promise
    const write = background.applyEdits(path, [
      { path: file.path, contents: 'width = 2' },
    ])
    // Let an independent writer finish before releasing the stale read.
    await new Promise((resolve) => setTimeout(resolve, 0))
    resume.resolve(undefined)
    await Promise.all([returning, write])
    const editor = editors.editors.peek()[0]
    expect(disk).toBe('width = 2')
    expect(editor.contents.peek()).toBe(disk)
    expect(saving.state(editor).peek().dirty).toBe(false)
  })
  it.each([
    { kind: 'entrypoint' },
    { kind: 'file', path: 'main.kcl' },
  ] as const)(
    'finds an externally added main.kcl on a retained local $kind opening',
    async (target) => {
      const { app, data, sessions, editors } = await setup()
      const { path } = data.contents
      const file = (name: string) => ({
        name,
        path: path + '/' + name,
        children: null,
      })
      data.contents.children = [file('part.kcl')]
      const retained = sessions.openProject(data)
      const release = sessions.retain(retained)
      if (release instanceof Error) throw release
      onTestFinished(release)
      sessions.suspend()
      vi.mocked(getProjectContents).mockResolvedValueOnce({
        ...data.contents,
        children: [file('main.kcl'), file('part.kcl')],
      })
      const result = await openProject(app, {
        source: { type: 'local', path },
        target,
        signal: new AbortController().signal,
      })
      expect(result).toBe(retained)
      expect(
        editors.editors.peek().map((editor) => editor.src.peek())
      ).toContain(path + '/main.kcl')
    }
  )
  it('reopens a saved chat before the canceled editor read finishes', async () => {
    const { app, data, sessions, operations, editors, required } =
      await setup(true)
    const { path } = data.contents
    data.contents.children = [
      { name: 'main.kcl', path: path + '/main.kcl', children: null },
    ]
    const retained = sessions.openProject(data)
    const release = sessions.retain(retained)
    if (release instanceof Error) throw release
    onTestFinished(release)
    sessions.suspend()
    const open = (signal: AbortSignal) => {
      vi.mocked(getProjectContents).mockResolvedValueOnce(data.contents)
      return openProject(app, {
        source: { type: 'local', path },
        target: { kind: 'entrypoint' },
        signal,
      })
    }
    const first = new AbortController()
    const stale = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
    operations.readFile.mockReturnValueOnce(stale.promise)
    const canceled = expect(open(first.signal)).rejects.toBeInstanceOf(Error)
    await vi.waitFor(() => expect(operations.readFile).toHaveBeenCalledOnce())
    first.abort()
    required.mockReturnValueOnce(operations).mockReturnValueOnce(sessions)
    const retry = open(new AbortController().signal)
    try {
      await vi.waitFor(() => expect(editors.editors.peek()).toHaveLength(1))
      await expect(retry).resolves.toBe(retained)
    } finally {
      stale.resolve(new TextEncoder().encode('stale'))
      await canceled
    }
    expect(
      editors.editors.peek().map((editor) => editor.contents.peek())
    ).toEqual(['file contents'])
  })
  it.each(['cancel', 'failure'] as const)(
    'keeps the outgoing session and settings on retained editor %s',
    async (outcome) => {
      const { app, data, sessions, operations, editors } = await setup()
      const path = data.contents.path
      data.contents.children = [
        { name: 'main.kcl', path: path + '/main.kcl', children: null },
      ]
      const neighbor = sessions.openProject(data)
      const release = sessions.retain(neighbor)
      if (release instanceof Error) throw release
      const outgoing = sessions.openProject({
        ...data,
        contents: { name: 'current', path: '/current', children: [] },
      })
      vi.mocked(getProjectContents).mockResolvedValueOnce(data.contents)
      const controller = new AbortController()
      const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
      operations.readFile.mockImplementationOnce(() => pending.promise)
      const applyToSession = vi.fn(() => undefined)
      prepareSettings.mockResolvedValueOnce({ applyToSession })
      const switching = openProject(app, {
        source: { type: 'local', path },
        target: { kind: 'entrypoint' },
        signal: controller.signal,
      })
      await vi.waitFor(() => expect(operations.readFile).toHaveBeenCalled())
      const during = sessions.currentSession.peek()
      if (outcome === 'cancel') {
        controller.abort()
        pending.resolve(new Uint8Array())
      } else pending.reject(new Error('Read failed'))
      await expect(switching).rejects.toBeInstanceOf(Error)
      expect(during).toBe(outgoing)
      expect(sessions.currentSession.peek()).toBe(outgoing)
      expect(outgoing.signal.aborted).toBe(false)
      expect(neighbor.signal.aborted).toBe(false)
      expect(applyToSession).not.toHaveBeenCalled()
      expect(editors.editors.peek()).toHaveLength(0)
      release()
      expect(neighbor.signal.aborted).toBe(true)
    }
  )
  it.each(['updated', 'retry', 'denied'])(
    'handles a local file replaced during the return scan (%s)',
    async (outcome) => {
      onTestFinished(() => {
        vi.mocked(getProjectContents).mockReset()
      })
      const { app, data, sessions, editors } = await setup()
      const path = data.contents.path
      data.contents.children = [
        { name: 'part.kcl', path: path + '/part.kcl', children: null },
      ]
      const original = sessions.openProject(data)
      const release = sessions.retain(original)
      if (release instanceof Error) throw release
      onTestFinished(release)
      sessions.suspend()
      const contents = {
        ...data.contents,
        children: [
          { name: 'main.kcl', path: path + '/main.kcl', children: null },
        ],
      }
      const error = new Error(
        outcome === 'denied' ? 'EACCES' : 'ENOENT: part.kcl'
      )
      vi.mocked(getProjectContents).mockImplementationOnce(async () => {
        if (outcome !== 'retry')
          sessions.updateProject(original, { ...data, contents })
        return Promise.reject(error)
      })
      if (outcome === 'retry')
        vi.mocked(getProjectContents).mockResolvedValueOnce(contents)
      const returning = openProject(app, {
        source: { type: 'local', path },
        target: { kind: 'entrypoint', preferredFile: 'part.kcl' },
        signal: new AbortController().signal,
      })
      if (outcome === 'denied') {
        await expect(returning).rejects.toBe(error)
        return
      }
      await expect(returning).resolves.toBe(original)
      expect(getProjectContents).toHaveBeenCalledTimes(
        outcome === 'retry' ? 2 : 1
      )
      expect(editors.editors.peek()[0].src.peek()).toBe(path + '/main.kcl')
    }
  )

  it.each(['return', 'link', 'cancel', 'denied'])(
    'handles a deleted editor before the replacement tree is published (%s)',
    async (outcome) => {
      const { app, data, sessions, operations, editors } = await setup(true)
      const { path } = data.contents
      const part = {
        name: 'part.kcl',
        path: path + '/part.kcl',
        children: null,
      }
      const main = {
        name: 'main.kcl',
        path: path + '/main.kcl',
        children: null,
      }
      data.contents.children = [part]
      const retained = sessions.openProject(data)
      const release = sessions.retain(retained)
      if (release instanceof Error) throw release
      onTestFinished(release)
      sessions.suspend()
      const controller = new AbortController()
      vi.mocked(getProjectContents).mockResolvedValueOnce(data.contents)
      if (outcome === 'return' || outcome === 'cancel') {
        vi.mocked(getProjectContents).mockImplementationOnce(async () => {
          if (outcome === 'cancel') controller.abort()
          return { ...data.contents, children: [main] }
        })
      }
      onTestFinished(() => {
        vi.mocked(getProjectContents).mockReset()
      })
      const error = new Error(
        outcome === 'denied' ? 'EACCES' : 'ENOENT: part.kcl'
      )
      prepareSettings.mockImplementationOnce(async () => {
        // The disk mutation has finished. The reply's directory refresh hasn't.
        operations.readFile.mockRejectedValueOnce(error)
        return { applyToSession: vi.fn(() => undefined) }
      })
      const visit = openProject(app, {
        source: { type: 'local', path },
        target:
          outcome === 'link'
            ? { kind: 'file', path: part.name }
            : { kind: 'entrypoint', preferredFile: part.name },
        signal: controller.signal,
      })
      if (outcome === 'return') {
        await expect(visit).resolves.toBe(retained)
        expect(editors.editors.peek()[0].src.peek()).toBe(main.path)
        expect(getProjectContents).toHaveBeenCalledTimes(2)
      } else {
        if (outcome === 'cancel')
          await expect(visit).rejects.toMatchObject({ name: 'AbortError' })
        else await expect(visit).rejects.toBe(error)
        expect(getProjectContents).toHaveBeenCalledTimes(
          outcome === 'cancel' ? 2 : 1
        )
        expect(sessions.currentSession.peek()).not.toBe(retained)
        expect(editors.editors.peek()).toHaveLength(0)
      }
    }
  )

  it('preserves background edits when the last owner releases a project during the directory read', async () => {
    const { app, data, sessions } = await setup()
    const retained = sessions.openProject(data)
    const release = sessions.retain(retained)
    if (release instanceof Error) throw release
    sessions.suspend()
    const newer = {
      ...data.contents,
      children: [
        {
          name: 'new.kcl',
          path: data.contents.path + '/new.kcl',
          children: null,
        },
      ],
    }
    vi.mocked(getProjectContents).mockImplementationOnce(async () => {
      sessions.updateProject(retained, { ...data, contents: newer })
      release()
      return data.contents
    })
    prepareSettings.mockImplementationOnce(async () => {
      sessions.updateMetadata(retained, { title: 'Renamed while opening' })
      return { applyToSession: vi.fn((_lifetime: AbortSignal) => undefined) }
    })
    const result = await openProject(app, {
      source: { type: 'local', path: data.contents.path },
      target: { kind: 'project' },
      signal: new AbortController().signal,
    })
    expect(result).toBe(retained)
    expect(sessions.currentSession.peek()).toBe(retained)
    expect(retained.project.peek().contents).toBe(newer)
    expect(retained.project.peek().metadata.title).toBe('Renamed while opening')
    expect(readProject).not.toHaveBeenCalled()
    sessions.suspend()
    expect(retained.signal.aborted).toBe(true)
  })

  it('never opens a writable directory for an unsupported revision link', async () => {
    const { app, openProject } = await setup()
    await expect(
      loadProject(
        app,
        { type: 'local', path: 'test' },
        {
          url: new URL('https://app.zoo.dev/local/test?version=abc'),
          signal: new AbortController().signal,
        }
      )
    ).rejects.toThrow('Local project versions are unavailable')
    expect(openProject).not.toHaveBeenCalled()
  })

  it.each(['cancel', 'failure'])(
    'keeps Home and its session together on canvas load %s',
    async (outcome) => {
      const { app, data, sessions } = await setup()
      const original = sessions.currentSession.peek()
      const view =
        Promise.withResolvers<
          Awaited<ReturnType<typeof canvas.loadProjectView>>
        >()
      const load = vi
        .spyOn(canvas, 'loadProjectView')
        .mockReturnValueOnce(view.promise)
      onTestFinished(() => load.mockRestore())
      vi.mocked(readProject).mockResolvedValue(data)
      onTestFinished(() => {
        vi.mocked(readProject).mockReset()
      })
      const router = testNavigation(
        [
          { path: '/home' },
          {
            path: '/local/*',
            loader: (input) =>
              loadProject(
                app,
                { type: 'local', path: data.contents.path },
                input
              ),
          },
        ],
        { initialEntries: ['/home'] }
      )
      onTestFinished(() => router.dispose())
      const onCommit = vi.fn()
      const next = router.navigate('/local/test?workspace=home.preview', {
        onCommit,
      })
      await vi.waitFor(() => expect(load).toHaveBeenCalled())
      // Allow the local settings and file microtasks to settle before the view.
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (outcome === 'cancel') {
        router.navigation.cancelPending()
        view.resolve(canvas.loadProjectView())
      } else view.reject(new Error('Canvas failed to load'))
      await next
      expect(onCommit).not.toHaveBeenCalled()
      expect(router.entry.pathname).toBe('/home')
      expect(sessions.currentSession.peek()).toBe(original)
      for (const settings of prepareSettings.mock.results)
        expect((await settings.value).applyToSession).not.toHaveBeenCalled()
    }
  )

  it.each(['cancel', 'blocked', 'selected', 'settings failure'])(
    'publishes the project and settings only with the winning chat navigation (%s)',
    async (outcome) => {
      const { app, data, sessions } = await setup()
      const original = sessions.openProject({
        ...data,
        contents: { ...data.contents, path: '/projects/original' },
      })
      const applyToSession = vi.fn((_signal: AbortSignal) =>
        outcome === 'settings failure'
          ? new Error('Settings changed')
          : undefined
      )
      prepareSettings.mockResolvedValueOnce({ applyToSession })
      vi.mocked(readProject).mockResolvedValueOnce(data)
      const loaded = Promise.withResolvers<undefined>()
      const finish = Promise.withResolvers<undefined>()
      const target = { type: 'local', path: data.contents.path } as const
      const router = testNavigation(
        [
          { path: '/original' },
          {
            path: '/local/*',
            loader: async (input) => {
              const result = await loadProject(app, target, input)
              loaded.resolve(undefined)
              await finish.promise
              return result
            },
          },
        ],
        { initialEntries: ['/original'] }
      )
      onTestFinished(() => router.dispose())
      const onCommit = vi.fn()
      const next = router.navigate('/local/test?workspace=home.preview', {
        canCommit: () => outcome !== 'blocked',
        onCommit,
      })
      await loaded.promise
      if (outcome === 'cancel') router.navigation.cancelPending()
      finish.resolve(undefined)
      await next
      if (outcome === 'selected') {
        expect(onCommit).toHaveBeenCalledOnce()
        expect(sessions.currentProject.peek()).toBe(data)
        expect(router.entry.pathname).toBe('/local/test')
        expect(applyToSession).toHaveBeenCalledOnce()
        expect(original.signal.aborted).toBe(true)
      } else {
        expect(onCommit).not.toHaveBeenCalled()
        expect(router.entry.pathname).toBe('/original')
        expect(sessions.currentSession.peek()).toBe(original)
        expect(original.signal.aborted).toBe(false)
        expect(sessions.findRetained(target)).toBeUndefined()
        if (outcome !== 'settings failure')
          expect(applyToSession).not.toHaveBeenCalled()
      }
    }
  )

  it('leaves the selected project intact when a pending settings read is cancelled', async () => {
    const { app, data, sessions, openProject } = await setup()
    const previous = sessions.openProject({
      ...data,
      contents: { ...data.contents, path: '/projects/previous' },
    })
    vi.mocked(readProject).mockResolvedValueOnce(data)
    let finishRead!: () => void
    const reading = new Promise<void>((resolve) => {
      finishRead = resolve
    })
    const applyToSession = vi.fn((_lifetime: AbortSignal) => undefined)
    prepareSettings.mockImplementationOnce(async () => {
      await reading
      return { applyToSession }
    })
    const navigation = new AbortController()
    const loading = loadProject(
      app,
      { type: 'local', path: data.contents.path },
      {
        url: new URL('https://app.zoo.dev/local/test'),
        signal: navigation.signal,
      }
    )
    await vi.waitFor(() => expect(prepareSettings).toHaveBeenCalled())
    expect(sessions.currentSession.value).toBe(previous)
    navigation.abort()
    finishRead()
    await expect(loading).rejects.toBeInstanceOf(Error)
    expect(openProject).toHaveBeenCalledTimes(1)
    expect(previous.signal.aborted).toBe(false)
    expect(applyToSession).not.toHaveBeenCalled()
  })
  it('prepares settings before publishing project data without opening an editor', async () => {
    const { app, openProject, closeProject, data, operations } = await setup()
    vi.mocked(readProject).mockResolvedValueOnce(data)
    const signal = new AbortController().signal
    const result = await loadProject(
      app,
      { type: 'local', path: data.contents.path },
      { url: new URL('https://app.zoo.dev/local/test'), signal }
    )
    expect(result).toBeUndefined()
    expect(openProject).toHaveBeenCalledExactlyOnceWith(data, {
      reuse: true,
      deferSelection: true,
    })
    expect(prepareSettings).toHaveBeenCalledWith(
      {
        name: data.contents.name,
        path: data.contents.path,
        readWriteAccess: false,
        cloudProjectId: undefined,
      },
      signal
    )
    const prepared = await prepareSettings.mock.results.at(-1)!.value
    expect(prepared.applyToSession).toHaveBeenCalledWith(
      openProject.mock.results[0].value.signal
    )
    expect(closeProject).not.toHaveBeenCalled()
    expect(loadAndValidateSettings).not.toHaveBeenCalled()
    expect(readProject).toHaveBeenCalledWith(operations, data.contents.path, {
      signal,
      library: undefined,
    })
  })
  it('rejects a file outside the requested project before switching projects', async () => {
    const { app, sessions, data, operations } = await setup()
    const previous = sessions.openProject({
      ...data,
      contents: { ...data.contents, path: '/projects/previous' },
    })
    data.metadata.defaultFile = 'main.kcl'
    data.contents.children = [
      {
        name: 'main.kcl',
        path: data.contents.path + '/main.kcl',
        children: null,
      },
    ]
    vi.mocked(readProject).mockResolvedValueOnce(data)
    const loading = loadProject(
      app,
      { type: 'local', path: data.contents.path },
      {
        url: new URL('https://app.zoo.dev/local/test?file=../outside.kcl'),
        signal: new AbortController().signal,
      }
    )
    await expect(loading).rejects.toThrow(
      'Expected a project-relative file path'
    )
    expect(sessions.currentSession.peek()).toBe(previous)
    expect(previous.signal.aborted).toBe(false)
    expect(operations.readFile).not.toHaveBeenCalled()
  })
  it.each([
    {
      requested: 'other.kcl',
      configured: 'main.kcl',
      expected: 'other.kcl',
    },
    {
      configured: 'nested/notes.md',
      expected: 'nested/notes.md',
    },
    {
      configured: 'missing.kcl',
      expected: 'main.kcl',
    },
    {
      configured: undefined,
      expected: 'main.kcl',
    },
  ])(
    'opens $expected for configured $configured and requested $requested',
    async ({ configured, expected, requested }) => {
      const { app, data, editors, operations } = await setup()
      data.metadata.defaultFile = configured
      data.contents.children = [
        {
          name: 'other.kcl',
          path: `${data.contents.path}/other.kcl`,
          children: null,
        },
        {
          name: 'main.kcl',
          path: `${data.contents.path}/main.kcl`,
          children: null,
        },
        {
          name: 'nested',
          path: `${data.contents.path}/nested`,
          children: [
            {
              name: 'notes.md',
              path: `${data.contents.path}/nested/notes.md`,
              children: null,
            },
          ],
        },
      ]
      vi.mocked(readProject).mockResolvedValueOnce(data)
      await loadProject(
        app,
        { type: 'local', path: data.contents.path },
        {
          url: new URL(
            'https://app.zoo.dev/local/test' +
              (requested ? '?file=' + encodeURIComponent(requested) : '')
          ),
          signal: new AbortController().signal,
        }
      )
      const editor = editors.editors.peek()[0]
      expect(editors.editors.peek()).toHaveLength(1)
      expect(editor.src.peek()).toBe(`${data.contents.path}/${expected}`)
      expect(editor.contents.value).toBe('file contents')
      expect(operations.readFile).toHaveBeenCalledExactlyOnceWith(
        editor.src.peek()
      )
    }
  )
  it('falls back to the first KCL path alphabetically regardless of listing order', async () => {
    const { app, data, editors } = await setup()
    data.contents.children = [
      {
        name: 'wheel.kcl',
        path: `${data.contents.path}/wheel.kcl`,
        children: null,
      },
      {
        name: 'nested',
        path: `${data.contents.path}/nested`,
        children: [
          {
            name: 'part.kcl',
            path: `${data.contents.path}/nested/part.kcl`,
            children: null,
          },
        ],
      },
    ]
    vi.mocked(readProject).mockResolvedValueOnce(data)
    await loadProject(
      app,
      { type: 'local', path: data.contents.path },
      {
        url: new URL('https://app.zoo.dev/local/test'),
        signal: new AbortController().signal,
      }
    )
    expect(editors.editors.peek().map((editor) => editor.src.peek())).toEqual([
      `${data.contents.path}/nested/part.kcl`,
    ])
  })
  it.each(['cancel', 'replace'] as const)(
    'does not open stale editors when a default-file read is superseded: %s',
    async (action) => {
      const { app, data, operations, sessions, editors } = await setup()
      data.contents.children = [
        {
          name: 'main.kcl',
          path: `${data.contents.path}/main.kcl`,
          children: null,
        },
      ]
      const controller = new AbortController()
      operations.readFile.mockImplementationOnce(async () => {
        if (action === 'cancel') controller.abort()
        else
          sessions.openProject({
            ...data,
            contents: {
              ...data.contents,
              path: '/next',
              children: [],
            },
          })
        return new TextEncoder().encode('stale')
      })
      vi.mocked(readProject).mockResolvedValueOnce(data)
      await expect(
        loadProject(
          app,
          { type: 'local', path: data.contents.path },
          {
            url: new URL('https://app.zoo.dev/local/test'),
            signal: controller.signal,
          }
        )
      ).rejects.toBeInstanceOf(Error)
      expect(editors.editors.peek()).toEqual([])
    }
  )
  it.each([
    '/projects/524db2e0-53c9-4c6c-9d41-182755a692e6',
    'C:\\Users\\example\\Bracket demo',
    'cloud:local-directory',
  ])('treats the local route path literally: %s', async (path) => {
    const { app, data, operations } = await setup()
    vi.mocked(readProject).mockResolvedValueOnce(data)
    await loadProject(
      app,
      { type: 'local', path },
      {
        url: new URL(`https://app.zoo.dev/local/${encodeURIComponent(path)}`),
        signal: new AbortController().signal,
      }
    )
    expect(readProject).toHaveBeenCalledWith(
      operations,
      path,
      expect.anything()
    )
  })
  it.each(['revoked', 'replaced'] as const)(
    'does not publish discovery through a session whose grant was %s',
    async (action) => {
      const { app, openProject, data } = await setup()
      const discovery = Promise.withResolvers<typeof data>()
      vi.mocked(readProject).mockReturnValueOnce(discovery.promise)
      const loading = loadProject(
        app,
        { type: 'local', path: data.contents.path },
        {
          url: new URL('https://app.zoo.dev/local/test'),
          signal: new AbortController().signal,
        }
      )
      // Wait until discovery has actually started, after ownership lookup.
      await vi.waitFor(() => expect(readProject).toHaveBeenCalledOnce())
      const replacement = {
        openProject: vi.fn(),
      }

      vi.spyOn(app.registry, 'optional').mockImplementation((token) =>
        Object.is(token, projectSessionService)
          ? action === 'revoked'
            ? undefined
            : replacement
          : registry.optional(token)
      )
      discovery.resolve(data)
      const result = await loading
      expect(result).toEqual(redirect(PATHS.HOME))
      expect(openProject).not.toHaveBeenCalled()
      expect(replacement.openProject).not.toHaveBeenCalled()
    }
  )
  it('retains the active project when reading the next one fails', async () => {
    const { app, openProject, closeProject, data } = await setup()
    const failure = new Error('Invalid project.toml')
    vi.mocked(readProject).mockRejectedValueOnce(failure)
    await expect(
      loadProject(
        app,
        { type: 'local', path: data.contents.path },
        {
          url: new URL('https://app.zoo.dev/local/test'),
          signal: new AbortController().signal,
        }
      )
    ).rejects.toBe(failure)
    expect(openProject).not.toHaveBeenCalled()
    expect(closeProject).not.toHaveBeenCalled()
  })
  it('rejects a superseded load before replacing the active project', async () => {
    const { app, openProject, closeProject, data } = await setup()
    const controller = new AbortController()
    vi.mocked(readProject).mockImplementationOnce(async () => {
      controller.abort()
      return data
    })
    await expect(
      loadProject(
        app,
        { type: 'local', path: data.contents.path },
        {
          url: new URL('https://app.zoo.dev/local/test'),
          signal: controller.signal,
        }
      )
    ).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(openProject).not.toHaveBeenCalled()
    expect(closeProject).not.toHaveBeenCalled()
  })
})
describe('cloud project loader', () => {
  beforeEach(() => vi.clearAllMocks())
  it.each(['/projects/not-a-cloud-id', 'cloud:remote-123', '..'])(
    'never treats a cloud-route ID as a local path: %s',
    async (id) => {
      const app = new App(App.getDefaultSystems())
      await expect(
        loadProject(
          app,
          { type: 'cloud', projectId: id },
          {
            url: new URL(
              `https://app.zoo.dev/project/${encodeURIComponent(id)}`
            ),
            signal: new AbortController().signal,
          }
        )
      ).rejects.toThrow('Expected a cloud project API ID')
      expect(vi.spyOn(app.registry, 'required')).not.toHaveBeenCalled()
      expect(readProject).not.toHaveBeenCalled()
      expect(loadAndValidateSettings).not.toHaveBeenCalled()
    }
  )
  async function setupCloud(entrypoint = 'main.kcl') {
    const app = new App(App.getDefaultSystems())
    const registry = new Registry()
    const readFile = vi.fn(async () =>
      new TextEncoder().encode('cloud file contents')
    )
    await registry.configure([
      ...workspaceItems,
      provide(routerService, createNavigationService()),
      editorsExtension,
      createProjectSessionExtension(
        factory({
          create: () => ({
            exports: { operations: { ...testFileOperations, readFile } },
          }),
        })
      ),
      provide(fileOperationsService, { ...testFileOperations, readFile }),
      provide(projectSettingsService, { prepare: prepareSettings }),
    ])
    const path = '/__zoo_cloud__/api-id'
    const account = new AbortController()
    const snapshot = {
      path: '/snapshots/old',
      signal: account.signal,
      caseSensitive: true,
      label: 'old',
      title: 'Earlier bracket',
      release: vi.fn(),
    }
    const cloud = {
      versions: { open: vi.fn(async () => snapshot) },
      openProject: vi.fn(async () => path),
      isReadOnlyProject: vi.fn(() => false),
      projects: signal([{ id: 'api-id', title: 'Cloud bracket' }]),
    }
    vi.spyOn(app.registry, 'required').mockImplementation((token) =>
      Object.is(token, cloudStorageService) ? cloud : registry.required(token)
    )
    vi.spyOn(app.registry, 'optional').mockImplementation((token) =>
      Object.is(token, cloudStorageService) ? cloud : registry.optional(token)
    )
    const projectAt = (path: string): Project => ({
      contents: {
        name: 'api-id',
        path,
        children: [
          { name: entrypoint, path: `${path}/${entrypoint}`, children: null },
          { name: 'notes.md', path: `${path}/notes.md`, children: null },
        ],
      },
      metadata: { title: 'api-id', readWriteAccess: true },
    })
    vi.mocked(readProject).mockImplementation(async (_, root) =>
      projectAt(root)
    )
    const projects = registry.required(projectSessionService)
    const tabs = registry.required(workspaceTabsService)
    const loadTab = async (
      versionId?: string,
      path = entrypoint,
      signal?: AbortSignal
    ) => {
      const project = { kind: 'cloud' as const, id: 'api-id', versionId }
      const binding = {
        scope: 'project' as const,
        project,
        file: path,
      }
      const href = projectWorkspaceHref(binding, 'code')
      await loadProject(
        app,
        { type: 'cloud', projectId: project.id },
        {
          url: new URL(href, 'https://app.zoo.dev'),
          signal: signal ?? new AbortController().signal,
        }
      )
      const session = projects.currentSession.peek()!
      tabs.visitProject(binding, session, projects.retain)
      return session
    }
    return {
      app,
      registry,
      cloud,
      project: projectAt(path),
      projects,
      readFile,
      loadTab,
      account,
      snapshot,
      closeProject: vi.spyOn(app, 'closeProject'),
    }
  }

  it.each(['cancel', 'blocked', 'commit'])(
    'keeps project settings until a Home chat visit commits (%s)',
    async (outcome) => {
      const { app, registry, projects, loadTab } = await setupCloud()
      onTestFinished(() => registry.dispose())
      const original = await loadTab()
      const closeLegacy = vi.spyOn(app, 'closeLegacyProject').mockClear()
      const home = registry.get(tabScopeFacet).get(globalScope.id)!.bind(app)
      const loaded = Promise.withResolvers<undefined>()
      const release = Promise.withResolvers<undefined>()
      const router = testNavigation(
        [
          { path: '/project/*' },
          {
            path: '/home',
            async loader(input) {
              const result = await home(input)
              loaded.resolve(undefined)
              await release.promise
              return result
            },
          },
        ],
        { initialEntries: ['/project/api-id'] }
      )
      onTestFinished(() => router.dispose())
      const select = vi.fn()
      const visit = router.navigate('/home?workspace=home.dashboard', {
        canCommit: () => outcome !== 'blocked',
        onCommit: select,
      })
      await loaded.promise
      if (outcome === 'cancel') router.navigation.cancelPending()
      release.resolve(undefined)
      await visit
      const committed = outcome === 'commit'
      expect(select).toHaveBeenCalledTimes(committed ? 1 : 0)
      expect(router.entry.pathname).toBe(
        committed ? '/home' : '/project/api-id'
      )
      expect(projects.currentSession.peek()).toBe(
        committed ? undefined : original
      )
      expect(original.signal.aborted).toBe(false)
      expect(closeLegacy).toHaveBeenCalledTimes(committed ? 1 : 0)
      expect(app.settings.actor.send).toHaveBeenCalledTimes(committed ? 1 : 0)
      expect(app.projectLibraries.refreshProjects).toHaveBeenCalledTimes(
        committed ? 1 : 0
      )
    }
  )

  it('returns to a Home chat when its background reply finishes while settings load', async () => {
    const { app, registry, projects, project, cloud, readFile } =
      await setupCloud()
    onTestFinished(() => registry.dispose())
    const original = projects.openProject({
      contents: project.contents,
      metadata: project.metadata,
      storage: { type: 'cloud', projectId: 'api-id' },
    })
    const finishReply = projects.retain(original)
    if (finishReply instanceof Error) throw finishReply
    const other = projects.openProject({
      contents: { name: 'other', path: '/other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    prepareSettings.mockImplementationOnce(async () => {
      expect(projects.currentSession.peek()).toBe(other)
      finishReply()
      return { applyToSession: vi.fn((_lifetime: AbortSignal) => undefined) }
    })

    const result = await loadProject(
      app,
      { type: 'cloud', projectId: 'api-id' },
      {
        url: new URL(
          'https://app.zoo.dev/project/api-id?workspace=home.preview'
        ),
        signal: new AbortController().signal,
      }
    )
    expect(result).toBeUndefined()
    expect(projects.currentSession.peek()).toBe(original)
    expect(cloud.openProject).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalledWith('/__zoo_cloud__/api-id/main.kcl')
    projects.suspend()
    expect(original.signal.aborted).toBe(true)
  })

  it.each([
    ['opens the new entrypoint', ''],
    ['rejects an explicit link to the missing file', '&file=part.kcl'],
  ])(
    '%s when the entrypoint changes while Home loads settings',
    async (_, link) => {
      const { app, registry, projects, loadTab, readFile } =
        await setupCloud('part.kcl')
      onTestFinished(() => registry.dispose())
      const original = await loadTab(undefined, 'notes.md')
      projects.suspend()
      readFile.mockClear()
      const root = original.project.peek().contents.path
      prepareSettings.mockImplementationOnce(async () => {
        expect(
          projects.applyFileMutation(original, {
            type: 'renamed',
            source: root + '/part.kcl',
            destination: root + '/main.kcl',
          })
        ).toBeUndefined()
        return { applyToSession: vi.fn((_lifetime: AbortSignal) => undefined) }
      })
      const loading = loadProject(
        app,
        { type: 'cloud', projectId: 'api-id' },
        {
          url: new URL(
            'https://app.zoo.dev/project/api-id?workspace=home.preview' + link
          ),
          signal: new AbortController().signal,
        }
      )
      if (link) {
        await expect(loading).rejects.toThrow(
          'The requested file is unavailable'
        )
        expect(readFile).not.toHaveBeenCalled()
        expect(projects.currentSession.peek()).toBeUndefined()
      } else {
        await expect(loading).resolves.toBeUndefined()
        expect(readFile).toHaveBeenCalledExactlyOnceWith(root + '/main.kcl')
        expect(projects.currentSession.peek()).toBe(original)
      }
    }
  )

  it.each([
    'Recent',
    'tab',
    'close neighbor',
    'Back',
    'Back in Home',
    'Recent in Home',
  ])(
    'returns to a saved chat via %s after its reply replaces the remembered file',
    async (via) => {
      const {
        app,
        registry,
        projects,
        project: data,
        readFile,
      } = await setupCloud('part.kcl')
      onTestFinished(() => registry.dispose())
      const tabs = registry.required(workspaceTabsService)
      const project: ChatProject = { kind: 'cloud', id: 'api-id' }
      const home = via.endsWith('in Home')
      const workspace = home ? 'home.preview' : 'modeling'
      const first = projects.openProject({
        contents: data.contents,
        metadata: data.metadata,
        storage: { type: 'cloud', projectId: project.id },
      })
      tabs.visitProject(
        { scope: 'project', project, file: 'part.kcl' },
        first,
        projects.retain,
        workspace
      )
      const tabId = tabs.activeId.peek()
      const remembered = tabs.items.peek().find((item) => item.id === tabId)!
      const other: ChatProject = { kind: 'local', path: '/other' }
      const destination = chatDestination(tabs, other, home, {
        preservePreview: true,
      })
      const finish = projects.retain(first)
      if (finish instanceof Error) throw finish
      const second = projects.openProject({
        contents: { name: 'other', path: '/other', children: [] },
        metadata: { title: 'Other', readWriteAccess: true },
      })
      tabs.visitProject(
        { scope: 'project', project: other },
        second,
        projects.retain,
        workspace,
        'workspaceTabId' in destination.state
          ? destination.state.workspaceTabId
          : undefined
      )
      const root = first.project.peek().contents.path
      projects.applyFileMutation(first, {
        type: 'renamed',
        source: root + '/part.kcl',
        destination: root + '/main.kcl',
      })
      finish()
      const router = testNavigation([
        {
          path: '/project/*',
          loader: (input) =>
            loadProject(app, { type: 'cloud', projectId: project.id }, input),
        },
      ])
      onTestFinished(() => router.dispose())
      const disconnect = registry
        .required(routerService)
        .connect(router.navigate, router.navigation.cancelPending)
      onTestFinished(disconnect)
      const { href, state } =
        via === 'Back in Home'
          ? { href: remembered.href, state: { workspaceTabId: tabId } }
          : chatDestination(tabs, project, home)
      if (via === 'tab') {
        const tab = tabs.items.peek().find((item) => item.id === tabId)!
        await tabs.selectTab(tab)
      } else if (via === 'close neighbor') {
        const other = tabs.activeId.peek()
        await tabs.closeTab()
        expect(tabs.items.peek().some((item) => item.id === other)).toBe(false)
      } else if (via.startsWith('Back')) {
        const restored = restoreVisit(
          visitFor(entryFor(href, router.entry, state))
        )
        if (!restored) throw new Error('Missing history entry')
        await router.navigation.select(restored, 'POP')
      } else await router.navigate(href, { state })
      expect(router.navigation.presentation.peek()?.failure).toBeUndefined()
      expect(router.entry.state?.workspaceTabId).toBe(tabId)
      expect(projects.currentSession.peek()).toBe(first)
      expect(readFile).toHaveBeenLastCalledWith(root + '/main.kcl')

      // Pasting the exact same link still requires part.kcl.
      await router.navigate(href)
      expect(router.navigation.presentation.peek()?.failure?.error).toEqual(
        new Error('The requested file is unavailable in this project')
      )
    }
  )

  it.each(['before Back', 'during settings', 'still present'])(
    'prefers the renamed tab file over main.kcl on Back (%s)',
    async (timing) => {
      const { app, registry, projects, project, readFile } = await setupCloud()
      onTestFinished(() => registry.dispose())
      const tabs = registry.required(workspaceTabsService)
      const opening = projects.openProject({
        contents: project.contents,
        metadata: project.metadata,
        storage: { type: 'cloud', projectId: 'api-id' },
      })
      const root = project.contents.path
      const source = signal(root + '/part.kcl')
      projects.applyFileMutation(opening, {
        type: 'created',
        path: source.peek(),
      })
      const ref = { kind: 'cloud' as const, id: 'api-id' }
      const binding = {
        scope: 'project' as const,
        project: ref,
        file: 'part.kcl',
      }
      tabs.visitProject(
        binding,
        opening,
        projects.retain,
        'modeling',
        'tab:part',
        undefined,
        undefined,
        { source }
      )
      tabs.visitProject(
        { ...binding, file: 'main.kcl' },
        opening,
        projects.retain,
        'modeling',
        'independent-tab:main'
      )
      projects.suspend()
      const changeFile = () => {
        const destination = root + '/mount.kcl'
        projects.applyFileMutation(
          opening,
          timing === 'still present'
            ? { type: 'created', path: destination }
            : { type: 'renamed', source: source.peek(), destination }
        )
        source.value = destination
        expect(
          tabs.items.peek().find((tab) => tab.id === 'tab:part')
        ).toMatchObject({ file: 'mount.kcl' })
      }
      if (timing === 'during settings') {
        prepareSettings.mockImplementationOnce(async () => {
          changeFile()
          return {
            applyToSession: vi.fn((_lifetime: AbortSignal) => undefined),
          }
        })
      } else changeFile()
      await loadProject(
        app,
        { type: 'cloud', projectId: ref.id },
        {
          url: new URL(
            projectWorkspaceHref(binding, 'modeling'),
            'https://app.zoo.dev'
          ),
          state: { workspaceTabId: 'tab:part' },
          traversal: true,
          signal: new AbortController().signal,
        }
      )
      expect(readFile).toHaveBeenLastCalledWith(
        root + (timing === 'still present' ? '/part.kcl' : '/mount.kcl')
      )
    }
  )

  it.each(['entrypoint', 'file'])(
    'handles replacement during the editor read (%s)',
    async (kind) => {
      const { app, registry, projects, loadTab, readFile } =
        await setupCloud('part.kcl')
      onTestFinished(() => registry.dispose())
      const original = await loadTab(undefined, 'notes.md')
      projects.suspend()
      const root = original.project.peek().contents.path
      readFile.mockClear().mockImplementationOnce(async () => {
        projects.applyFileMutation(original, {
          type: 'renamed',
          source: root + '/part.kcl',
          destination: root + '/main.kcl',
        })
        return new TextEncoder().encode('old contents')
      })
      const loading = openProject(app, {
        source: { type: 'cloud', projectId: 'api-id' },
        target:
          kind === 'file'
            ? { kind: 'file', path: 'part.kcl' }
            : { kind: 'entrypoint' },
        signal: new AbortController().signal,
      })
      if (kind === 'file') {
        await expect(loading).rejects.toThrow(
          'The selected file is no longer available'
        )
        expect(projects.currentSession.peek()).toBeUndefined()
        expect(readFile).toHaveBeenCalledOnce()
      } else {
        await expect(loading).resolves.toBe(original)
        expect(readFile).toHaveBeenNthCalledWith(2, root + '/main.kcl')
        expect(projects.currentSession.peek()).toBe(original)
      }
      expect(readFile).toHaveBeenNthCalledWith(1, root + '/part.kcl')
    }
  )

  it('does not reactivate a retained revision that expires during settings preparation', async () => {
    const { app, registry, projects, loadTab, account, readFile } =
      await setupCloud()
    onTestFinished(() => registry.dispose())
    await loadTab('old')
    const live = await loadTab()
    const prepared =
      Promise.withResolvers<Awaited<ReturnType<typeof prepareSettings>>>()
    const applyToSession = vi.fn((_lifetime: AbortSignal) => undefined)
    prepareSettings.mockReturnValueOnce(prepared.promise)
    const pending = openProject(app, {
      source: { type: 'cloud', projectId: 'api-id', versionId: 'old' },
      target: { kind: 'file', path: 'notes.md' },
      signal: new AbortController().signal,
    })
    account.abort()
    prepared.resolve({ applyToSession })
    await expect(pending).resolves.toBe('superseded')
    expect(applyToSession).not.toHaveBeenCalled()
    expect(projects.currentSession.peek()).toBe(live)
    expect(readFile).not.toHaveBeenCalledWith('/snapshots/old/notes.md')
  })

  it('drops a retained snapshot when its owner expires and loads the next account afresh', async () => {
    const { registry, loadTab, account, snapshot, cloud, projects } =
      await setupCloud()
    onTestFinished(() => registry.dispose())
    const saved = await loadTab('old')
    const live = await loadTab()
    account.abort()
    expect(saved.signal.aborted).toBe(true)
    expect(snapshot.release).toHaveBeenCalledOnce()
    expect(projects.currentSession.peek()).toBe(live)
    snapshot.signal = new AbortController().signal
    expect(await loadTab('old')).not.toBe(saved)
    expect(cloud.versions.open).toHaveBeenCalledTimes(2)
  })

  it('keeps file navigation in a saved version separate from the live project', async () => {
    const { registry, cloud, projects, loadTab, snapshot, readFile } =
      await setupCloud()
    onTestFinished(() => registry.dispose())
    const live = await loadTab()
    const saved = await loadTab('old')
    expect(saved).not.toBe(live)
    expect(saved.project.peek().metadata).toMatchObject({
      title: 'Earlier bracket',
      readWriteAccess: false,
    })
    await expect(saved.files.write('main.kcl', 'edit')).rejects.toThrow(
      'read-only'
    )
    expect(await loadTab()).toBe(live)
    expect(await loadTab('old', 'notes.md')).toBe(saved)
    expect(readFile).toHaveBeenLastCalledWith(`${snapshot.path}/notes.md`)
    expect(await loadTab('old')).toBe(saved)
    expect(cloud.openProject).toHaveBeenCalledOnce()
    expect(cloud.versions.open).toHaveBeenCalledOnce()
    expect(snapshot.release).not.toHaveBeenCalled()
    projects.closeProject()
    expect(snapshot.release).toHaveBeenCalledOnce()
  })

  it.each(['cancel', 'failure'])(
    'retires a snapshot on initial editor %s',
    async (kind) => {
      const { registry, projects, readFile, loadTab, snapshot } =
        await setupCloud()
      onTestFinished(() => registry.dispose())
      const controller = new AbortController()
      if (kind === 'cancel')
        readFile.mockImplementationOnce(async () => {
          controller.abort()
          return new Uint8Array()
        })
      else readFile.mockRejectedValueOnce(new Error('Editor read failed'))
      await expect(
        loadTab('old', 'main.kcl', controller.signal)
      ).rejects.toThrow()
      expect(projects.currentSession.peek()).toBeUndefined()
      expect(snapshot.release).toHaveBeenCalledOnce()
    }
  )

  it.each([false, true])(
    'opens the cloud mount and initial editor with cloud read-only access %s',
    async (readOnly) => {
      const { app, registry, cloud, readFile } = await setupCloud()
      cloud.isReadOnlyProject.mockReturnValue(readOnly)
      try {
        await loadProject(
          app,
          { type: 'cloud', projectId: 'api-id' },
          {
            url: new URL('https://app.zoo.dev/project/api-id'),
            signal: new AbortController().signal,
          }
        )
        expect(cloud.openProject).toHaveBeenCalledWith('api-id')
        const session = registry
          .required(projectSessionService)
          .currentSession.peek()!
        expect(session.project.peek().storage).toEqual({
          type: 'cloud',
          projectId: 'api-id',
        })
        expect(session.project.peek().metadata).toMatchObject({
          title: 'Cloud bracket',
          readWriteAccess: !readOnly,
        })
        const editor = registry.required(editorsService).editors.peek()[0]
        expect(editor.src.peek()).toBe('/__zoo_cloud__/api-id/main.kcl')
        expect(editor.contents.peek()).toBe('cloud file contents')
        expect(
          registry.required(editorsService).areaGroups.peek()[0].editor
        ).toBe(editor)
        expect(readFile).toHaveBeenCalledWith('/__zoo_cloud__/api-id/main.kcl')
        expect(loadAndValidateSettings).not.toHaveBeenCalled()
      } finally {
        await registry.dispose()
      }
    }
  )

  it.each(['cancel', 'failure'] as const)(
    'preserves the selected project after opening %s',
    async (kind) => {
      const { app, registry, cloud, project, closeProject } = await setupCloud()
      try {
        const projects = registry.required(projectSessionService)
        const previous = projects.openProject(project)
        const controller = new AbortController()
        if (kind === 'cancel')
          cloud.openProject.mockImplementationOnce(async () => {
            controller.abort()
            return project.contents.path
          })
        else
          vi.mocked(readProject).mockRejectedValueOnce(
            new Error('Download failed')
          )
        await expect(
          loadProject(
            app,
            { type: 'cloud', projectId: 'api-id' },
            {
              url: new URL('https://app.zoo.dev/project/api-id'),
              signal: controller.signal,
            }
          )
        ).rejects.toBeInstanceOf(Error)
        expect(projects.currentSession.peek()).toBe(previous)
        expect(registry.required(editorsService).editors.peek()).toHaveLength(0)
        expect(closeProject).not.toHaveBeenCalled()
      } finally {
        await registry.dispose()
      }
    }
  )

  it.each(['', 'api-typo'])(
    'preserves the shared project URL during sign-in with API override %j',
    async (subdomain) => {
      vi.spyOn(
        environmentModule,
        'readBrowserApiSubdomain'
      ).mockReturnValueOnce(subdomain)
      const app = new App(App.getDefaultSystems())
      vi.spyOn(app.registry, 'optional').mockReturnValueOnce({
        actor: {
          getSnapshot: () => ({
            matches: (state: string) => state === 'loggedOut',
          }),
        },
      })
      const url =
        'https://app.zoo.dev/project/remote-123?version=aquarium&source=shared%2Blink%26notes'
      const result = await loadProject(
        app,
        { type: 'cloud', projectId: 'remote-123' },
        { url: new URL(url), signal: new AbortController().signal }
      )
      if (!result) throw new Error('Expected sign-in redirect')
      const redirectTo = result.redirect
      const location = new URL(redirectTo, url)
      expect(location.pathname).toBe(PATHS.SIGN_IN)
      expect(location.searchParams.get('callbackUrl')).toBe(url)
      expect(redirectTo.startsWith('/')).toBe(Boolean(subdomain))
    }
  )
})
