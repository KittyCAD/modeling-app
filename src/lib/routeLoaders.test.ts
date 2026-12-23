import { projectSettingsService } from '@src/lib/settings/registry/contract'
import workspaceItems from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'
import { signal } from '@preact/signals-core'
import * as environmentModule from '@src/env'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { testNavigation } from '@src/test-setup/navigation'
import { readSettingsSection } from '@src/lib/settings/navigation'
import { App } from '@src/lib/app'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import type * as FsZdsModule from '@src/lib/fs-zds'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { PATHS } from '@src/lib/paths'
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
import {
  baseLoader,
  redirectFileBookmark,
  localLoader,
  projectLoader,
} from '@src/lib/routeLoaders'
import { loadAndValidateSettings } from '@src/lib/settings/settingsUtils'
import { factory, provide, Registry } from 'plankton'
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
      actor: {},
      get: () => ({
        app: {
          libraries: {
            current: [],
          },
        },
      }),
    }
    closeProject = vi.fn()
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
    applyToSession: vi.fn((_lifetime: AbortSignal) => undefined),
  })
)
it.each([
  '/?settings=user#workspaces',
  '/file/cloud%3Aapi-id/settings?tab=user#workspaces',
])('keeps the requested Settings field when normalizing %s', async (link) => {
  const app = new App(App.getDefaultSystems())
  const router = testNavigation(
    [
      { path: '/', loader: baseLoader({ app }) },
      { path: '/file/:id/*', loader: redirectFileBookmark({ app }) },
      { path: '/home' },
      { path: '/project/:id' },
      { path: '*' },
    ],
    { initialEntries: [link] }
  )
  onTestFinished(() => router.dispose())
  await vi.waitFor(() =>
    expect(router.navigation.presentation.peek()?.entry.search).toBe(
      '?settings=user'
    )
  )
  expect(readSettingsSection(router.entry)).toEqual({
    tab: 'user',
    target: 'workspaces',
  })
})

describe('redirectFileBookmark legacy web bookmarks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  it.each(['/browser', '/browser/main.kcl', '/browser/old-project/main.kcl'])(
    'redirects the legacy file id %s home before looking up a project',
    async (id) => {
      const app = new App(App.getDefaultSystems())
      const request = new Request(
        `https://app.zoo.dev/file/${encodeURIComponent(id)}`
      )

      // Navigation decodes the :id segment before calling the loader.
      const result = await redirectFileBookmark({
        app,
      })({
        request,
        params: {
          id,
        },
      })
      expect(result).toBeInstanceOf(Response)
      if (!(result instanceof Response)) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
        throw new Error('Expected a redirect response')
      }
      expect(result.status).toBe(302)
      expect(result.headers.get('Location')).toBe(PATHS.HOME)
      expect(loadAndValidateSettings).not.toHaveBeenCalled()
    }
  )
  it.each([
    [
      'local:/projects/Part A/main.kcl',
      '/local/%2Fprojects%2FPart%20A/settings?tab=user&file=main.kcl',
    ],
    ['cloud:api-id', '/project/api-id/settings?tab=user'],
    [
      '/__zoo_cloud__/api-id/nested/part.kcl',
      '/project/api-id/settings?tab=user&file=nested%2Fpart.kcl',
    ],
    ['..', '/home'],
  ])('recovers the project and dialog for %s', async (id, destination) => {
    const app = new App(App.getDefaultSystems())
    const result = await redirectFileBookmark({ app })({
      request: new Request(
        'https://app.zoo.dev/file/example/settings?tab=user'
      ),
      params: { id, '*': 'settings' },
    })
    expect(result).toBeInstanceOf(Response)
    expect((result as Response).headers.get('Location')).toBe(destination)
    expect(readProject).not.toHaveBeenCalled()
  })
})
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
  async function setup() {
    const app = new App(App.getDefaultSystems())
    registry = new Registry()
    await registry.configure([
      editorsExtension,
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
    vi.spyOn(app.registry, 'required')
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
      sessions,
      editors: registry.required(editorsService),
    }
  }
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
  it('resumes an opening retained without a tab and preserves updates during preparation', async () => {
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
    release()
  })

  it('never opens a writable directory for an unsupported revision link', async () => {
    const { app, openProject } = await setup()
    await expect(
      localLoader({ app })({
        request: new Request('https://app.zoo.dev/local/test?version=abc'),
        params: { path: 'test' },
      })
    ).rejects.toThrow('Local project versions are unavailable')
    expect(openProject).not.toHaveBeenCalled()
  })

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
    const loading = localLoader({ app })({
      request: new Request('https://app.zoo.dev/local/test', {
        signal: navigation.signal,
      }),
      params: { path: data.contents.path },
    })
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
    const request = new Request('https://app.zoo.dev/local/test')
    const result = await localLoader({
      app,
    })({
      request,
      params: {
        path: data.contents.path,
      },
    })
    expect(result).toBe(openProject.mock.results[0].value)
    expect(openProject).toHaveBeenCalledExactlyOnceWith(data, { reuse: true })
    expect(prepareSettings).toHaveBeenCalledWith(
      {
        name: data.contents.name,
        path: data.contents.path,
        readWriteAccess: false,
        cloudProjectId: undefined,
      },
      request.signal
    )
    const prepared = await prepareSettings.mock.results.at(-1)!.value
    expect(prepared.applyToSession).toHaveBeenCalledWith(
      openProject.mock.results[0].value.signal
    )
    expect(closeProject).not.toHaveBeenCalled()
    expect(loadAndValidateSettings).not.toHaveBeenCalled()
    expect(readProject).toHaveBeenCalledWith(operations, data.contents.path, {
      signal: request.signal,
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
    const loading = localLoader({ app })({
      request: new Request(
        'https://app.zoo.dev/local/test?file=../outside.kcl'
      ),
      params: { path: data.contents.path },
    })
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
      await localLoader({
        app,
      })({
        request: new Request(
          'https://app.zoo.dev/local/test' +
            (requested ? '?file=' + encodeURIComponent(requested) : '')
        ),
        params: {
          path: data.contents.path,
        },
      })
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
    await localLoader({
      app,
    })({
      request: new Request('https://app.zoo.dev/local/test'),
      params: {
        path: data.contents.path,
      },
    })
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
        localLoader({
          app,
        })({
          request: new Request('https://app.zoo.dev/local/test', {
            signal: controller.signal,
          }),
          params: {
            path: data.contents.path,
          },
        })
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
    await localLoader({
      app,
    })({
      request: new Request(
        `https://app.zoo.dev/local/${encodeURIComponent(path)}`
      ),
      params: {
        path,
      },
    })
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
      const loading = localLoader({
        app,
      })({
        request: new Request('https://app.zoo.dev/local/test'),
        params: {
          path: data.contents.path,
        },
      })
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
      expect(result).toBeInstanceOf(Response)
      if (!(result instanceof Response)) throw new Error('Expected a redirect')
      expect(result.headers.get('Location')).toBe(PATHS.HOME)
      expect(openProject).not.toHaveBeenCalled()
      expect(replacement.openProject).not.toHaveBeenCalled()
    }
  )
  it('retains the active project when reading the next one fails', async () => {
    const { app, openProject, closeProject, data } = await setup()
    const failure = new Error('Invalid project.toml')
    vi.mocked(readProject).mockRejectedValueOnce(failure)
    await expect(
      localLoader({
        app,
      })({
        request: new Request('https://app.zoo.dev/local/test'),
        params: {
          path: data.contents.path,
        },
      })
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
      localLoader({
        app,
      })({
        request: new Request('https://app.zoo.dev/local/test', {
          signal: controller.signal,
        }),
        params: {
          path: data.contents.path,
        },
      })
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
        projectLoader({
          app,
        })({
          request: new Request(
            `https://app.zoo.dev/project/${encodeURIComponent(id)}`
          ),
          params: {
            id,
          },
        })
      ).rejects.toThrow('Expected a cloud project API ID')
      expect(vi.spyOn(app.registry, 'required')).not.toHaveBeenCalled()
      expect(readProject).not.toHaveBeenCalled()
      expect(loadAndValidateSettings).not.toHaveBeenCalled()
    }
  )
  async function setupCloud() {
    const app = new App(App.getDefaultSystems())
    const registry = new Registry()
    const readFile = vi.fn(async () =>
      new TextEncoder().encode('cloud file contents')
    )
    await registry.configure([
      ...workspaceItems,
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
          { name: 'main.kcl', path: `${path}/main.kcl`, children: null },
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
      path = 'main.kcl',
      signal?: AbortSignal
    ) => {
      const project = { kind: 'cloud' as const, id: 'api-id', versionId }
      const binding = {
        scope: 'project' as const,
        project,
        file: path,
      }
      const href = projectWorkspaceHref(binding, 'code')
      await projectLoader({ app })({
        request: new Request(new URL(href, 'https://app.zoo.dev'), { signal }),
        params: { id: project.id },
      })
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
        await projectLoader({ app })({
          request: new Request('https://app.zoo.dev/project/api-id'),
          params: { id: 'api-id' },
        })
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
          projectLoader({ app })({
            request: new Request('https://app.zoo.dev/project/api-id', {
              signal: controller.signal,
            }),
            params: { id: 'api-id' },
          })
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
        'https://app.zoo.dev/project/remote-123?source=shared%2Blink%26notes'
      const result = await projectLoader({ app })({
        request: new Request(url),
        params: { id: 'remote-123' },
      })
      const redirectTo = (result as Response).headers.get('Location')!
      const location = new URL(redirectTo, url)
      expect(location.pathname).toBe(PATHS.SIGN_IN)
      expect(location.searchParams.get('callbackUrl')).toBe(url)
      expect(redirectTo.startsWith('/')).toBe(Boolean(subdomain))
    }
  )
})
