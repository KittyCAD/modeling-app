import { signal } from '@preact/signals-core'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import toast from 'react-hot-toast'
import { importDroppedFiles } from '@src/lib/projectExplorer/importDroppedFiles'
import { selectionEntry } from '@src/lib/navigation/selection'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { readProjectMetadataFromToml } from '@src/lib/projectTomlMetadata'
import { act, cleanup, render, screen } from '@testing-library/react'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
import { codeSurface } from '@src/lib/editors/testViews'
import { editorTabIndicatorsFacet } from '@src/lib/editors/registry/contract'
import { LayoutType } from '@src/lib/layout/types'
import { EDITOR_SAVE_DEBOUNCE_MS } from '@src/lib/constants'
import nextSessionExtension from '@src/lib/cloudProjects/registry/nextSession'
import routerExtension from '@src/lib/navigation/registry'
import { routerService } from '@src/lib/navigation/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorAutosavePoliciesFacet } from '@src/lib/save/registry/contract'
import { posix } from '@chainner/node-path'
import { Registry, provide, factory } from 'plankton'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import * as api from '@src/lib/cloudProjects/runtime/api'
import { parseProjectArchive } from '@src/lib/cloudProjects/runtime/archive'
import {
  isAdoptedCloudSource,
  watchCloudEditorSession,
} from '@src/lib/cloudProjects/next/session'
import { createFileOperationsServices } from '@src/registry/extensions/fileOperations'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type * as ArchiveModule from '@src/lib/cloudProjects/runtime/archive'
import noopfs from '@src/lib/fs-zds/noopfs'
import { readProject } from '@src/lib/projectSession/next/utils'
import { createProjectSessionExtension } from '@src/lib/projectSession/registry'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import editorsExtension from '@src/lib/editors/registry'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import {
  editorNamingService,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import saveExtension from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
vi.mock('@src/lib/cloudProjects/runtime/api', async (original) => ({
  ...(await original<typeof api>()),
  getRemoteProject: vi.fn(),
  downloadRemoteProjectArchive: vi.fn(),
  updateRemoteProject: vi.fn(),
}))
vi.mock('@src/lib/cloudProjects/runtime/archive', async (original) => ({
  ...(await original<typeof ArchiveModule>()),
  parseProjectArchive: vi.fn(),
}))
const file = (relativePath: string, text: string) => ({
  relativePath,
  data: new TextEncoder().encode(text),
})
const archive = (text: string) => [
  file('main.kcl', text),
  file('project.toml', 'title="Bracket"'),
]
const remoteSnapshot = (
  revision: string,
  files: readonly ProjectArchiveFile[] = archive('original')
) => ({
  id: 'one',
  revision,
  files: files.map((file) => ({
    id: `${revision}-${file.relativePath}`,
    relative_path: file.relativePath,
    byte_size: file.data.byteLength,
    sha256: `hash-${revision}-${file.relativePath}`,
  })),
})
let registry: Registry
let cloudServices: ReturnType<typeof createCloudProjectsServices>
let fileServices: ReturnType<typeof createFileOperationsServices>
let stop: () => void
beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})
beforeEach(async () => {
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('1'))
  vi.mocked(api.downloadRemoteProjectArchive).mockResolvedValue(
    new ArrayBuffer(0)
  )
  vi.mocked(parseProjectArchive).mockResolvedValue(archive('original'))
  vi.mocked(api.updateRemoteProject).mockResolvedValue(remoteSnapshot('2'))
})
afterEach(async () => {
  cleanup()
  stop?.()
  await registry?.dispose()
  await fileServices?.dispose()
  await cloudServices?.dispose()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
async function setup(bridge = false) {
  const paths = {
    ...noopfs.impl,
    ...posix,
  }
  cloudServices = createCloudProjectsServices(paths, () => ({
    enabled: true,
    accountId: 'test-account',
  }))
  fileServices = createFileOperationsServices(paths, undefined, () => [
    cloudServices.mount,
  ])
  registry = new Registry()
  await registry.configure([
    editorsExtension,
    saveExtension,
    createProjectSessionExtension(
      factory({
        create: () => ({ exports: { operations: fileServices.operations } }),
      })
    ),
    ...(bridge ? [routerExtension, nextSessionExtension, workspaces] : []),
    [
      provide(fileOperationsService, fileServices.operations),
      provide(projectOperationsService, fileServices.projects),
      provide(cloudStorageService, cloudServices.cloud),
    ],
  ])
  const cloud = cloudServices.cloud
  const root = await cloud.openProject('one')
  const projects = registry.required(projectSessionService)
  const session = projects.openProject({
    ...(await readProject(fileServices.operations, root)),
    storage: {
      type: 'cloud',
      projectId: 'one',
    },
  })
  const editors = registry.required(editorsService)
  const editor = requireSuccess(
    await loadProjectEditor(
      `${root}/main.kcl`,
      editors,
      () => projects,
      () => fileServices.operations
    )
  )
  const saving = registry.required(editorSaveService)
  stop = bridge
    ? () => {}
    : watchCloudEditorSession({
        cloud,
        projects,
        session,
        editors,
        saving,
      })
  return {
    cloud,
    projects,
    session,
    editors,
    editor,
    saving,
  }
}
it.each([
  { outcome: 'clears the error for the saved document', editAgain: false },
  { outcome: 'keeps newer edits dirty', editAgain: true },
])('retrying a failed upload $outcome', async ({ editAgain }) => {
  const { cloud, editor, saving } = await setup()
  editor.dispatch({ changes: { from: 0, insert: 'saved ' } })
  vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
    new Error('Upload failed')
  )
  expect(await saving.save(editor)).toBeInstanceOf(Error)
  expect(saving.state(editor).peek().dirty).toBe(true)
  const retry = cloud.retry('one')
  if (editAgain) editor.dispatch({ changes: { from: 0, insert: 'new ' } })
  await retry
  expect(editor.contents.peek()).toBe(
    editAgain ? 'new saved original' : 'saved original'
  )
  expect(saving.state(editor).peek().dirty).toBe(editAgain)
  if (!editAgain) expect(saving.state(editor).peek().error).toBeUndefined()
})

it.each([false, true])(
  'rejoins a project updated behind the editor without losing local edits (dirty=%s)',
  async (dirty) => {
    const { cloud, projects, session, editors, editor, saving } = await setup()
    stop()
    if (dirty) editor.dispatch({ changes: { from: 0, insert: 'local ' } })
    const files = archive('compact mug')
    vi.mocked(api.getRemoteProject).mockResolvedValue(
      remoteSnapshot('2', files)
    )
    vi.mocked(parseProjectArchive).mockResolvedValue(files)
    await cloud.refreshProject('one')
    expect(editor.contents.peek()).toBe(dirty ? 'local original' : 'original')

    stop = watchCloudEditorSession({
      cloud,
      projects,
      session,
      editors,
      saving,
    })
    expect(editor.contents.peek()).toBe(
      dirty ? 'local original' : 'compact mug'
    )
    expect(saving.state(editor).peek().dirty).toBe(dirty)
    expect(api.updateRemoteProject).not.toHaveBeenCalled()
  }
)

it('reads a background write into an open editor even when storage already acknowledged the event revision', async () => {
  vi.useFakeTimers()
  const { cloud, editor, saving } = await setup()
  await vi.advanceTimersByTimeAsync(1)
  const path = cloud.pathFor('one') + '/main.kcl'
  const files = archive('compact mug')
  const saved = remoteSnapshot('2', files)
  vi.mocked(api.updateRemoteProject).mockResolvedValue(saved)
  await cloud.batch(path, (backing) => backing.writeFile(path, files[0].data))
  vi.mocked(api.getRemoteProject).mockResolvedValue(saved)
  cloudServices.notifyRemoteChange('one')
  await vi.advanceTimersByTimeAsync(1)
  expect(editor.contents.peek()).toBe('compact mug')
  expect(saving.state(editor).peek().dirty).toBe(false)
  expect(api.downloadRemoteProjectArchive).toHaveBeenCalledOnce()
  expect(api.updateRemoteProject).toHaveBeenCalledOnce()
})

it('checks the notified project once and leaves local edits alone', async () => {
  vi.useFakeTimers()
  const { editor, saving } = await setup()
  await vi.advanceTimersByTimeAsync(1)
  vi.mocked(api.getRemoteProject).mockClear()
  const files = archive('compact mug')
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  cloudServices.notifyRemoteChange('another')
  await vi.advanceTimersByTimeAsync(1)
  expect(api.getRemoteProject).not.toHaveBeenCalled()

  cloudServices.notifyRemoteChange('one')
  cloudServices.notifyRemoteChange('one')
  await vi.advanceTimersByTimeAsync(1)
  expect(api.getRemoteProject).toHaveBeenCalledOnce()
  expect(editor.contents.peek()).toBe('compact mug')
  expect(saving.state(editor).peek().dirty).toBe(false)
  editor.dispatch({ changes: { from: 0, insert: 'local ' } })
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('3'))
  cloudServices.notifyRemoteChange('one')
  await vi.advanceTimersByTimeAsync(1)
  expect(api.getRemoteProject).toHaveBeenCalledTimes(2)
  expect(editor.contents.peek()).toBe('local compact mug')
  expect(saving.state(editor).peek().dirty).toBe(true)
})

it('checks on open and tab return and stays idle across prompts, typing and reconnects', async () => {
  vi.useFakeTimers()
  const visible = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const { editor } = await setup()
  const get = vi.mocked(api.getRemoteProject)
  get.mockClear()
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledOnce()
  zookeeperPromptRunningSignal.value = true
  zookeeperPromptRunningSignal.value = false
  await vi.advanceTimersByTimeAsync(120_000)
  expect(get).toHaveBeenCalledOnce()

  online.mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  online.mockReturnValue(true)
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledOnce()
  visible.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  const files = archive('changed while away')
  get.mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  cloudServices.notifyRemoteChange('one')
  await vi.advanceTimersByTimeAsync(120_000)
  expect(get).toHaveBeenCalledOnce()
  visible.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(1)
  expect(editor.contents.peek()).toBe('changed while away')
  expect(get).toHaveBeenCalledTimes(2)

  editor.dispatch({ changes: { from: 0, insert: 'local ' } })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(get).toHaveBeenCalledTimes(2)
  stop()
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledTimes(2)
})

function navigate(pathname: string) {
  const router = registry.required(routerService)
  router.commit({ ...selectionEntry(router.selection.peek()), pathname })
}

it('checks a retained project when returning from Home or another Tab, once per activation', async () => {
  vi.useFakeTimers()
  const { session } = await setup(true)
  const tabs = registry.required(workspaceTabsService)
  const get = vi.mocked(api.getRemoteProject)
  get.mockClear()
  const visit = (id: string) =>
    tabs.visitProject(
      { scope: 'project', project: { kind: 'cloud', id: 'one' } },
      session,
      () => () => {},
      undefined,
      'independent-tab:' + id
    )
  visit('first')
  navigate('/project/one')
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledOnce()
  tabs.reorder('independent-tab:first', 0)
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledOnce()
  visit('second')
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledTimes(2)
  tabs.close('independent-tab:second')
  visit('first')
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledTimes(3)
  navigate('/home')
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledTimes(3)
  navigate('/project/one')
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledTimes(4)
})

it('checks again when a previous visit is still waiting on the server', async () => {
  vi.useFakeTimers()
  const { editor } = await setup(true)
  const first = Promise.withResolvers<ReturnType<typeof remoteSnapshot>>()
  const files = archive('saved while away')
  const get = vi
    .mocked(api.getRemoteProject)
    .mockClear()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  navigate('/project/one')
  await vi.advanceTimersByTimeAsync(1)
  expect(get).toHaveBeenCalledOnce()
  navigate('/home')
  expect(get.mock.calls[0][2]?.aborted).toBe(true)
  navigate('/project/one')
  await vi.advanceTimersByTimeAsync(1)
  first.resolve(remoteSnapshot('1'))
  await vi.advanceTimersByTimeAsync(5)
  expect(get).toHaveBeenCalledTimes(2)
  expect(editor.contents.peek()).toBe('saved while away')
})
it('updates clean buffers, baselines, and the file list together after a remote change', async () => {
  const { cloud, projects, editor, saving } = await setup()
  const files = [...archive('remote edit'), file('nested/added.md', 'new file')]
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  await cloud.checkForUpdates('one', () => true)
  expect(editor.contents.peek()).toBe('remote edit')
  expect(saving.state(editor).peek().dirty).toBe(false)
  expect(projects.listFiles().map((file) => file.name)).toContain('added.md')
  expect(api.updateRemoteProject).not.toHaveBeenCalled()
})
it('marks cloud loads and thumbnail-only adoptions until a local edit', async () => {
  const { cloud, editor } = await setup()
  const code = editor.contents.peek()
  expect(isAdoptedCloudSource(editor)).toBe(true)
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: 'local edit' },
  })
  expect(isAdoptedCloudSource(editor)).toBe(false)
  editor.undo()
  expect(editor.contents.peek()).toBe(code)
  expect(isAdoptedCloudSource(editor)).toBe(false)

  const files = [...archive(code), file('thumbnail.png', 'preview')]
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  await cloud.checkForUpdates('one', () => true)
  expect(editor.contents.peek()).toBe(code)
  expect(isAdoptedCloudSource(editor)).toBe(true)
})
it.each(['first save', 'rename'])(
  'persists a nested %s through the cloud backing and reopens its uploaded contents',
  async (operation) => {
    const { cloud, projects, editors, editor: existing, saving } = await setup()
    let revision = 1
    vi.mocked(api.updateRemoteProject).mockImplementation(async ({ files }) => {
      const uploaded = files.map(({ relativePath, data }) => ({
        relativePath,
        data: new Uint8Array(data),
      }))
      const saved = remoteSnapshot(String(++revision), uploaded)
      vi.mocked(api.getRemoteProject).mockResolvedValue(saved)
      vi.mocked(parseProjectArchive).mockResolvedValue(uploaded)
      return saved
    })
    const root = projects.currentProject.peek()!.contents.path
    const destination = `${root}/parts/drafts/notes.txt`
    const editor =
      operation === 'first save'
        ? requireSuccess(editors.createEditor('draft contents'))
        : existing
    if (operation === 'rename')
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: 'unsaved edits',
        },
      })
    const reads = vi.spyOn(fileServices.operations, 'readDirectory')
    vi.mocked(api.getRemoteProject).mockClear()
    vi.mocked(api.downloadRemoteProjectArchive).mockClear()
    const naming = registry.required(editorNamingService)
    expect(naming.rename(editor)).toBeUndefined()
    await naming.submit(editor, 'parts/drafts/notes.txt')
    expect(naming.state(editor).peek()).toBeUndefined()
    expect(editor.src.peek()).toBe(destination)
    expect(await fileServices.operations.readFile(destination)).toEqual(
      new TextEncoder().encode(
        operation === 'first save' ? 'draft contents' : 'original'
      )
    )
    expect(
      await fileServices.operations.stat(`${root}/parts/drafts`)
    ).toMatchObject({ kind: 'directory' })
    const uploaded = vi.mocked(api.updateRemoteProject).mock.lastCall!
    expect(uploaded[0].files).toContainEqual(
      file(
        'parts/drafts/notes.txt',
        operation === 'first save' ? 'draft contents' : 'original'
      )
    )
    if (operation === 'rename') {
      expect(uploaded[0].deletedPaths).toContain('main.kcl')
      expect(await fileServices.operations.exists(`${root}/main.kcl`)).toBe(
        false
      )
      expect(projects.listFiles().map((entry) => entry.path)).not.toContain(
        `${root}/main.kcl`
      )
      expect(editor.contents.peek()).toBe('unsaved edits')
      expect(saving.state(editor).peek().dirty).toBe(true)
    } else expect(saving.state(editor).peek().dirty).toBe(false)
    expect(projects.listFiles().map(({ path }) => path)).toContain(destination)
    expect(reads).not.toHaveBeenCalled()
    expect(api.getRemoteProject).not.toHaveBeenCalled()
    expect(api.downloadRemoteProjectArchive).not.toHaveBeenCalled()
    reads.mockRestore()
    expect(await saving.save(editor)).toBeUndefined()
    expect(cloud.saves.peek().get('one')?.state).toBe('saved')
    const reopened = createCloudProjectsServices(
      { ...noopfs.impl, ...posix },
      () => ({ enabled: true, accountId: 'test-account' })
    )
    try {
      const reopenedRoot = await reopened.cloud.openProject('one')
      expect(
        await reopened.cloud.readFile(`${reopenedRoot}/parts/drafts/notes.txt`)
      ).toEqual(
        new TextEncoder().encode(
          operation === 'first save' ? 'draft contents' : 'unsaved edits'
        )
      )
      expect(
        await reopened.cloud.stat(`${reopenedRoot}/parts/drafts`)
      ).toBeDefined()
      if (operation === 'rename')
        await expect(
          reopened.cloud.readFile(`${reopenedRoot}/main.kcl`)
        ).rejects.toThrow()
    } finally {
      await reopened.dispose()
    }
  }
)
it('maps the cursor through only the changed text when adopting a remote snapshot', async () => {
  const { cloud, editor, saving } = await setup()
  editor.dispatch({
    selection: {
      anchor: 6,
    },
  })
  const files = archive('orNEWiginal')
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  await cloud.checkForUpdates('one', () => true)
  expect(editor.contents.peek()).toBe('orNEWiginal')
  expect(editor.state.selection.main.head).toBe(9)
  expect(saving.state(editor).peek().dirty).toBe(false)
  expect(editor.undo()).toBe(false)
})
it('does not dispatch a document change for an unchanged remote snapshot', async () => {
  const { cloud, editor, saving } = await setup()
  const changed = vi.fn()
  const unsubscribe = editor.subscribe((update) => {
    if (update.docChanged) changed()
  })
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2'))
  try {
    await cloud.checkForUpdates('one', () => true)
    expect(changed).not.toHaveBeenCalled()
    expect(saving.state(editor).peek().dirty).toBe(false)
  } finally {
    unsubscribe()
  }
})
it('preserves edits made after a conflicting drop through retry', async () => {
  const { cloud, editor, saving, session } = await setup()
  const root = session.project.peek().contents.path
  const update = vi.mocked(api.updateRemoteProject)
  update.mockRejectedValueOnce(new api.CloudApiError(409, 'Conflict'))
  const file = new File(['part'], 'part.kcl')
  await expect(
    importDroppedFiles({
      root,
      target: root,
      storage: cloud,
      fileOperations: fileServices.operations,
      canWrite: () => true,
      onProgress: vi.fn(),
      items: [
        { kind: 'file', webkitGetAsEntry: () => null, getAsFile: () => file },
      ],
    })
  ).rejects.toThrow('Retry to reload')
  expect(cloud.saves.peek().get('one')?.state).toBe('failed')
  editor.dispatch({ changes: { from: 0, insert: 'new ' } })
  expect(await saving.save(editor)).toBeInstanceOf(Error)
  vi.mocked(api.getRemoteProject).mockResolvedValueOnce(remoteSnapshot('3'))
  await cloud.retry('one')
  expect(update).toHaveBeenCalledOnce()
  expect(editor.contents.peek()).toBe('new original')
  expect(saving.state(editor).peek().dirty).toBe(true)
  expect(await saving.save(editor)).toBeUndefined()
  expect(update.mock.lastCall?.[0].expectedRevision).toBe('3')
  expect(
    await fileServices.operations.exists(posix.join(root, file.name))
  ).toBe(false)
})

it('protects unsaved edits from polling but adopts remote contents after a conflicting write', async () => {
  const warning = vi.spyOn(toast, 'error').mockReturnValue('')
  const { cloud, editor, saving, projects } = await setup()
  editor.dispatch({
    changes: {
      from: 0,
      to: editor.state.doc.length,
      insert: 'my unsaved edit',
    },
  })
  vi.mocked(api.getRemoteProject).mockResolvedValue(
    remoteSnapshot('2', archive('other person’s edit'))
  )
  vi.mocked(parseProjectArchive).mockResolvedValue(
    archive('other person’s edit')
  )
  // Even a caller that considers the storage clean cannot override this session's veto.
  expect(await cloud.checkForUpdates('one', () => true)).toEqual({
    changed: true,
    refreshed: false,
  })
  expect(editor.contents.peek()).toBe('my unsaved edit')
  vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
    new api.CloudApiError(409, 'Revision changed')
  )
  expect(await saving.save(editor)).toBeUndefined()
  expect(editor.contents.peek()).toBe('other person’s edit')
  expect(warning.mock.calls[0]?.[0]).toContain('replaced your unsaved edits')
  expect(saving.state(editor).peek().dirty).toBe(false)
  expect(
    projects.currentSession.peek()?.project.peek().storage?.projectId
  ).toBe('one')
})
it('drops its snapshot veto and subscriptions when the project closes', async () => {
  const { cloud, editor, projects } = await setup()
  editor.dispatch({
    changes: {
      from: 0,
      insert: 'dirty ',
    },
  })
  projects.closeProject()
  vi.mocked(api.getRemoteProject).mockResolvedValue(
    remoteSnapshot('2', archive('remote edit'))
  )
  vi.mocked(parseProjectArchive).mockResolvedValue(archive('remote edit'))
  expect(await cloud.checkForUpdates('one', () => true)).toEqual({
    changed: true,
    refreshed: true,
  })
  expect(editor.contents.peek()).toBe('dirty original')
  expect(projects.currentSession.peek()).toBeUndefined()
})
it('keeps a retained cloud editor read-only offline while a local project is selected', async () => {
  const { projects, session, editor } = await setup(true)
  const release = projects.retain(session)
  if (release instanceof Error) throw release
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    projects.openProject({
      contents: { name: 'Local', path: '/local', children: [] },
      metadata: { title: 'Local', readWriteAccess: true },
    })
    window.dispatchEvent(new Event('offline'))
    expect(editor.readOnly.peek()).toBe(true)
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    expect(editor.readOnly.peek()).toBe(false)
  } finally {
    online.mockRestore()
    release()
  }
})

it('withdraws cloud policies and the snapshot veto outside the new cloud route', async () => {
  const { cloud, editor } = await setup(true)
  const router = registry.required(routerService)
  const navigate = (pathname: string) =>
    router.commit({
      pathname,
      search: '',
      hash: '',
      state: null,
      key: 'test',
    })
  const required = () =>
    registry
      .get(editorAutosavePoliciesFacet)
      .find((policy) => policy.id === 'cloud.autosave')?.required.value
  navigate('/project/one')
  await vi.waitFor(() => expect(required()).toBe(true))
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    window.dispatchEvent(new Event('offline'))
    expect(editor.readOnly.peek()).toBe(true)
    navigate('/file/existing')
    expect(required()).toBe(false)
    expect(editor.readOnly.peek()).toBe(false)
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    editor.dispatch({
      changes: {
        from: 0,
        insert: 'dirty ',
      },
    })
    vi.mocked(api.getRemoteProject).mockResolvedValue(
      remoteSnapshot('2', archive('remote edit'))
    )
    vi.mocked(parseProjectArchive).mockResolvedValue(archive('remote edit'))
    expect(await cloud.checkForUpdates('one', () => true)).toEqual({
      changed: true,
      refreshed: true,
    })
    expect(editor.contents.peek()).toBe('dirty original')
  } finally {
    online.mockRestore()
  }
})
async function openCloudShell() {
  const opened = await setup(true)
  registry.required(routerService).commit({
    pathname: '/project/one',
    search: '',
    hash: '',
    state: null,
    key: 'test',
  })
  await vi.waitFor(() =>
    expect(
      registry
        .get(editorAutosavePoliciesFacet)
        .find((policy) => policy.id === 'cloud.autosave')?.required.value
    ).toBe(true)
  )
  const { editors, editor } = opened
  const code = codeSurface(editors, editor)
  const status = registry
    .get(appHeaderEndItemsFacet)
    .find(({ id }) => id === 'cloud-projects.status')
  if (!status) throw new Error('Cloud status contribution is missing')
  const Status = status.Component
  render(
    <>
      <Status className="" />
      <EditorsPane
        editors={editors}
        indicators={registry.observe(editorTabIndicatorsFacet)}
        layout={{
          id: 'editors',
          label: 'Editors',
          type: LayoutType.Simple,
          areaType: 'editors',
        }}
      />
    </>
  )
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout'],
  })
  return {
    ...opened,
    code,
  }
}
it('marks the active cloud editor in the toolbar before autosave starts', async () => {
  const { session, editor } = await setup(true)
  const Status = registry
    .get(appHeaderEndItemsFacet)
    .find(({ id }) => id === 'cloud-projects.status')?.Component
  if (!Status) throw new Error('Cloud status contribution is missing')
  const hasValidModel = signal(false)
  const header = (activeEditor?: typeof editor) => (
    <ProjectHeaderSessionContext.Provider
      value={{ session, activeEditor, hasValidModel }}
    >
      <Status className="" />
    </ProjectHeaderSessionContext.Provider>
  )
  const { rerender } = render(header(editor))
  const dot = () => screen.queryByRole('img', { name: 'Unsaved changes' })
  expect(dot()).toBeNull()
  act(() => {
    editor.dispatch({ changes: { from: 0, insert: 'x' } })
  })
  expect(dot()).toBeVisible()
  expect(screen.queryByText('Saving…')).toBeNull()
  expect(api.updateRemoteProject).not.toHaveBeenCalled()

  rerender(header())
  expect(dot()).toBeNull()
  rerender(header(editor))
  expect(dot()).toBeVisible()
  act(() => {
    editor.dispatch({ changes: { from: 0, to: 1 } })
  })
  expect(dot()).toBeNull()
})

it('autosaves cloud edits, adopts a conflicting remote write, and reopens the accepted contents', async () => {
  const { editor, saving } = await openCloudShell()
  vi.mocked(api.updateRemoteProject).mockImplementationOnce(
    async ({ files }) => {
      const uploaded = files.map(({ relativePath, data }) => ({
        relativePath,
        data: new Uint8Array(data),
      }))
      const saved = remoteSnapshot('2', uploaded)
      vi.mocked(api.getRemoteProject).mockResolvedValue(saved)
      vi.mocked(parseProjectArchive).mockResolvedValue(uploaded)
      return saved
    }
  )
  act(() => {
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: 'local edit',
      },
    })
  })
  expect(
    screen.getByRole('img', {
      name: 'Unsaved changes',
    })
  ).toBeInTheDocument()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    await vi.waitFor(() =>
      expect(saving.state(editor).peek().dirty).toBe(false)
    )
  })
  expect(api.updateRemoteProject).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: '1',
      files: expect.arrayContaining([file('main.kcl', 'local edit')]),
    })
  )
  expect(
    screen.queryByRole('img', {
      name: 'Unsaved changes',
    })
  ).not.toBeInTheDocument()
  const remote = archive('remote edit')
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('3', remote))
  vi.mocked(parseProjectArchive).mockResolvedValue(remote)
  vi.mocked(api.updateRemoteProject).mockRejectedValueOnce(
    new api.CloudApiError(409, 'Revision changed')
  )
  act(() => {
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: 'conflicting local edit',
      },
    })
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    await vi.waitFor(() => expect(editor.contents.peek()).toBe('remote edit'))
  })
  expect(saving.state(editor).peek()).toMatchObject({
    dirty: false,
    saving: false,
    error: undefined,
  })
  expect(
    screen.queryByRole('img', {
      name: 'Unsaved changes',
    })
  ).not.toBeInTheDocument()
  const updates = vi.mocked(api.updateRemoteProject).mock.calls
  expect(updates).toHaveLength(2)
  expect(updates[1][0]).toMatchObject({
    expectedRevision: '2',
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
  })
  expect(api.updateRemoteProject).toHaveBeenCalledTimes(2)
  cleanup()
  stop()
  await registry.dispose()
  await fileServices.dispose()
  await cloudServices.dispose()
  const reopened = await setup()
  expect(reopened.editor.contents.peek()).toBe('remote edit')
  expect(reopened.saving.state(reopened.editor).peek().dirty).toBe(false)
})
it('shows offline status, blocks Code edits, and autosaves the pending cloud edit after reconnecting', async () => {
  const { editor, code, saving } = await openCloudShell()
  act(() => {
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: 'pending edit',
      },
    })
  })
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await act(async () => {
    window.dispatchEvent(new Event('offline'))
  })
  expect(screen.getByRole('status')).toHaveTextContent('Offline')
  expect(
    screen.getByRole('tab', {
      name: /main.kcl/,
    })
  ).toHaveTextContent('View-only')
  expect(code.contentDOM).toHaveAttribute('contenteditable', 'false')
  act(() => {
    code.dispatch({
      changes: {
        from: 0,
        insert: 'blocked edit',
      },
    })
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS * 2)
  })
  expect(editor.contents.peek()).toBe('pending edit')
  expect(code.state.doc.toString()).toBe('pending edit')
  expect(api.updateRemoteProject).not.toHaveBeenCalled()
  expect(saving.state(editor).peek().dirty).toBe(true)
  online.mockReturnValue(true)
  await act(async () => {
    window.dispatchEvent(new Event('online'))
  })
  expect(code.contentDOM).toHaveAttribute('contenteditable', 'true')
  expect(
    screen.getByRole('tab', {
      name: /main.kcl/,
    })
  ).not.toHaveTextContent('View-only')
  expect(
    screen.queryByText('Offline', {
      exact: true,
    })
  ).not.toBeInTheDocument()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    await vi.waitFor(() =>
      expect(saving.state(editor).peek().dirty).toBe(false)
    )
  })
  expect(api.updateRemoteProject).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedRevision: '1',
      files: expect.arrayContaining([file('main.kcl', 'pending edit')]),
    })
  )
  expect(
    screen.queryByRole('img', {
      name: 'Unsaved changes',
    })
  ).not.toBeInTheDocument()
})

it.each(['first save', 'rename'])(
  'retries a %s after a cloud upload failure without losing its source or edits',
  async (operation) => {
    const { projects, editors, editor: existing, saving } = await setup()
    const root = projects.currentProject.peek()!.contents.path
    const source = existing.src.peek()
    const editor =
      operation === 'first save'
        ? requireSuccess(editors.createEditor('draft'))
        : existing
    if (operation === 'rename')
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: 'draft' },
      })
    const naming = registry.required(editorNamingService)
    vi.mocked(api.updateRemoteProject).mockRejectedValue(
      new Error('Upload failed')
    )
    naming.rename(editor)
    await naming.submit(editor, 'notes.txt')
    expect(naming.state(editor).peek()?.error).toBeTruthy()
    expect(editor.src.peek()).toBe(operation === 'rename' ? source : undefined)
    expect(editor.contents.peek()).toBe('draft')
    expect(saving.state(editor).peek().dirty).toBe(true)
    expect(await fileServices.operations.exists(`${root}/notes.txt`)).toBe(
      false
    )
    expect(projects.listFiles().map((entry) => entry.path)).not.toContain(
      `${root}/notes.txt`
    )
    vi.mocked(api.updateRemoteProject)
      .mockClear()
      .mockResolvedValue(remoteSnapshot('2'))
    await naming.submit(editor, 'notes.txt')
    expect(naming.state(editor).peek()).toBeUndefined()
    expect(api.updateRemoteProject).toHaveBeenCalled()
    expect(editor.src.peek()).toBe(`${root}/notes.txt`)
    expect(await fileServices.operations.readFile(`${root}/notes.txt`)).toEqual(
      new TextEncoder().encode(operation === 'rename' ? 'original' : 'draft')
    )
    if (operation === 'rename')
      expect(await fileServices.operations.exists(source!)).toBe(false)
  }
)
it.each(['first save', 'rename'])(
  'does not adopt a %s rejected by a cloud revision conflict',
  async (operation) => {
    const { projects, editors, editor: existing, saving } = await setup()
    const root = projects.currentProject.peek()!.contents.path
    const source = existing.src.peek()
    const editor =
      operation === 'first save'
        ? requireSuccess(editors.createEditor('draft'))
        : existing
    if (operation === 'rename')
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: 'draft' },
      })
    vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('2'))
    vi.mocked(api.updateRemoteProject).mockRejectedValue(
      new api.CloudApiError(409, 'Revision changed')
    )
    const naming = registry.required(editorNamingService)
    naming.rename(editor)
    await naming.submit(editor, 'notes.txt')
    expect(naming.state(editor).peek()?.error).toBeTruthy()
    expect(editor.src.peek()).toBe(operation === 'rename' ? source : undefined)
    expect(editor.contents.peek()).toBe('draft')
    expect(saving.state(editor).peek().dirty).toBe(true)
    expect(await fileServices.operations.exists(`${root}/notes.txt`)).toBe(
      false
    )
    expect(projects.listFiles().map((entry) => entry.path)).not.toContain(
      `${root}/notes.txt`
    )
  }
)

it('persists a renamed cloud entrypoint and its configured default file', async () => {
  const files = [
    file('main.kcl', 'original'),
    file('project.toml', 'title = "Cloud"\ndefault_file = "main.kcl"'),
  ]
  vi.mocked(api.getRemoteProject).mockResolvedValue(remoteSnapshot('1', files))
  vi.mocked(parseProjectArchive).mockResolvedValue(files)
  let revision = 1
  vi.mocked(api.updateRemoteProject).mockImplementation(async ({ files }) =>
    remoteSnapshot(String(++revision), files)
  )
  const { projects, editor } = await setup()
  const root = projects.currentProject.peek()!.contents.path
  const naming = registry.required(editorNamingService)
  naming.rename(editor)
  await naming.submit(editor, 'nested/renamed.kcl')
  expect(naming.state(editor).peek()).toBeUndefined()
  const stored = new TextDecoder().decode(
    await fileServices.operations.readFile(`${root}/project.toml`)
  )
  expect(readProjectMetadataFromToml(stored)).toMatchObject({
    title: 'Cloud',
    defaultFile: 'nested/renamed.kcl',
  })
  expect(projects.currentProject.peek()?.metadata.defaultFile).toBe(
    'nested/renamed.kcl'
  )
  const upload = vi.mocked(api.updateRemoteProject).mock.lastCall![0].files
  expect(upload).toContainEqual(file('nested/renamed.kcl', 'original'))
  expect(
    upload.find((entry) => entry.relativePath === 'project.toml')?.data
  ).toEqual(new TextEncoder().encode(stored))
})
