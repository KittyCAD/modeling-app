import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { Navigate } from '@src/lib/navigation/entry'
import { testNavigation } from '@src/test-setup/navigation'
import { signal } from '@preact/signals-core'
import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
import { homeComposer } from '@src/lib/workspaces/presets'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorCapabilityFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createEditorSave } from '@src/lib/save/save'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { contribute, provide, Registry } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  createWorkspaceTabs,
  workspaceTabId,
  workspaceIdForTab,
} from '@src/lib/workspaces/tabs'
import { expect, it, onTestFinished, vi } from 'vitest'

it('reads the visible workspace from a tab without including fragments or unrelated parameters', () => {
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/home?job=123&workspace=manufacture#details', 'home:jobs')
  expect(workspaceIdForTab(tabs.items.peek()[0])).toBe('manufacture')
  tabs.visitHome('/home?job=123', 'home:jobs')
  expect(workspaceIdForTab(tabs.items.peek()[0])).toBeNull()
})

it('shares the scene lifetime across Home and two openings until the last claim closes', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  function visit(path: string) {
    const opening = projects.openProject({
      contents: { name: path, path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
    tabs.visitProject(
      {
        scope: 'project',
        project: { kind: 'local', path },
        file: 'main.kcl',
      },
      opening,
      projects.retain
    )
    const id = tabs.activeId.peek()
    if (!id) throw new Error('No active Tab')
    return { opening, id }
  }
  const first = visit('/one')
  const policy = tabs.sceneLifetime
  projects.suspend()
  tabs.visitHome('/home')
  const second = visit('/two')
  expect(tabs.sceneLifetime).toBe(policy)
  expect(first.opening.signal.aborted).toBe(false)
  tabs.close(first.id)
  expect(first.opening.signal.aborted).toBe(true)
  expect(tabs.sceneLifetime).toBe(policy)
  projects.suspend()
  tabs.close(second.id)
  expect(second.opening.signal.aborted).toBe(true)
  visit('/three')
  expect(tabs.sceneLifetime).not.toBe(policy)
  tabs.dispose()
  projects.suspend()
})

it('rebinds the chosen Home in place and protects its project when Back revisits the library', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  tabs.visitHome('/home?library=first', 'home', 'entry')
  tabs.visitHome('/home?library=second', 'home:second')
  tabs.visitHome('/home?library=first', 'home', 'entry')
  const opening = projects.openProject({
    contents: { name: 'Part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const file = {
    scope: 'project' as const,
    project: { kind: 'local' as const, path: '/part' },
    file: 'main.kcl',
  }
  tabs.visitProject(
    file,
    opening,
    projects.retain,
    'modeling',
    tabs.activeId.peek()
  )
  expect(tabs.items.peek()).toMatchObject([
    { id: 'home', scope: 'project', file: 'main.kcl' },
    { id: 'home:second', href: '/home?library=second' },
  ])
  projects.suspend()
  tabs.visitHome('/home?library=first', 'home', 'entry')
  expect(opening.signal.aborted).toBe(false)
  expect(tabs.items.peek()).toMatchObject([
    { scope: 'project', opening },
    { scope: 'global', href: '/home?library=second' },
    { scope: 'global', href: '/home?library=first' },
  ])
  tabs.dispose()
  expect(opening.signal.aborted).toBe(true)
})

it.each([
  'close',
  'close loading tab',
  'failed close during refresh',
  'switch',
])(
  'waits for a pending save and persists the undone text before leaving the last Tab (%s)',
  async (action) => {
    const tabs = createWorkspaceTabs()
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    const firstWrite = Promise.withResolvers<undefined>()
    const persisted: string[] = []
    const write = vi.fn(async ({ contents }: { contents: string }) => {
      if (contents === 'edited') await firstWrite.promise
      if (action === 'failed close during refresh')
        return new Error('Save failed')
      persisted.push(contents)
      return undefined
    })
    const saving = createEditorSave(() => [
      { id: 'test-write', matches: '*', onSave: write },
    ])
    const registry = new Registry()
    onTestFinished(async () => {
      firstWrite.resolve(undefined)
      tabs.dispose()
      projects.closeProject()
      await registry.dispose()
      saving.dispose()
    })
    await registry.configure([
      editorsExtension,
      provide(projectSessionService, projects),
      contribute(editorCapabilityFacet, () => ({
        id: 'test-save',
        matches: '*' as const,
        setup: saving.setup,
      })),
    ])
    const editors = registry.required(editorsService)
    const opening = projects.openProject({
      contents: { name: 'Part', path: '/part', children: [] },
      metadata: { title: 'Part', readWriteAccess: true },
    })
    const project = { kind: 'local', path: '/part' } as const
    if (action === 'close') {
      // Closing the visible tab must also save the background file.
      for (const path of ['main.kcl', 'other.kcl']) {
        tabs.visitProject(
          { scope: 'project', project, file: path },
          opening,
          projects.retain
        )
      }
      expect(tabs.items.peek()).toMatchObject([
        { scope: 'global' },
        { file: 'other.kcl' },
      ])
    } else {
      tabs.visitProject({ scope: 'project', project }, opening, projects.retain)
    }
    const editor = requireSuccess(
      editors.openEditor('/part/main.kcl', 'original')
    )
    editor.dispatch({ changes: { from: 0, to: 8, insert: 'edited' } })
    const inFlight = saving.service.save(editor)
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    editor.dispatch({ changes: { from: 0, to: 6, insert: 'original' } })
    expect(saving.service.state(editor).peek()).toMatchObject({
      dirty: false,
      saving: true,
    })

    const router = createNavigationService()
    const navigate = vi.fn<Navigate>((_, options) => {
      projects.suspend()
      options?.onCommit?.()
    })
    router.connect(navigate)
    const actions = createTabActions(
      tabs,
      () => router,
      () => editors,
      () => saving.service
    )
    const id = tabs.activeId.peek()
    if (action === 'failed close during refresh') {
      const read = Promise.withResolvers<undefined>()
      const route = testNavigation(
        [{ path: '/local/*', loader: () => read.promise }],
        { initialEntries: ['/home'] }
      )
      onTestFinished(() => route.dispose())
      onTestFinished(
        router.connect(route.navigate, route.navigation.cancelPending)
      )
      const refresh = router.navigate('/local/%2Fpart?file=main.kcl', {
        replace: true,
        state: { workspaceTabId: id },
        refreshIf: () => tabs.activeId.peek() === id,
      })
      const closing = actions.closeTab(id)
      firstWrite.resolve(undefined)
      await Promise.all([inFlight, closing])
      expect(tabs.activeId.peek()).toBe(id)
      expect(opening.signal.aborted).toBe(false)
      read.resolve(undefined)
      await refresh
      expect(route.entry.search).toBe('?file=main.kcl')
      return
    }
    if (action === 'close loading tab') {
      projects.suspend()
      tabs.visitHome('/home', 'home')
      const loading = Promise.withResolvers<undefined>()
      const route = testNavigation(
        [{ path: '/local/*', loader: () => loading.promise }],
        { initialEntries: ['/home'] }
      )
      onTestFinished(() => route.dispose())
      onTestFinished(
        router.connect(route.navigate, route.navigation.cancelPending)
      )
      const select = vi.fn()
      const visit = router.navigate('/local/%2Fpart?workspace=modeling', {
        state: { workspaceTabId: id },
        onCommit: select,
      })
      const closing = actions.closeTab(id)
      loading.resolve(undefined)
      await visit
      expect(select).not.toHaveBeenCalled()
      expect(route.entry.pathname).toBe('/home')
      expect(opening.signal.aborted).toBe(false)
      firstWrite.resolve(undefined)
      await Promise.all([inFlight, closing])
      expect(persisted).toEqual(['edited', 'original'])
      expect(tabs.activeId.peek()).toBe('home')
      expect(opening.signal.aborted).toBe(true)
      return
    }
    const closing =
      action === 'close'
        ? actions.closeTab()
        : actions.openProject({ remoteProjectId: 'next' }, 'project')
    try {
      expect(opening.signal.aborted).toBe(false)
      expect(navigate).not.toHaveBeenCalled()
    } finally {
      firstWrite.resolve(undefined)
      await Promise.all([inFlight, closing])
    }

    expect(persisted).toEqual(['edited', 'original'])
    expect(navigate).toHaveBeenCalledOnce()
    if (action === 'switch') {
      expect(navigate).toHaveBeenCalledWith('/project/next?workspace=project', {
        state: { workspaceTabId: id, replaceProject: true },
      })
      expect(opening.signal.aborted).toBe(false)
      const next = projects.openProject({
        contents: { name: 'Next', path: '/next', children: [] },
        metadata: { title: 'Next', readWriteAccess: true },
      })
      tabs.visitProject(
        { scope: 'project', project: { kind: 'cloud', id: 'next' } },
        next,
        projects.retain,
        'project',
        id,
        undefined,
        'project',
        { replaceProject: true }
      )
      expect(tabs.activeId.peek()).toBe(id)
      expect(tabs.items.peek().find((tab) => tab.id === id)).toMatchObject({
        opening: next,
      })
    }
    expect(opening.signal.aborted).toBe(true)
  }
)

it('does not reopen a closed Home tab when its route publishes before the next tab mounts', () => {
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/home', 'home', 'first')
  tabs.visitHome('/home', 'home:second', 'second')
  tabs.close('home:second')
  tabs.visitHome('/home', 'home:second', 'second')
  tabs.visitHome('/home', 'home', 'first')
  expect(tabs.items.peek().map((tab) => tab.id)).toEqual(['home'])
  // A later history navigation can still return to the same entry.
  tabs.visitHome('/home', 'home:second', 'second')
  expect(tabs.activeId.peek()).toBe('home:second')
  tabs.dispose()
})

it.each([false, true])(
  'closes a revisited Account tab only if its destination is unchanged (rebound: %s)',
  async (rebound) => {
    const tabs = createWorkspaceTabs()
    const router = createNavigationService()
    const actions = createTabActions(
      tabs,
      () => router,
      () => undefined,
      () => undefined
    )
    tabs.visitHome('/home', 'home')
    const account = '/home?workspace=account'
    tabs.visitHome(account, 'home:second', 'account', 'Account')
    router.connect((_, options) => {
      // The outgoing route can publish again while the neighbor is mounting.
      tabs.visitHome(
        rebound ? '/home?workspace=design' : account,
        'home:second',
        'account',
        rebound ? 'Design' : 'Account'
      )
      tabs.visitHome('/home', 'home')
      options?.onCommit?.()
    })
    await actions.closeTab()
    expect(tabs.activeId.peek()).toBe('home')
    expect(tabs.items.peek().map((tab) => tab.id)).toEqual(
      rebound ? ['home', 'home:second'] : ['home']
    )
    tabs.dispose()
  }
)

it('ignores a stale tab and uses the current navigation provider for global actions', async () => {
  const tabs = createWorkspaceTabs()
  onTestFinished(() => tabs.dispose())
  tabs.visitHome('/home?workspace=interface&guide=cli&action=new-token', 'home')
  const original = tabs.items.peek()[0]
  tabs.visitHome('/home?workspace=interface&guide=mcp&action=new-token', 'home')
  tabs.visitHome('/home', 'home:other')
  const first = createNavigationService()
  const second = createNavigationService()
  const previous = vi.fn()
  const navigate = vi.fn()
  first.connect(previous)
  second.connect(navigate)
  const provider = signal<typeof first | undefined>(first)
  const actions = createTabActions(
    tabs,
    () => provider.value,
    () => undefined,
    () => undefined
  )
  await actions.selectTab(original)
  provider.value = undefined
  expect(actions.canNavigate.value).toBe(false)
  await actions.openGlobal('interface')
  expect(previous).not.toHaveBeenCalled()
  provider.value = second
  expect(actions.canNavigate.value).toBe(true)
  await actions.openGlobal('interface')
  expect(navigate).toHaveBeenCalledWith('/home?workspace=interface&guide=mcp', {
    state: { workspaceTabId: 'home' },
  })
})

it('opens a fresh Libraries tab and scopes project focus to that visit', async () => {
  const tabs = createWorkspaceTabs()
  onTestFinished(() => tabs.dispose())
  const router = createNavigationService()
  const navigate = vi.fn()
  router.connect(navigate)
  const actions = createTabActions(
    tabs,
    () => router,
    () => undefined,
    () => undefined
  )

  await actions.openLibraries({ libraryId: 'team/a', projectId: 'bracket' })
  await actions.openLibraries()
  expect(navigate).toHaveBeenNthCalledWith(1, '/home?library=team%2Fa', {
    state: {
      workspaceTabId: expect.stringMatching(/^home:/),
      focusProjectId: 'bracket',
    },
  })
  expect(navigate).toHaveBeenNthCalledWith(2, '/home?workspace=home.library', {
    state: { workspaceTabId: expect.stringMatching(/^home:/) },
  })
  expect(navigate.mock.calls[0][1].state.workspaceTabId).not.toBe(
    navigate.mock.calls[1][1].state.workspaceTabId
  )
})

it('selects a project in the same Tab independently of the layout and opens a separate Tab on request', async () => {
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/home?workspace=manufacture', 'home')
  const workspace: Workspace = {
    ...homeComposer,
    id: 'manufacture',
    scopes: ['global', 'project'],
  }
  const arrangement = tabs.arrangement('home', workspace.id, () =>
    createArrangement(workspace)
  )
  const disconnect = tabs.connectSelection(() => ({
    tabId: 'home',
    workspace,
    arrangement,
    select: vi.fn(),
    options: [workspace],
  }))
  const router = createNavigationService()
  const navigate = vi.fn()
  router.connect(navigate)
  const actions = createTabActions(
    tabs,
    () => router,
    () => undefined,
    () => undefined
  )
  const entry = { remoteProjectId: 'bracket' }
  await actions.openProject(entry)
  expect(navigate).toHaveBeenLastCalledWith(
    '/project/bracket?workspace=design',
    { state: { newWorkspaceTab: true } }
  )
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = projects.openProject({
    storage: { type: 'cloud', projectId: 'bracket' },
    contents: { name: 'Bracket', path: '/Bracket', children: [] },
    metadata: { title: 'Bracket', readWriteAccess: true },
  })
  const project = { kind: 'cloud' as const, id: 'bracket' }
  const source = signal('/Bracket/plate.kcl')
  tabs.visitProject(
    { scope: 'project', project, file: 'plate.kcl' },
    opening,
    projects.retain,
    'modeling',
    'original',
    undefined,
    undefined,
    { source }
  )
  tabs.visitHome('/home?workspace=manufacture', 'home')
  await actions.openProject(entry)
  expect(navigate).toHaveBeenLastCalledWith(
    '/project/bracket?file=plate.kcl&workspace=modeling',
    { state: expect.objectContaining({ workspaceTabId: 'original' }) }
  )
  navigate.mockClear()
  await actions.selectProject(entry)
  expect(navigate).toHaveBeenCalledWith(
    '/project/bracket?workspace=manufacture&scope=project',
    { state: { workspaceTabId: 'home', replaceProject: true } }
  )
  tabs.visitProject(
    { scope: 'project', project, projectOnly: true },
    opening,
    projects.retain,
    'manufacture',
    'home',
    undefined,
    undefined,
    { replaceProject: true }
  )
  expect(tabs.activeId.peek()).toBe('home')
  expect(tabs.items.peek().map((t) => t.id)).toEqual(['home', 'original'])
  source.value = '/Bracket/new/plate.kcl'
  expect(tabs.items.peek()[1]).toMatchObject({
    file: 'new/plate.kcl',
    href: '/project/bracket?file=new%2Fplate.kcl&workspace=modeling',
  })
  tabs.close('original')
  source.value = '/Bracket/later.kcl'
  expect(tabs.items.peek()).toHaveLength(1)
  disconnect()
  tabs.dispose()
})

it('keeps files together when reordering and closing projects with matching filenames', async () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const router = createNavigationService()
  const navigate = vi.fn()
  router.connect(navigate)
  const actions = createTabActions(
    tabs,
    () => router,
    () => undefined,
    () => undefined
  )
  function open(path: string) {
    const opening = projects.openProject({
      contents: { name: path, path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
    function visit(file: string) {
      tabs.visitProject(
        {
          scope: 'project',
          project: { kind: 'local', path },
          file: file,
        },
        opening,
        projects.retain
      )
    }
    visit('main.kcl')
    return { visit, opening }
  }
  const first = open('/paperweight')
  const original = tabs.activeId.peek()
  first.visit('base.kcl')
  expect(tabs.activeId.peek()).toBe(original)
  const second = open('/lamp')
  const [home, paper, lamp] = tabs.items.peek()
  expect(tabs.items.peek()).toHaveLength(3)
  expect(paper).toMatchObject({ file: 'base.kcl' })
  expect(lamp).toMatchObject({ file: 'main.kcl' })
  tabs.reorder(paper.id, 2)
  expect(tabs.items.peek()).toEqual([home, lamp, paper])
  await actions.openProject({ localProjectPath: '/lamp' })
  expect(navigate).not.toHaveBeenCalled()
  await actions.openProject({ localProjectPath: '/paperweight' })
  expect(navigate).toHaveBeenCalledWith(paper.href, {
    state: expect.objectContaining({ workspaceTabId: paper.id }),
  })
  navigate.mockClear()
  await actions.closeTab(paper.id)
  expect(navigate).not.toHaveBeenCalled()
  expect(first.opening.signal.aborted).toBe(true)
  expect(second.opening.signal.aborted).toBe(false)
  expect(tabs.items.peek()).toEqual([home, lamp])
  tabs.dispose()
  projects.suspend()
})

it('closes an independent project tab without losing the last selection in the project tab', async () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = projects.openProject({
    contents: { name: 'Part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const visit = (path: string, id?: string) =>
    tabs.visitProject(
      {
        scope: 'project',
        project: { kind: 'local', path: '/part' },
        file: path,
      },
      opening,
      projects.retain,
      undefined,
      id
    )
  visit('main.kcl')
  visit('base.kcl')
  const selected = tabs.activeId.peek()
  const id = workspaceTabId({ newWorkspaceTab: 'independent' }, 'explicit')
  if (!id) throw new Error('Missing independent tab identity')
  visit('base.kcl', id)
  tabs.visitProject(
    {
      scope: 'project',
      project: { kind: 'local', path: '/part' },
      projectOnly: true,
    },
    opening,
    projects.retain,
    undefined,
    id
  )
  expect(tabs.items.peek().slice(1)).toMatchObject([
    { id: selected, scope: 'project', file: 'base.kcl' },
    {
      id,
      scope: 'project',
      file: undefined,
      href: '/local/%2Fpart?scope=project',
    },
  ])
  visit('nested/plate.kcl', id)
  tabs.reorder(id, 1)
  visit('main.kcl')
  expect(tabs.activeId.peek()).toBe(selected)
  tabs.reorder(id, 2)
  visit('nested/plate.kcl', id)
  expect(tabs.items.peek().map((tab) => tab.id)).toEqual(['home', selected, id])
  const router = createNavigationService()
  const actions = createTabActions(
    tabs,
    () => router,
    () => undefined,
    () => undefined
  )
  await actions.closeTab(id)
  expect(tabs.items.peek()[1]).toMatchObject({ id: selected, file: 'main.kcl' })
  expect(tabs.items.peek().map((tab) => tab.id)).toEqual(['home', selected])
  expect(opening.signal.aborted).toBe(false)
  tabs.dispose()
  projects.suspend()
})
